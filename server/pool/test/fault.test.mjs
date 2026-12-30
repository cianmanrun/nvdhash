import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { fixture } from '../local/fixture.mjs'
import { prepareDeposit, recover } from '../local/client.mjs'
import { fault } from '../protocol.mjs'

const seed = 0x5e10a, runs = 24
const random = n => () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32)
const count = (db, table) => db.prepare('SELECT count(*) n FROM ' + table).get().n
async function balances(f) {
  const rows = f.chain.slots.toReversed().flatMap(s => s.rows)
  const notes = await recover(f.seed, rows)
  return notes.map(n => [n.asset, n.amount])
}
async function until(f, done) {
  for (let i = 0; i < 100; i++) {
    f.advance(400)
    try { await f.r.tick() } catch (e) { if (e.code !== 'RPC_UNAVAILABLE') throw e }
    if (done()) return
  }
  assert.fail('Relay did not converge in 100 ticks')
}
async function run(i) {
  const f = await fixture(), { chain, r, db } = f
  try {
    const { id } = await r.accept('trade', await f.body())
    const loss = random(seed + 101 * i), network = random(seed + 203 * i), ack = random(seed + 317 * i)
    const m = chain.metrics
    let delayed = 0, lost = 0, slow = true, stale = true
    chain.delay = async method => {
      if (network() < 0.3) { delayed++; await wait(1 + Math.floor(3 * network())) }
      if ((slow && method === 'getLatestBlockhash') || network() < 0.05) {
        slow = false
        m.throttle++
        throw fault('RPC_UNAVAILABLE', 429)
      }
    }
    chain.fault = op => {
      if (loss() < 0.30) return 'drop'
      if ((stale && op === 3) || loss() < 0.025) {
        stale = false
        return 'expire'
      }
    }
    // 最终成交回执必丢，必须靠签名查询恢复。
    chain.loseAck = op => {
      if (op !== 5 && ack() >= 0.1) return false
      lost++
      return true
    }
    await until(f, () => r.status(id).status === 'settled' && !count(db, 'cleanup'))
    await r.tick()
    assert.ok(m.dropped && m.expired && m.throttle && delayed && lost)
    assert.equal(m.finishes, 1)
    assert.equal(m.queries, 35)
    assert.equal(m.replayed, 0)
    assert.equal(chain.log.filter(t => t.op === 3).length, 2)
    assert.equal(chain.log.filter(t => t.op === 5).length, 1)
    assert.equal(chain.log.find(t => t.op === 5).sig, r.status(id).signature)
    assert.equal(chain.state.spent.size, 2)
    assert.equal(count(db, 'claims'), 0)
    assert.deepEqual(await balances(f), [[1, 800000000n], [2, 198000000n]])
    return { ...m, delayed, lost }
  } finally { await f.stop() }
}

test('seeded loss, latency, expired blockhash, RPC 429 and lost finish replies', async t => {
  const sums = {}
  for (let i = 0; i < runs; i += 2) {
    for (const metrics of await Promise.all([run(i), run(i + 1)])) {
      for (const [k, v] of Object.entries(metrics))
        sums[k] = k === 'largest' ? Math.max(sums[k] ?? 0, v) : (sums[k] ?? 0) + v
    }
  }
  t.diagnostic(JSON.stringify({ seed, runs, ...sums }))
  assert.ok(sums.dropped / sums.sends > 0.25 && sums.dropped / sums.sends < 0.35)
})

test('invalid proof, one lamport below the minimum and insufficient payer balance never broadcast', async t => {
  const f = await fixture(), { r, db, chain } = f
  t.after(() => f.stop())
  const good = await f.body(), proof = (good.proof[0] === '0' ? '1' : '0') + good.proof.slice(1)
  const snapshot = chain.snapshot
  chain.snapshot = () => assert.fail('Invalid proofs must be rejected locally.')
  await assert.rejects(r.accept('trade', { ...good, proof }), { code: 'INVALID_PROOF' })
  chain.snapshot = snapshot
  const min = BigInt((await r.quote()).fees.trade)
  await assert.rejects(r.accept('trade', await f.body({ relayFee: min - 1n })), { code: 'RELAY_FEE' })
  chain.credit(f.deps.wallet.address, -10000000000n)
  await assert.rejects(r.accept('trade', good), { code: 'RELAY_LOW' })
  assert.equal(chain.metrics.sends, 0)
  assert.equal(count(db, 'jobs'), 0)
  assert.equal(count(db, 'claims'), 0)
  assert.deepEqual(await balances(f), [[1, 1000000000n]])
})

