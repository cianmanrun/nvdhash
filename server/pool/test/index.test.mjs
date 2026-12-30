import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { base58, unbase58 } from '../../../app/pool/wire.mjs'
import { createIndex, encodeEvent } from '../index.mjs'

const programId = base58(Buffer.alloc(32, 1)), address = base58(Buffer.alloc(32, 2))
const digest = '33'.repeat(32), max = '18446744073709551615', time = 1767000000
const note = i => [1, 0, i, digest, 1, 0, '10', '00ff']
const root = count => [4, 0, count, digest]
const asset = [7, 123, address]
const row = (sig, slot, [type, ...args]) => [type, slot, time, sig, ...args]
function tx(sig, slot, ...items) {
  const data = items.map(item => encodeEvent(row(sig, slot, item)))
  return { slot, blockTime: time, transaction: { signatures: [sig],
    message: { accountKeys: [programId], instructions: [{ programIdIndex: 0 }] } },
    meta: { err: null, innerInstructions: [{ index: 0,
      instructions: data.map(data => ({ programIdIndex: 0, stackHeight: 2, data })) }] } }
}
function chain(t, ...list) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const c = { db, list, head: 20, frozen: 15, fork: 0, calls: [], pages: [], opened: 0 }
  async function rpc(method, [a, opts]) {
    if (method === 'getSlot') return a.commitment === 'confirmed' ? c.head : c.frozen
    assert.equal(opts.commitment, 'confirmed')
    if (method === 'getSignaturesForAddress') {
      assert.equal(a, programId)
      c.pages.push(opts.before)
      if (!opts.before) c.opened++
      const records = c.list.filter(x => !c.omit?.(x)).map(x =>
        ({ slot: x.slot, signature: x.transaction.signatures[0], err: x.meta.err, blockTime: x.blockTime }))
      records.sort((a, b) => b.slot - a.slot)
      const offset = opts.before ? records.findIndex(r => r.signature === opts.before) + 1 : 0
      return records.slice(offset, offset + Math.min(c.limit ?? 1000, opts.limit))
    }
    assert.equal(opts.maxSupportedTransactionVersion, 1)
    if (method === 'getBlock') {
      assert.equal(opts.transactionDetails, 'signatures')
      return { blockhash: a + '/' + c.fork, signatures: c.list.filter(x => x.slot === a).map(x => x.transaction.signatures[0]) }
    }
    assert.equal(method, 'getTransaction')
    assert.equal(opts.encoding, 'json')
    c.calls.push(a)
    if (c.rate === a) throw new Error('429')
    if (c.missing === a) return null
    return c.list.find(x => x.transaction.signatures[0] === a)
  }
  c.open = (pageSize = 512) => createIndex({ db, programId, startSlot: 10, rpc, pageSize })
  return c
}

test('all eight event types, LE bytes, signed expiry, zero memo and u64 maximum', async t => {
  const items = [note(0), [2, digest, digest], [3, 1, 2, max, '2', '3', '4', '5', '6'], root(1),
    [5, digest, 4096, max, address, -42], [6, digest, 256, '3', max], asset, [8, 1, address, max],
    [1, 1, 0, digest, 2, 444, '0', '']]
  const expected = items.map(item => row('tx', 10, item))
  assert.equal(Buffer.from(unbase58(encodeEvent(expected[0]))).toString('hex'),
    '53454c4f52410101' + '00'.repeat(12) + digest + '01000000000000000a00000000000000020000ff')
  assert.equal(Buffer.from(unbase58(encodeEvent(expected[4]))).toString('hex'),
    '53454c4f52410105' + digest + '0010' + 'ff'.repeat(8) + '02'.repeat(32) + 'd6ffffffffffffff')
  const index = chain(t, tx('tx', 10, ...items)).open()
  await index.sync()
  assert.deepEqual(index.read(), { from: 0, next: 9, total: 9, items: expected, slot: 20 })
})

test('only successful self-CPI events, including nested calls with address lookups', async t => {
  const x = tx('ok', 17, asset), bad = tx('failed', 11, asset)
  bad.meta.err = { InstructionError: [0, 'failure'] }
  x.transaction.message = { accountKeys: [address], instructions: [{ programIdIndex: 0 }, { programIdIndex: 1 }] }
  x.meta.loadedAddresses = { writable: [], readonly: [programId] }
  const data = x.meta.innerInstructions[0].instructions[0].data
  const ix = (programIdIndex, stackHeight, d = data) => ({ programIdIndex, stackHeight, data: d })
  x.meta.innerInstructions = [
    { index: 1, instructions: [ix(0, 2), ix(1, 3), ix(1, 2, encodeEvent(row('ok', 17, note(0))))] },
    { index: 0, instructions: [ix(1, 2, '11'), ix(1, 3), ix(1, 2)] }
  ]
  const c = chain(t, tx('old', 9, asset), bad, x, tx('future', 21, asset))
  c.frozen = 5
  const index = c.open()
  await index.sync()
  assert.deepEqual(index.read().items, [row('ok', 17, asset), row('ok', 17, note(0))])
  assert.deepEqual(c.calls, ['ok'])
})

test('1001 signatures across pages, block order across page boundaries and one concurrent scan', async t => {
  const list = Array.from({ length: 1001 }, (_, i) => tx('sig' + i, 15, note(i)))
  const c = chain(t, ...list), index = c.open()
  await Promise.all([index.sync(), index.sync(), index.sync()])
  assert.deepEqual(c.pages, [undefined, 'sig999', 'sig1000'])
  assert.equal(index.read().total, 1001)
  assert.equal(index.read().next, 512)
  assert.deepEqual(index.read(1000).items, [row('sig1000', 15, note(1000))])
  c.calls = []
  await c.open().sync()
  assert.deepEqual(c.calls, [])
})

