import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { pool } from '../index.mjs'
import { hash } from '../protocol.mjs'
import { signer } from '../sender.mjs'
import { base58, unbase58 } from '../../../app/pool/wire.mjs'

const programId = base58(randomBytes(32)), clock = 1767000000
const id = '01'.repeat(32)
async function request(service, url, body, headers = {}) {
  const parts = typeof body === 'string' ? [body] : Array.isArray(body) ? body : body ? [JSON.stringify(body)] : []
  const req = Object.assign(Readable.from(parts), { method: body ? 'POST' : 'GET', url,
    headers: { 'content-type': 'application/json', ...headers } })
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v },
    writeHead(status, h) { this.status = status; Object.assign(this.headers, h) },
    end(b) { if (b) this.body = JSON.parse(b) } }
  const handled = await service.route(req, res)
  assert.equal(handled, !!res.status)
  return res
}
function setup(t, fields = {}, env = {}) {
  const db = new DatabaseSync(':memory:'), wallet = signer(randomBytes(32)), errors = []
  const state = { balance: 10000000, calls: [], errors, db, wallet }
  const chain = {
    programId, shape: { begin: 1, queries: 35 }, rent: () => ({ session: 1000n, trade: 7n }),
    snapshot: () => ({ feeBps: 10, minDeposit: 12345n }),
    check: () => {}, pinned: () => true, queue: () => ({ count: 0 }),
    async rpc(method) {
      state.calls.push(method)
      if (state.fail === method) throw Error('private error')
      if (method === 'getSlot') return 10
      if (method === 'getSignaturesForAddress') return []
      if (method === 'getRecentPrioritizationFees') return [{ prioritizationFee: 10000 }]
      if (method === 'getBalance') return { value: state.balance }
      assert.fail(method)
    }
  }
  const client = { verify: () => true, split: () => ({ begin: [Buffer.of(1)], queries: Array(35).fill(Buffer.of(2)) }) }
  const service = pool(env, { db, wallet, key: randomBytes(32), chain, client, manual: true, now: () => clock * 1000,
    onError: e => errors.push(e), ...fields })
  t.after(async () => { await service.stop(); db.close() })
  return Object.assign(state, { service, get: (...args) => request(service, ...args) })
}

test('disabled and index-only modes do not require relay credentials', async t => {
  const off = pool()
  assert.equal(await off.info(), null)
  assert.equal(await off.route({ url: '/api/pool/info' }, {}), false)
  await off.stop()
  const rpc = async m => m === 'getSlot' ? 10 : []
  const { service, get } = setup(t, { chain: null, rpc }, { PROGRAM: programId })
  assert.equal((await get('/api/pool/events')).status, 503)
  await service.tick()
  assert.equal((await get('/api/pool/info')).body.relay.ready, false)
  assert.equal((await get('/api/relay/exit', {})).body.error.code, 'RELAY_OFF')
  assert.equal((await get('/api/pool/events?from=0')).body.total, 0)
  assert.equal((await get('/api/markets')).status, undefined)
})

test('closed, low and ready relay states, fee breakdown and redacted quote errors', async t => {
  for (const fields of [{ wallet: null }, { client: {} }]) {
    const { service } = setup(t, fields)
    const info = await service.info()
    assert.equal(info.relay.ready, false)
    assert.equal(info.relayFee, null)
    assert.equal(info.minDeposit, '12345')
  }
  const c = setup(t)
  const info = (await c.get('/api/pool/info')).body
  assert.deepEqual(info.relay, { ready: true, low: false, address: c.wallet.address })
  assert.equal(info.priority, '14000')
  assert.equal(info.transactions, 37)
  assert.equal(info.sessionRent, '1000')
  assert.equal(info.relayFee, '703007')
  assert.equal(info.relayFees.held, '741007')
  c.balance = 1
  assert.deepEqual((await c.service.info()).relay, { ready: false, low: true, address: c.wallet.address })
  c.fail = 'getBalance'
  assert.equal((await c.service.info()).relay.ready, false)
  assert.equal(c.errors[0].code, 'RPC_UNAVAILABLE')
  assert.doesNotMatch(c.errors[0].message, /private/)
})

