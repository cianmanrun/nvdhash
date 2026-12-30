import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { base58 } from '../../../app/pool/wire.mjs'
import { Fault } from '../../../server/common.mjs'
import { verifyCard } from '../../machine/client/wire.js'
import config from '../../config.json' with { type: 'json' }
import {legacyFee} from '../../launch/test/legacy.mjs'
import { checkCard, issuance } from '../issuance.mjs'
import { launchChain } from '../chain.mjs'
import { database } from '../store.mjs'

const sharp = createRequire(new URL('../../../server/package.json', import.meta.url))('sharp')
const address = () => base58(randomBytes(32))
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const machine = base58(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'))
const trusted = [{ publicKey: machine, address: 'http://localhost', composeHash: 'a'.repeat(64) }]
const at = 1800000000
function issue(fields = {}) {
  const data = { v: 1, commitment: randomBytes(32).toString('hex'), params: '750000000', owner: address(), machine, at, ...fields }
  const hash = createHash('sha256').update(JSON.stringify(data)).digest()
  return { ...data, signature: sign(null, hash, privateKey).toString('base64') }
}
const fault = code => e => e instanceof Fault && e.code === code
const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#012345' } }).png().toBuffer()
const body = () => ({ name: 'SeloraX1.0', symbol: 'SX', about: 'Model\nversion 1', image: 'data:image/png;base64,' + png.toString('base64'), card: issue() })

function fixture(t) {
  const root = join(import.meta.dirname, '../.test-data')
  mkdirSync(root, { recursive: true })
  const tmp = mkdtempDisposableSync(join(root, 'issuance-')), dir = tmp.path
  const chain = {
    prepare: async () => ({ mint: address(), transactions: ['tx'] }),
    versionMemo: async (card, mint) => ({ transactions: [mint + card.commitment] }),
    estimate: (params, initialBuySol = 0) => ({ params, initialBuySol, rent: '0.1' })
  }
  const state = { dir, origin: 'http://localhost:41247', chain, machines: () => trusted, time: at * 1000, now: () => state.time }
  state.start = () => {
    state.db?.close()
    state.db = database(dir)
    return issuance(state)
  }
  state.confirm = ({ mint, card, name, symbol, version, uri, about }) => {
    if (!version) state.db.prepare('INSERT INTO models(mint,name,symbol,creator,params,createdAt,uri,about) VALUES(?,?,?,?,?,?,?,?)')
      .run(mint, name, symbol, card.owner, card.params, state.time / 1000, uri, about)
    state.db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)').run(mint, card.commitment, state.time / 1000, 'tx', JSON.stringify(card))
  }
  t.after(() => { state.db?.close(); tmp.remove() })
  return state
}

test('certificates verify only canonical fields signed by a registered machine', () => {
  const card = issue()
  assert.deepEqual(checkCard({ signature: card.signature, ...card }, trusted), card)
  assert.throws(() => checkCard(card, []), fault('UNTRUSTED_MACHINE'))
  for (const fields of [{ owner: address() }, { params: '1' }, { at: card.at + 1 }, { commitment: '0'.repeat(64) }, { signature: issue().signature }]) {
    assert.throws(() => checkCard({ ...card, ...fields }, trusted), fault('INVALID_SIGNATURE'))
  }
  for (const fields of [{ v: 2 }, { params: '01' }, { params: '0' }, { params: '18446744073710' }, { params: 100 }, { owner: 'z'.repeat(44) },
    { commitment: 'A'.repeat(64) }, { at: 1.5 }, { note: 'extra' }]) assert.throws(() => checkCard(issue(fields), trusted), fault('INVALID_CARD'))
})

test('the machine client and backend accept the same detached certificate signature', async t => {
  const state = fixture(t), api = state.start(), input = body(), { signature, ...card } = input.card
  const detached = { card, signature }
  assert.deepEqual(await verifyCard(detached, machine), card)
  assert.deepEqual(checkCard(detached, trusted), input.card)
  assert.deepEqual(checkCard({ ...detached, accepted: 'internal' }, trusted), input.card)
  const prepared = await api.prepare({ ...input, ...detached })
  assert.deepEqual(prepared.card, input.card)
  state.confirm(api.pending(prepared.mint))
  assert.deepEqual(await api.prepare({ card: detached }), { mint: prepared.mint, existing: true })
  await assert.rejects(api.prepare({ ...input, signature }), fault('INVALID_CARD'))
})

