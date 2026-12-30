import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../local/fixture.mjs'
import { relay } from '../relay.mjs'
import { store } from '../store.mjs'

async function poll(r, done) {
  for (let n = 0; n < 16; n++) {
    await r.tick()
    if (done()) return
  }
  assert.fail('Relay did not reach the expected state.')
}
const box = db => db.prepare('SELECT box FROM jobs').get().box

test('concurrent requests share an id, reserve inputs once and never revive cancelled ciphertext', async t => {
  const f = await fixture(), { r, deps, db, chain } = f, peer = relay(deps), stale = store(db, deps.key)
  t.after(async () => { stale.wipe(); await peer.stop(); await f.stop() })
  const body = await f.body({ triggerKind: 1, triggerPrice: chain.spot - 1n }), key = 'dc'.repeat(32)
  const [a, b] = await Promise.all([r.accept('trade', body, key), peer.accept('trade', body, key)])
  assert.equal(a.id, b.id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM claims').get().n, 2)
  await assert.rejects(peer.accept('trade', await f.body()), { code: 'DUPLICATE' })
  await poll(r, () => r.status(a.id).status === 'held')
  const row = stale.load(a.id)
  assert.ok(!Buffer.from(row.box).includes(body.order))
  assert.equal((await peer.cancel(a.id, key)).status, 'cancelled')
  assert.throws(() => stale.save(row, 'sending', row.v), { code: 'BUSY' })
  assert.throws(() => stale.finish(row, 'failed'), { code: 'BUSY' })
  await r.tick()
  assert.equal(box(db), null)
  assert.equal(r.status(a.id).status, 'cancelled')
  assert.equal(chain.state.pins.size, 0)
  assert.equal(chain.metrics.finishes, 0)
  assert.equal(chain.state.spent.size, 0)
})

test('cancelling after the price reverses closes the completed Session and releases the root', async t => {
  const f = await fixture({ step(name) { if (name === 'bitmap') f.chain.spot++ } })
  t.after(() => f.stop())
  const { r, db, chain } = f
  const { id, cancelKey } = await r.accept('trade', await f.body({ triggerKind: 1, triggerPrice: chain.spot }))
  await poll(r, () => chain.metrics.simulated > 0)
  assert.equal(chain.state.sessions.size, 1)
  assert.equal(r.status(id).status, 'held')
  await r.cancel(id, cancelKey)
  assert.equal(box(db), null)
  await poll(r, () => !chain.state.sessions.size && !chain.state.pins.size)
  assert.equal(chain.metrics.finishes, 0)
  assert.equal(chain.state.spent.size, 0)
})

test('missing finish history after expiry with a spent input never produces a fresh signature', async t => {
  const f = await fixture(), { r, db, chain, deps } = f
  t.after(() => f.stop())
  chain.confirmation = 'confirmed'
  const { id } = await r.accept('trade', await f.body())
  await poll(r, () => r.status(id).status === 'settled')
  const signature = r.status(id).signature, entry = chain.statuses.get(signature)
  assert.ok(box(db))
  chain.statuses.delete(signature)
  await r.stop()
  const next = relay(deps)
  t.after(() => next.stop())
  const n = chain.metrics.sends
  for (let i = 0; i < 12; i++) await next.tick()
  assert.equal(chain.metrics.sends, n)
  assert.equal(chain.metrics.finishes, 1)
  assert.ok(box(db))
  chain.statuses.set(signature, { ...entry, confirmationStatus: 'finalized' })
  await next.tick()
  assert.equal(next.status(id).signature, signature)
  assert.equal(box(db), null)
})

test('priority quotes use the latest 40 samples and a capped, rounded fee per signature', async t => {
  const f = await fixture({ opts: { cap: 501 } }), { chain, deps } = f
  const rpc = chain.rpc
  let micro = 101
  chain.rpc = (m, a) => m === 'getRecentPrioritizationFees' ?
    Array.from({ length: 120 }, (_, slot) => ({ slot, prioritizationFee: slot < 80 ? 90000 : micro })) : rpc(m, a)
  const next = relay(deps)
  t.after(async () => { await next.stop(); await f.stop() })
  assert.equal((await next.quote()).priority, '142')
  micro = 100000
  const q = await next.quote()
  assert.equal(q.priority, '702')
  assert.equal(BigInt(q.fees.held) - BigInt(q.fees.trade), 2n * 5702n)
})
