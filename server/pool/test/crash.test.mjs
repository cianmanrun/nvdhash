import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdtempDisposableSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fixture } from '../local/fixture.mjs'
import { recover } from '../local/client.mjs'

const script = new URL('../local/crash-worker.mjs', import.meta.url)
const dir = join(import.meta.dirname, '..', 'local', 'crash-db-')
function restart({ chain, deps }, file, target, body) {
  return new Promise((resolve, reject) => {
    const child = fork(script, { windowsHide: true, serialization: 'advanced', execArgv: ['--no-warnings'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    let stopped, status, error, sent = false
    function kill(e) {
      if (stopped) return
      stopped = true
      error = e
      child.kill('SIGKILL')
    }
    const timeout = setTimeout(() => kill(Error('Timeout at ' + target)), 8000)
    child.on('error', e => { clearTimeout(timeout); reject(e) })
    child.once('exit', (code, signal) => {
      clearTimeout(timeout)
      if (error) return reject(error)
      if (target ? !child.killed || signal !== 'SIGKILL' : code !== 0 || !status)
        return reject(Error('Unexpected exit at ' + (target ?? 'recovery') + ' (' + code + ', ' + signal + ')'))
      resolve(status)
    })
    const { wallet, key } = deps
    child.send({ file, target, body, now: deps.now(), address: wallet.address, key,
      programId: chain.programId, shape: chain.shape })
    child.on('message', async m => {
      if (stopped) return
      if (m.status) { status = m.status; return }
      if (m.error) return kill(Error(m.error + ' at ' + target))
      const { seq, name, args } = m
      if (name === 'boundary') return kill()
      const broadcast = name === 'rpc' && args[0] === 'sendTransaction'
      // 每次只将一片 query 交给链，其他并发请求在进程退出时丢失。
      if (broadcast && target?.startsWith('query:')) {
        if (sent) return
        sent = true
      }
      try {
        const value = name === 'sign' ? await wallet.sign(...args) : await chain[name](...args)
        if (broadcast && target?.endsWith(':ack')) return kill()
        if (!stopped) child.send({ seq, value })
      } catch (e) {
        if (!stopped) child.send({ seq, error: e.code ?? e.name })
      }
    })
  })
}

const market = ['claimed', 'sending', 'begin0:saved', 'begin0:ack', 'begin0:confirmed',
  'begin1:saved', 'begin1:ack', 'begin1:confirmed', 'queries:ready',
  ...Array.from({ length: 35 }, (_, i) => 'query:' + i), 'bitmap', 'finish:saved', 'finish:ack', 'settled']
const held = ['claimed', 'pin:saved', 'pin:ack', 'pin:confirmed', 'triggered', 'begin0:sent', 'begin1:sent',
  'queries:sent', 'bitmap', 'finish:sent', 'settled']

for (const [kind, stages] of Object.entries({ market, held })) {
  test('SIGKILL recovery for ' + kind + ' at ' + stages.length + ' boundaries', async t => {
    const tmp = mkdtempDisposableSync(dir), file = join(tmp.path, 'relay.sqlite')
    t.after(() => tmp.remove())
    const f = await fixture(), { chain } = f
    t.after(() => f.stop())
    const body = await f.body(kind === 'held' ? { triggerKind: 1, triggerPrice: chain.spot } : {})
    for (const stage of stages) {
      await restart(f, file, stage, stage === 'claimed' ? body : undefined)
      if (stage.startsWith('query:')) assert.equal(chain.metrics.queries, Number(stage.slice(6)) + 1)
      if (stage.endsWith(':ack')) {
        const expected = { pin: 11, begin0: 3, begin1: 3, finish: 5 }
        assert.equal(chain.log.at(-1).op, expected[stage.split(':')[0]])
      }
      assert.ok(chain.metrics.finishes <= 1)
    }
    const result = await restart(f, file)
    assert.equal(result.status, 'settled')
    assert.equal(chain.metrics.queries, 35)
    assert.equal(chain.metrics.finishes, 1)
    assert.equal(chain.metrics.replayed, 0)
    assert.equal(chain.log.filter(x => x.op === 3).length, 2)
    assert.equal(chain.log.filter(x => x.op === 5).length, 1)
    assert.equal(chain.log.find(x => x.op === 5).sig, result.signature)
    assert.equal(chain.state.sessions.size, 0)
    assert.equal(chain.state.pins.size, 0)
    assert.equal(chain.state.spent.size, 2)
    assert.equal(chain.state.leaves.length, 4)
    const events = chain.slots.toReversed().flatMap(x => x.rows)
    assert.equal(events.filter(x => x[0] === 3).length, 1)
    const notes = await recover(f.seed, events)
    assert.deepEqual(notes.map(n => [n.asset, n.amount]), [[1, 800000000n], [2, 198000000n]])
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      assert.equal(db.prepare('SELECT count(*) AS n FROM jobs WHERE box IS NULL AND tx=?').get(result.signature).n, 1)
      assert.equal(db.prepare('SELECT count(*) AS n FROM claims').get().n, 0)
    } finally { db.close() }
  })
}

