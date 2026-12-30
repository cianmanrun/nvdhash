import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto'
import { base58, unbase58, message, transaction, decodeTransaction } from '../../../app/pool/wire.mjs'

const id = n => base58(new Uint8Array(32).fill(n))
const payer = id(11), blockhash = id(10), programId = id(12)
const ix = (n, keys = []) => ({ programId, keys, data: new Uint8Array(n) })
const input = { payer, blockhash, instructions: [ix(2)] }

test('Base58 preserves leading zeros, public keys and signatures', () => {
  assert.equal(payer, 'k7FaK87WHGVXzkaoHb7CdVPgkKDQhZ29VLDeBVbDfYn')
  assert.equal(id(0), '1'.repeat(32))
  for (const n of [0, 1, 32, 64, 255]) {
    const bytes = Uint8Array.of(0, 0, ...randomBytes(n))
    assert.deepEqual(unbase58(base58(bytes)), bytes)
  }
  for (const s of ['0', 'O', 'I', 'l', ' z', '中']) assert.throws(() => unbase58(s), { code: 'BASE58' })
})

test('Kit 8.7.0 v1 message vector with all configuration fields', () => {
  // anza-xyz/kit v8.7.0, packages/transaction-messages/src/codecs/v1/__tests__/message-test.ts
  const msg = message({ payer, blockhash, instructions: [], priority: 5000n, units: 200000,
    loadedAccountsDataSizeLimit: 64000, heapSize: 256000 })
  assert.deepEqual(msg, Uint8Array.of(129, 1, 0, 0, 31, 0, 0, 0, ...Array(32).fill(10),
    0, 1, ...Array(32).fill(11), 136, 19, 0, 0, 0, 0, 0, 0, 64, 13, 3, 0, 0, 250, 0, 0, 0, 232, 3, 0))
})

test('v1 headers precede payloads and Ed25519 signs the entire message', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const payer = base58(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32))
  const key = { pubkey: id(13) }, priority = (1n << 64n) - 1n
  const instructions = [ix(2, [key, { pubkey: payer, isSigner: true }, key]), ix(1, [{ ...key, isWritable: true }])]
  const msg = message({ payer, blockhash, instructions, priority })
  assert.deepEqual([...msg.slice(-15)], [2, 3, 2, 0, 2, 1, 1, 0, 1, 0, 1, 0, 0, 1, 0])
  const raw = transaction(msg, sign(null, msg, privateKey))
  const decoded = decodeTransaction(Buffer.from(raw))
  assert.equal(decoded.version, 1)
  assert.equal(decoded.payer, payer)
  assert.equal(decoded.blockhash, blockhash)
  assert.equal(decoded.priority, priority)
  assert.equal(decoded.units, 1400000)
  assert.equal(decoded.loadedAccountsDataSizeLimit, 67108864)
  assert.ok(decoded.instructions[0].keys[0].isWritable)
  assert.ok(verify(null, decoded.message, publicKey, decoded.signature))
  assert.deepEqual(raw.slice(0, -64), msg)
})

test('v1 and legacy size limits include signatures, legacy uses shortvec', () => {
  for (const [version, cap] of [[1, 4096], ['legacy', 1232]]) {
    const build = n => message({ payer, blockhash, version, instructions: [ix(n)] })
    const n = 128 + cap - transaction(build(128)).length
    const raw = transaction(build(n))
    assert.equal(raw.length, cap)
    const out = decodeTransaction(raw)
    assert.equal(out.version, version)
    assert.equal(out.instructions[0].data.length, n)
    if (version === 'legacy') {
      assert.equal(raw[0], 1)
      assert.deepEqual(raw.slice(65), build(n))
      assert.deepEqual([...raw.slice(-n - 2, -n)], [(n & 127) | 128, n >> 7])
    }
    assert.throws(() => build(n + 1), { code: 'TX_SIZE' })
    assert.throws(() => decodeTransaction(Uint8Array.of(...raw, 0)), { code: 'TX_SIZE' })
  }
})

test('invalid keys, signers, budgets, counts, masks, indexes and trailing bytes fail closed', () => {
  for (const patch of [{ payer: '1111' }, { blockhash: '1'.repeat(33) }, { units: 0 }, { priority: 1n << 64n },
    { priority: -1 }, { heapSize: 33000 }, { loadedAccountsDataSizeLimit: 0 }, { version: 0 },
    { instructions: Array(65).fill(ix(1)) }, { instructions: [ix(0, [{ pubkey: id(14), isSigner: true }])] },
    { instructions: [ix(0, Array.from({ length: 63 }, (_, i) => ({ pubkey: id(i + 20) })))] }]) {
    assert.throws(() => message({ ...input, ...patch }))
  }
  const raw = transaction(message(input))
  for (const [i, v] of [[0, 128], [1, 2], [2, 1], [4, 13], [4, 32], [40, 65], [41, 0], [114, 0], [114, 2]]) {
    const bad = raw.slice()
    bad[i] = v
    assert.throws(() => decodeTransaction(bad), { code: 'INVALID_TRANSACTION' })
  }
  assert.throws(() => decodeTransaction(Uint8Array.of(...raw, 0)))
  for (let i = 0; i < raw.length; i++) assert.throws(() => decodeTransaction(raw.subarray(0, i)))
  assert.throws(() => transaction(message(input), new Uint8Array(63)))
})