test('manual ticks coalesce, errors propagate, validators work and stop preserves shared database', async t => {
  const c = setup(t)
  assert.deepEqual(c.calls, [])
  await Promise.all([c.service.tick(), c.service.tick(), c.service.tick()])
  assert.equal(c.calls.filter(m => m === 'getSignaturesForAddress').length, 1)
  const event = await c.get('/api/pool/events')
  assert.equal((await c.get('/api/pool/events', null, { 'if-none-match': event.headers.ETag })).status, 304)
  c.fail = 'getSlot'
  await assert.rejects(c.service.tick(), { code: 'RPC_UNAVAILABLE' })
  await Promise.all([c.service.stop(), c.service.stop()])
  assert.equal(c.db.prepare('SELECT 1 AS x').get().x, 1)
  assert.equal((await c.get('/api/pool/info')).status, undefined)
})

test('only protocol methods, bounded JSON and exact body fields are accepted', async t => {
  const { get } = setup(t)
  const cases = [
    ['/api/pool/info?wallet=a', null, 400], ['/api/pool/events?nf=a', null, 400],
    ['/api/pool/info', {}, 405], ['/api/relay/exit', null, 405],
    ['/api/relay/trade', '{', 400], ['/api/relay/trade', {}, 415, { 'content-type': 'text/plain' }],
    ['/api/relay/meter', {}, 413, { 'content-length': '400001' }],
    ['/api/relay/meter', ['a'.repeat(400000), 'b'], 413],
    ['/api/relay/exit', { proof: '0x00' }, 422], ['/api/relay/' + id, null, 404],
    ['/api/relay/' + id + '/cancel', { cancelKey: id, extra: true }, 400]
  ]
  for (const [path, body, status, headers] of cases) {
    const r = await get(path, body, headers)
    assert.equal(r.status, status)
    assert.match(r.body.error.message, /\.$/)
    assert.equal(r.headers['Cache-Control'], 'no-store')
  }
})

function held() {
  const order = Buffer.alloc(155), p = Buffer.alloc(328), memos = Array(3).fill('00'.repeat(60))
  order[0] = 1
  order.writeUInt32LE(1, 1)
  order.writeBigUInt64LE(2000000n, 5)
  order.writeUInt32LE(2, 13)
  order.writeBigUInt64LE(1n, 17)
  order.writeBigInt64LE(BigInt(clock + 300), 25)
  order[33] = order[34] = order[66] = order[67] = 1
  order.writeBigUInt64LE(800000n, 115)
  const ext = hash(Buffer.concat([Buffer.from('selora:1'), unbase58(programId), order, ...memos.map(h => hash(Buffer.from(h, 'hex')))]))
  p[0] = p[160] = 1
  p.writeUInt32LE(2000000, 32)
  p[56] = 10
  for (let i = 0; i < 8; i++) p.writeUInt32LE(ext.readUInt32LE(i * 4), 64 + i * 8)
  return { publicInputs: p.toString('hex'), proof: '12', memos, order: order.toString('hex') }
}

test('client cancellation credential, status, cancellation and deleted ciphertext', async t => {
  const { get, service, db } = setup(t), cancelKey = randomBytes(32).toString('hex')
  const r = await get('/api/relay/trade', held(), { 'x-selora-cancel': cancelKey })
  assert.equal(r.body.status, 'queued')
  assert.equal(r.body.cancelKey, cancelKey)
  await service.tick()
  const path = '/api/relay/' + r.body.id
  assert.equal((await get(path)).body.status, 'held')
  assert.equal((await get(path + '/cancel', { cancelKey: id })).body.error.code, 'CANCEL_KEY')
  assert.equal((await get(path + '/cancel', { cancelKey })).body.status, 'cancelled')
  assert.deepEqual((await get(path)).body, { id: r.body.id, status: 'cancelled' })
  assert.equal(db.prepare('SELECT box FROM jobs').get().box, null)
})