test('the launch adapter encodes a first purchase and a full-length metadata record offline', async t => {
  const state = fixture(t), api = state.start(), rpc = async method => {
    if (method === 'getLatestBlockhash') return { value: { blockhash: address(), lastValidBlockHeight: 1234 } }
    if (method === 'getAccountInfo') return { value: null }
    if (method === 'getMinimumBalanceForRentExemption') return 12345
    assert.fail(method)
  }
  Object.assign(state.chain, launchChain({ ...state, config: { ...config, fee:legacyFee, platformWallet: address() }, connected: true, rpc }))
  const card = issue({ params: '18446744073709' }), initialBuySol = '0.1'
  const fees = await api.estimate(card.params, initialBuySol)
  assert.equal(fees.initialBuyLamports, 100_000_000)
  const input = { ...body(), card, initialBuySol, name: 'M'.repeat(32), symbol: 'S'.repeat(10) }
  const { transactions, uri } = await api.prepare(input)
  assert.equal(transactions.length, 2)
  for (const encoded of transactions) {
    const bytes = Buffer.from(encoded, 'base64')
    assert.ok(bytes.length > 0 && bytes.length <= 1232)
  }
  const init = Buffer.from(transactions[1], 'base64')
  assert.ok(init.includes(uri))
  assert.ok(init.includes(card.signature))
  assert.equal(JSON.parse((await api.asset(new URL(uri).pathname)).data).name, input.name)
})

test('launch, estimate and immutable hosted assets survive restart and reservation expiry', async t => {
  const state = fixture(t), api = state.start(), input = { ...body(), initialBuySol: 0.125 }
  const { card, name, symbol, about, initialBuySol } = input
  const calls = []
  state.chain.prepare = async opts => { calls.push(opts); return { mint: address(), transactions: ['tx'] } }
  assert.deepEqual(await api.estimate(card.params), { params: card.params, rent: '0.1', initialBuySol: 0 })
  assert.deepEqual(await api.estimate(card.params, '0.125'), { params: card.params, rent: '0.1', initialBuySol: '0.125' })
  await assert.rejects(api.estimate('1e9'), fault('INVALID_INPUT'))
  await assert.rejects(api.estimate(card.params, config.curve.graduationSol), fault('INVALID_INPUT'))
  const { mint, uri, transactions } = await api.prepare(input)
  assert.deepEqual(calls, [{ card, name, symbol, uri, initialBuySol, creator: card.owner }])
  assert.deepEqual(transactions, ['tx'])
  const original = api.pending(mint)
  assert.deepEqual(original, { mint, uri, card, name, symbol, about, creator: card.owner, version: false })
  state.time += 130000
  const next = state.start()
  assert.deepEqual(next.pending(mint, card.commitment), original)
  assert.equal(new URL(uri).origin, state.origin)
  assert.match(new URL(uri).pathname, /^\/m\/[\w-]{19}$/)
  assert.ok(Buffer.byteLength(uri) <= 44)
  const meta = await next.asset(new URL(uri).pathname), json = JSON.parse(meta.data)
  assert.match(meta.type, /^application\/json/)
  assert.deepEqual(json, { name, symbol, description: about, image: json.image, card })
  assert.equal(new URL(json.image).origin, state.origin)
  const image = await next.asset('/api/image/' + mint)
  assert.deepEqual(image, await next.asset(new URL(json.image).pathname))
  const { format, width, height } = await sharp(image.data).metadata()
  assert.deepEqual([image.type, format, width, height], ['image/webp', 'webp', 256, 256])
  for (const path of ['/api/image/../../x', '/api/image/test.db', '/api/metadata/' + mint, '/api/image/' + address(), '/api/image/' + '0'.repeat(64) + '.webp']) {
    assert.equal(await next.asset(path), null)
  }
  const retry = await next.prepare({ ...input, about: 'Different description' })
  assert.notEqual(retry.uri, uri)
  assert.deepEqual(await next.asset(new URL(uri).pathname), meta)
})