test('trigger preview and finish simulation both gate execution after a price change', async t => {
  let previews = 0
  const f = await fixture({ step(name) { if (name === 'bitmap' && previews === 1) f.chain.spot++ } })
  t.after(() => f.stop())
  const { chain, r } = f, preview = chain.preview, triggerPrice = chain.spot
  chain.preview = j => { previews++; return preview(j) }
  chain.spot++
  const { id } = await r.accept('trade', await f.body({ triggerKind: 1, triggerPrice }))
  await until(f, () => r.status(id).status === 'held')
  await r.tick()
  assert.equal(previews, 0)
  assert.equal(chain.metrics.sends, 1)
  chain.spot = triggerPrice
  await until(f, () => chain.metrics.simulated === 1)
  assert.equal(r.status(id).status, 'held')
  assert.equal(chain.metrics.finishes, 0)
  assert.equal(chain.metrics.queries, 35)
  assert.deepEqual(await balances(f), [[1, 1000000000n]])
  chain.spot = triggerPrice
  await until(f, () => r.status(id).status === 'settled')
  assert.equal(previews, 2)
  assert.equal(chain.metrics.finishes, 1)
  assert.equal(chain.metrics.queries, 35)
  assert.deepEqual(await balances(f), [[1, 800000000n], [2, 198000000n]])
})

test('orphan session is retried after silent loss of the first close', async t => {
  const f = await fixture(), { chain, db, r } = f
  t.after(() => f.stop())
  let closes = 0
  chain.leaveSession = true
  chain.fault = op => op === 14 && ++closes === 1 ? 'drop' : null
  const { id } = await r.accept('trade', await f.body())
  await until(f, () => r.status(id).status === 'settled')
  assert.equal(chain.state.sessions.size, 1)
  assert.equal(count(db, 'cleanup'), 1)
  await until(f, () => !count(db, 'cleanup'))
  assert.equal(closes, 2)
  assert.equal(chain.state.sessions.size, 0)
  assert.equal(chain.log.filter(x => x.op === 14).length, 1)
  assert.equal(chain.metrics.finishes, 1)
})

test('expiration with an incomplete bitmap leaves the original note unspent', async t => {
  const f = await fixture(), { chain, db, r } = f
  t.after(() => f.stop())
  chain.fault = op => op === 4 ? 'drop' : null
  const { id } = await r.accept('trade', await f.body())
  await until(f, () => chain.metrics.dropped === 35)
  f.advance(301000)
  await until(f, () => r.status(id).status === 'expired' && !count(db, 'cleanup'))
  assert.equal(chain.metrics.finishes, 0)
  assert.equal(chain.state.spent.size, 0)
  assert.equal(chain.state.sessions.size, 0)
  assert.equal(count(db, 'claims'), 0)
  assert.deepEqual(await balances(f), [[1, 1000000000n]])
})

test('standalone append waits 20 seconds or sends immediately at the batch threshold', async t => {
  const f = await fixture(), { chain, r } = f
  t.after(() => f.stop())
  const deposit = async () => {
    const { part, memo } = await prepareDeposit(f.seed, 1, 1000n)
    chain.seed(part, memo, 1000n, false)
  }
  await deposit()
  await r.tick()
  f.advance(19999)
  await r.tick()
  assert.equal(chain.queue().count, 1)
  assert.equal(chain.metrics.sends, 0)
  f.advance(1)
  await r.tick()
  assert.equal(chain.queue().count, 0)
  await r.tick()
  for (let i = 0; i < 8; i++) await deposit()
  await r.tick()
  assert.equal(chain.queue().count, 0)
  assert.equal(chain.state.inserted, 10)
  assert.deepEqual(chain.log.map(x => x.op), [10, 10])
})

