import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { ledger } from './meter.mjs'
import { sha } from '../common.mjs'
import { meter } from '../../sol/client/order.mjs'

const payee = '11111111111111111111111111111111'
const config = { payee, unitLamports: 100, ttl: 3600, idle: 30, margin: 15 }
const clock = 1798570111
const here = fileURLToPath(import.meta.url)
const points = { authorized: [5, 0], observed: [5, 4], waiting: [5, 5], funded: [8, 8], closing: [8, 8], confirmed: [8, 8] }
if (process.argv[2] === 'child' && process.send) {
  const [{ dir, point, on, p5, p8 }] = await once(process, 'message')
  let opening = true
  const stop = value => {
    process.send(value)
    return new Promise(() => setInterval(() => {}, 10000))
  }
  const b = ledger({ ...config, dir }, {
    now: () => clock * 1000,
    getMeter: () => !opening && point === 'closing' ? stop({ point }) : on,
    closeMeter: x => stop({ point, x })
  })
  const { sid } = await b.session(on.root, 100)
  opening = false
  await b.withSession(sha(sid), async m => {
    b.pay(m, p5)
    if (point === 'authorized') return stop({ point })
    b.record(m, 39000)
    if (point === 'observed') return stop({ point })
    const need = b.record(m, 75000)
    if (point === 'waiting') return stop({ point })
    b.pay(m, p8, need)
    if (point === 'funded') return stop({ point })
    return b.settle(m)
  })
} else {
  const base = fileURLToPath(new URL('./.runs/', import.meta.url))
  mkdirSync(base, { recursive: true })
  for (const [point, [k, spent]] of Object.entries(points)) {
    const dir = mkdtempSync(join(base, point + '-')), test = meter(100), root = test.root.slice(-64)
    const on = { root, units: 100, unitLamports: 100, payee, expiresAt: clock + 600, status: 'open', confirmed: true }
    const child = fork(here, ['child'], { silent: true, windowsHide: true })
    let logs = ''
    child.stdout.on('data', x => { logs += x })
    child.stderr.on('data', x => { logs += x })
    const exit = once(child, 'exit'), calls = []
    const check = x => {
      assert.equal(x.root, root)
      assert.equal(x.k, spent)
      assert.equal(x.preimage, test.reveal(spent).slice(-64))
      assert.equal(x.idempotencyKey, 'meter_close:' + root)
      calls.push(x.k)
      on.status = 'closed'
      return { confirmed: true }
    }
    try {
      const ready = once(child, 'message', { signal: AbortSignal.timeout(10000) })
      child.send({ dir, point, on, p5: '5:' + test.reveal(5), p8: '8:' + test.reveal(8) })
      const [msg] = await ready
      assert.equal(msg.point, point)
      if (msg.x) check(msg.x)
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await exit
    }
    assert(!logs.includes(test.reveal(5).slice(-64)))
    const db = new DatabaseSync(join(dir, 'ai.sqlite'))
    const row = db.prepare('SELECT * FROM meters').get()
    assert.deepEqual([row.k, row.spent], [k, spent])
    assert.equal(row.pre, test.reveal(k).slice(-64))
    db.close()
    const deps = { getMeter: () => on, closeMeter: check, now: () => (clock + 31) * 1000 }
    for (let i = 0; i < 2; i++) {
      const book = ledger({ ...config, dir }, deps)
      await Promise.all([book.sweep(), book.sweep()])
      await book.stop()
    }
    assert.deepEqual(calls, [spent])
    console.log('SIGKILL', point, 'highest', k, 'paid', spent, 'closes', calls.length)
  }

  let now = clock
  const m = meter(10), root = m.root.slice(-64), calls = []
  const on = { root, units: 10, unitLamports: 100, payee, expiresAt: now + 90, status: 'open', confirmed: true }
  const book = ledger({ ...config, idle: 600, dir: ':memory:' }, {
    now: () => now * 1000, getMeter: () => on,
    closeMeter: x => { calls.push(x); return { confirmed: true } }
  })
  const { sid } = await book.session(root, 100)
  await book.withSession(sha(sid), s => { book.pay(s, '5:' + m.reveal(5)); book.record(s, 20001) })
  await book.sweep()
  assert(!calls.length)
  now += 76
  await book.sweep()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].k, 3)
  await book.stop()
  console.log('closing before expiry, highest 5 paid 3')
}