test('pending requests exclude duplicate commitments, creators and normalized names across connections', async t => {
  const state = fixture(t), api = state.start(), input = body()
  const peer = database(state.dir), other = issuance({ ...state, db: peer })
  try {
    const active = api.prepare(input)
    for (const copy of [input, { ...input, name: 'X', card: issue({ owner: input.card.owner }) }, { ...body(), name: ' ＳＥＬＯＲＡx1.0 ' },
      { ...body(), name: 'Y', card: issue({ commitment: input.card.commitment }) }]) {
      await assert.rejects(other.prepare(copy), fault('PREPARE_PENDING'))
    }
    const { mint } = await active
    state.confirm(api.pending(mint))
    assert.deepEqual(await other.prepare({ card: input.card }), { mint, existing: true })
    await assert.rejects(other.prepare({ ...input, card: issue({ owner: input.card.owner }) }), fault('RATE_LIMIT'))
    await assert.rejects(other.prepare({ ...body(), name: 'sELORAx1.0' }), fault('NAME_TAKEN'))
    state.time += 60_000
    assert.ok((await other.prepare({ ...input, name: 'Another', card: issue({ owner: input.card.owner }) })).mint)
  } finally { peer.close() }
})

test('a concurrent confirmation or machine revocation invalidates the prepared transaction', async t => {
  const state = fixture(t), registered = [...trusted], input = body(), confirmed = address(), draft = address()
  state.machines = () => registered
  const api = state.start()
  state.chain.prepare = async () => { registered.pop(); return { mint: draft } }
  await assert.rejects(api.prepare(input), fault('UNTRUSTED_MACHINE'))
  assert.equal(api.pending(draft), null)
  registered.push(...trusted)
  state.chain.prepare = async ({ uri }) => { state.confirm({ ...input, uri, mint: confirmed }); return { mint: draft } }
  assert.deepEqual(await api.prepare(input), { mint: confirmed, existing: true })
  assert.equal(api.pending(draft), null)
})

test('image processing limits concurrent uploads and releases rejected reservations', async t => {
  const state = fixture(t), api = state.start(), inputs = Array.from({ length: 10 }, (_, i) => ({ ...body(), name: 'Model ' + i }))
  const results = await Promise.allSettled(inputs.map(input => api.prepare(input)))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 4)
  assert.equal(results.filter(r => fault('IMAGE_BUSY')(r.reason)).length, 6)
  assert.ok((await api.prepare(inputs[9])).mint)
})

test('the mint alias cannot attach an unconfirmed image to a different on-chain URI', async t => {
  const state = fixture(t), api = state.start(), input = body(), result = await api.prepare(input)
  state.confirm({ ...api.pending(result.mint), uri: 'https://example.org/another.json' })
  assert.equal(await api.asset('/api/image/' + result.mint), null)
  assert.ok(await api.asset(new URL(result.uri).pathname))
})

test('bad metadata, invalid images and a failed chain adapter leave no reservation', async t => {
  const state = fixture(t), api = state.start(), input = body()
  for (const fields of [{ creator: address() }, { name: '🌐'.repeat(9) }, { symbol: 'Two Words' }, { about: '<img src=x>' },
    { about: 'A'.repeat(1001) }, { initialBuySol: -1 }, { initialBuySol: '0.0000000001' }, { image: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { image: png.subarray(0, 16).toString('base64') }]) await assert.rejects(api.prepare({ ...input, ...fields }), fault('INVALID_INPUT'))
  const prepare = state.chain.prepare
  state.chain.prepare = () => { throw Error('RPC') }
  await assert.rejects(api.prepare(input), /RPC/)
  state.chain.prepare = prepare
  assert.ok((await api.prepare(input)).mint)
})

test('a version preserves launch metadata, owner and parameter count, and cannot reuse a commitment', async t => {
  const state = fixture(t), api = state.start(), input = body(), { mint } = await api.prepare(input)
  const card = issue({ owner: input.card.owner })
  await assert.rejects(api.prepare({ card, mint }, true), fault('NOT_FOUND'))
  const original = api.pending(mint)
  state.confirm(original)
  for (const bad of [issue(), issue({ owner: card.owner, params: '750000001' })]) {
    await assert.rejects(api.prepare({ mint, card: bad }, true), fault('VERSION_MISMATCH'))
  }
  const result = await api.prepare({ mint, card, about: 'unverified' }, true)
  assert.deepEqual(result.transactions, [mint + card.commitment])
  const update = api.pending(mint, card.commitment)
  assert.deepEqual(update, { ...original, card, version: true })
  assert.deepEqual(api.pending(mint), original)
  state.confirm(update)
  assert.deepEqual(await api.prepare({ mint, card }, true), { mint, existing: true })
  assert.deepEqual(await api.prepare({ card }), { mint, existing: true })
})
