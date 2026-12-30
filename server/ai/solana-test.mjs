import assert from 'node:assert/strict'
import { randomBytes, verify, createPublicKey } from 'node:crypto'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { signer } from '../pool/sender.mjs'
import { pda } from '../../app/pool/program.mjs'
import { base58, unbase58, decodeTransaction } from '../../app/pool/wire.mjs'
import { meter } from '../../sol/client/order.mjs'
import { solana } from './solana.mjs'
import { ledger } from './meter.mjs'
import { sha } from '../common.mjs'

const programId = base58(randomBytes(32)), wallet = signer(randomBytes(32)), clock = Math.floor(Date.now() / 1000)
const pub = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), unbase58(wallet.address)]),
  type: 'spki', format: 'der' })
const test = meter(10), root = test.root.slice(-64)
const data = Buffer.alloc(180), config = Buffer.alloc(112), tree = Buffer.alloc(10904)
data[0] = 8
data.write(root, 4, 'hex')
data.writeUInt16LE(10, 36)
data.writeBigUInt64LE(100n, 38)
data.set(unbase58(wallet.address), 46)
data.writeBigUInt64LE(BigInt(clock + 900), 78)
config[0] = 1
config.writeUInt32LE(2, 80)
tree[0] = 3
for (const i of [8, 12, 16]) tree.writeUInt32LE(1, i)
const valid = '01'.repeat(32)
tree.write(valid, 2712, 'hex')
const meterAccount = pda(programId, 'meter', Buffer.from(root, 'hex'))
const accounts = new Map([[meterAccount, data], [pda(programId, 'config'), config],
  [pda(programId, 'tree', Buffer.alloc(4)), tree]])
let height = 30, submitted = [], status = null, owner = programId
async function rpc(method, [arg] = []) {
  if (method === 'getAccountInfo') {
    const b = accounts.get(arg)
    return { value: b ? { owner, lamports: 1, executable: false, data: [b.toString('base64'), 'base64'] } : null }
  }
  if (method === 'getLatestBlockhash') return { value: { blockhash: base58(randomBytes(32)), lastValidBlockHeight: height + 150 } }
  if (method === 'simulateTransaction') return { value: { err: null } }
  if (method === 'sendTransaction') {
    const tx = decodeTransaction(Buffer.from(arg, 'base64'))
    assert.equal(tx.version, 1)
    assert(verify(null, tx.message, pub, tx.signature))
    assert.equal(tx.payer, wallet.address)
    assert.equal(tx.instructions[0].keys[7].pubkey, meterAccount)
    assert.equal(Buffer.from(tx.instructions[0].data).toString('hex'), '080300' + test.reveal(3).slice(-64))
    assert.equal(tx.instructions[1].data[0], 10)
    submitted.push(base58(tx.signature))
    if (submitted.length === 1) throw Error('Uncertain delivery.')
    return submitted.at(-1)
  }
  if (method === 'getSignatureStatuses') {
    assert.equal(arg[0], submitted.at(-1))
    return { value: [status] }
  }
  if (method === 'getBlockHeight') return height
  throw Error('Unexpected RPC method.')
}
const deps = solana({ PROGRAM: programId, AI_PAYEE: wallet.address, AI_ASSET_ID: 2 }, { payeeSigner: wallet, rpc })
assert(await deps.knownRoot(0, valid))
assert(!await deps.knownRoot(0, '02'.repeat(32)))
owner = base58(randomBytes(32))
await assert.rejects(deps.getMeter(root), { code: 'SYNC' })
owner = programId
const base = fileURLToPath(new URL('./.runs/', import.meta.url))
mkdirSync(base, { recursive: true })
const cfg = { dir: mkdtempSync(base + 'rpc-'), payee: wallet.address, unitLamports: 100, ttl: 3600, margin: 120, idle: 300 }
let b = ledger(cfg, deps)
const { sid } = await b.session(root, 100)
await assert.rejects(b.withSession(sha(sid), m => {
  b.pay(m, '7:' + test.reveal(7))
  b.record(m, 25000)
  return b.settle(m)
}), /Uncertain delivery/)
await b.stop()
b = ledger(cfg, deps)
await b.sweep()
assert.equal(submitted.length, 1)
height += 151
await b.sweep()
assert.equal(submitted.length, 2)
assert.notEqual(submitted[0], submitted[1])
status = { confirmationStatus: 'confirmed', slot: 99, err: null }
await b.sweep()
await b.stop()
assert.equal(submitted.length, 2)
accounts.set(meterAccount, Buffer.of(255))
assert.equal((await deps.getMeter(root)).status, 'closed')
console.log('local RPC: owner, root, signed meter_close + append, missing acknowledgement, expiry, confirmation and tombstone passed')