test('restart after 429 and missing receipt retains successful slots without publishing partial rows', async t => {
  const c = chain(t, ...Array.from({ length: 70 }, (_, i) => tx('s' + i, 10 + i, note(i))))
  c.frozen = c.head = 79
  c.rate = 's67'
  const index = c.open()
  await assert.rejects(index.sync(), { code: 'RPC_UNAVAILABLE', status: 503 })
  assert.throws(() => index.read(), { code: 'SYNC', status: 503 })
  c.calls = []
  c.rate = null
  c.missing = 's68'
  await assert.rejects(c.open().sync(), { code: 'SYNC' })
  assert.deepEqual(c.calls, ['s67', 's68'])
  c.calls = []
  const next = c.open()
  c.missing = null
  await next.sync()
  assert.deepEqual(c.calls, ['s68', 's69'])
  assert.equal(next.read().total, 70)
})

test('confirmed fork replaces a replayed signature and removes orphaned tail events', async t => {
  const c = chain(t, tx('base', 12, note(0)), tx('a', 16, note(1)), tx('b', 19, root(2)))
  const index = c.open()
  await index.sync()
  assert.equal(index.read().total, 3)
  const changed = [...note(1).slice(0, -1), 'aa']
  c.head = 17
  c.fork++
  c.list.splice(1, 2, tx('a', 16, changed))
  c.calls = []
  await index.sync()
  assert.deepEqual(c.calls, ['a'])
  assert.deepEqual(index.read(1), { from: 1, next: 2, total: 2, items: [row('a', 16, changed)], slot: 17 })
  assert.throws(() => index.read(3), { code: 'SYNC', status: 409 })
  c.list.splice(1)
  c.head = 15
  c.fork++
  await index.sync()
  assert.deepEqual(index.read().items, [row('base', 12, note(0))])
})

test('a gap below the last finalized checkpoint triggers a deployment rescan, persistent gaps roll back', async t => {
  const c = chain(t, tx('a', 11, note(0)), tx('b', 12, note(1)))
  c.omit = x => x.slot === 12 && c.opened < 3
  const index = c.open()
  await index.sync()
  assert.equal(index.read().total, 1)
  c.list.push(tx('c', 18, note(2), root(3)))
  await index.sync()
  assert.equal(c.opened, 3)
  const before = index.read()
  assert.equal(before.total, 4)
  c.list.push(tx('d', 19, root(4)))
  await assert.rejects(index.sync(), { code: 'SYNC', status: 503 })
  assert.equal(c.opened, 5)
  assert.deepEqual(index.read(), before)
  c.list.push(tx('extra', 17, note(0)))
  await assert.rejects(index.sync(), { code: 'SYNC', status: 503 })
  assert.deepEqual(index.read(), before)
})

test('truncated memo, extra data, unknown event and missing CPI metadata fail closed', async t => {
  const x = tx('a', 10, note(0))
  const c = chain(t, x), index = c.open(), ix = x.meta.innerInstructions[0].instructions[0]
  const bytes = Buffer.from(unbase58(ix.data))
  for (const b of [bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.of(0)]), Buffer.from('SELORA\x01\x09')]) {
    ix.data = base58(b)
    await assert.rejects(index.sync(), { code: 'SYNC' })
  }
  x.meta.innerInstructions = null
  await assert.rejects(index.sync(), { code: 'SYNC' })
  assert.throws(() => index.read(), { code: 'SYNC' })
})

test('field digests use canonical encodings while meter roots accept all 32 bytes', async t => {
  const out = '01000000ffffffff' + '00'.repeat(24)
  const c = chain(t, tx('a', 10, [2, digest, out])), index = c.open()
  await assert.rejects(index.sync(), { code: 'SYNC' })
  c.list = [tx('b', 10, [5, out, 1, '2', address, time])]
  await index.sync()
  assert.equal(index.read().items[0][4], out)
})

test('paged HTTP, validators, no wallet or repeated fields and strict cursor parsing', async t => {
  const c = chain(t, tx('a', 11, note(0), root(1))), index = c.open(1)
  await index.sync()
  const get = (query = '', etag) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v },
      writeHead(status) { this.status = status }, end(body) { this.body = body } }
    index.serve({ headers: { 'if-none-match': etag } }, res, new URLSearchParams(query))
    return res
  }
  const r = get()
  assert.deepEqual(JSON.parse(r.body), { from: 0, next: 1, total: 2, items: [row('a', 11, note(0))], slot: 20 })
  assert.match(r.headers['Cache-Control'], /public.*must-revalidate/)
  const tag = r.headers.ETag
  assert.ok(tag)
  assert.equal(get('from=0', tag).status, 304)
  assert.equal(get('', 'W/' + tag).body, undefined)
  assert.equal(get('from=1', tag).status, 200)
  assert.deepEqual(JSON.parse(get('from=2').body).items, [])
  for (const query of ['wallet=abc', 'from=1&from=2', 'from=0&nf=1', 'from=-1', 'from=0.2', 'from=', 'from=01', 'from=9007199254740992'])
    assert.throws(() => get(query), { code: 'INVALID_INPUT', status: 400 })
  assert.throws(() => get('from=3'), { code: 'SYNC', status: 409 })
})

