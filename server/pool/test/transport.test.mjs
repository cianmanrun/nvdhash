import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { indexedDB } from 'fake-indexeddb'
import { createTransport } from '../../../app/pool/transport.mjs'
import { base58, decodeTransaction, unbase58 } from '../../../app/pool/wire.mjs'

const address = () => base58(randomBytes(32))
const chain = 'solana:mainnet'
async function setup(t, opts = {}) {
  if (!globalThis.indexedDB) {
    globalThis.indexedDB = indexedDB
    t.after(() => { delete globalThis.indexedDB })
  }
  const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])
  const account = { address: base58(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))), chains: [chain] }
  const programId = address(), id = randomBytes(32).toString('hex')
  const body = { order: 'deadbeef', proof: 'c0de', memos: ['12', '34'], publicInputs: '98' }
  const balances = new Map([[account.address, 500000]]), statuses = new Map(), sent = []
  const amount = a => balances.get(a) ?? 0
  const config = { budget: 200000, lose: false, lostWallet: false, signing: 0, session: false }
  async function execute(raw, wallet = false) {
    const tx = decodeTransaction(raw)
    const key = await crypto.subtle.importKey('raw', unbase58(tx.payer), 'Ed25519', false, ['verify'])
    const sig = wallet ? new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, tx.message)) : tx.signature
    assert.ok(await crypto.subtle.verify('Ed25519', key, sig, tx.message))
    const ix = tx.instructions[0]
    let cost = 5000
    if (ix.programId === '1'.repeat(32)) {
      assert.equal(tx.version, 'legacy')
      assert.equal(ix.keys[0].pubkey, tx.payer)
      assert.equal(ix.keys[1].isWritable, true)
      const data = Buffer.from(ix.data)
      assert.equal(data.readUInt32LE(), 2)
      const n = Number(data.readBigUInt64LE(4)), to = ix.keys[1].pubkey
      assert.ok(n > 0 && amount(tx.payer) >= cost + n)
      balances.set(to, amount(to) + n)
      cost += n
    } else {
      assert.equal(ix.programId, programId)
      assert.equal(tx.version, 1)
      assert.notEqual(tx.payer, account.address)
      if (ix.data[0] === 3) { cost += 50000; config.session = true }
      if ([6, 14].includes(ix.data[0])) { cost -= 50000; config.session = false }
    }
    balances.set(tx.payer, amount(tx.payer) - cost)
    sent.push(tx)
    statuses.set(base58(sig), { err: null, confirmationStatus: 'confirmed' })
    if (config.lose) throw Error()
    return sig
  }
  async function rpc(method, [arg]) {
    if (method === 'getBalance') return { value: amount(arg) }
    if (method === 'getBlockHeight') return config.height ?? 100
    if (method === 'getLatestBlockhash') return { value: { blockhash: address(), lastValidBlockHeight: 200 } }
    if (method === 'getSignatureStatuses') return { value: [statuses.get(arg[0]) ?? null] }
    if (method === 'getFeeForMessage') return { value: 5000 }
    if (method === 'sendTransaction') return base58(await execute(Buffer.from(arg, 'base64')))
    assert.fail(method)
  }
  const provider = { features: { 'solana:signAndSendTransaction': { async signAndSendTransaction(args) {
    assert.equal(args.account, account)
    assert.equal(args.chain, chain)
    config.signing++
    if (config.drop) throw Error()
    const signature = await execute(args.transaction, true)
    if (config.lostWallet) throw Error()
    return [{ signature }]
  } } } }
  const args = { account, provider, programId, id, body }
  const open = () => createTransport({ rpc, programId, chain, pollMs: 1, timeoutMs: 25,
    selfBudget: () => config.budget, trees: () => [1], status: () => ({ begin: config.session ? [0] : [] }),
    instructions: x => [{ programId, keys: [{ pubkey: x.payer, isSigner: true }],
      data: x.kind === 'close' ? Uint8Array.of(14) : x.data }], ...opts })
  return { open, args, config, sent, statuses, amount, wallet: account.address }
}

test('legacy deposit, v1 self withdrawal, confirmed signature after lost RPC reply and excess refund', async t => {
  const { open, args, sent, config, wallet, amount } = await setup(t)
  const tx = open()
  assert.deepEqual(tx.trees(), [1])
  assert.deepEqual(tx.status(), { begin: [] })
  const raw = await tx.build({ kind: 'deposit', payer: wallet, data: Uint8Array.of(2) })
  const deposit = decodeTransaction(raw)
  assert.equal(deposit.version, 'legacy')
  assert.ok(deposit.signature.every(x => !x))
  const self = await tx.self(args)
  assert.equal(amount(self.payer), 200000)
  assert.equal(amount(wallet), 295000)
  config.lose = true
  for (const [kind, op] of [['begin', 3], ['query', 4], ['finish', 6]]) {
    const sig = await self.send({ id: args.id, kind, payer: self.payer, data: Uint8Array.of(op) })
    assert.ok(await tx.confirm(sig))
  }
  await self.close()
  assert.equal(await tx.balance(wallet), 475000n)
  assert.equal(amount(self.payer), 0)
  assert.equal(config.signing, 1)
  assert.equal(sent.length, 5)
  assert.equal(await tx.recover(args), undefined)
})

test('interrupted withdrawal closes its session before refunding the payer', async t => {
  const { open, args, sent, config, wallet, amount } = await setup(t)
  const { payer, send } = await open().self(args)
  await send({ kind: 'begin', payer, id: args.id, data: Uint8Array.of(3) })
  assert.equal(amount(payer), 145000)
  assert.ok(config.session)
  await open().recover(args)
  assert.equal(sent[2].instructions[0].data[0], 14)
  assert.equal(config.session, false)
  assert.equal(amount(wallet), 480000)
  assert.equal(amount(payer), 0)
})

test('reload retrieves the same non-exportable payer after a lost wallet reply, then recovers unused funds', async t => {
  const { open, args, sent, config, wallet, amount } = await setup(t)
  config.lostWallet = true
  await assert.rejects(open().self(args), { code: 'WALLET' })
  const self = await open().self(args)
  assert.equal(self.payer, sent[0].instructions[0].keys[1].pubkey)
  assert.equal(config.signing, 1)
  await assert.rejects(self.send({ id: 'wrong', payer: self.payer, kind: 'query' }), { code: 'INVALID_INPUT' })
  await open().recover(args)
  assert.equal(amount(wallet), 490000)
  assert.equal(amount(self.payer), 0)
})

test('rejects missing budget and insufficient funds before requesting a signature', async t => {
  const { open, args, config } = await setup(t)
  config.budget = 500000
  await assert.rejects(open().self(args), { code: 'BALANCE' })
  const other = await setup(t, { selfBudget: undefined })
  await assert.rejects(other.open().self(other.args), { code: 'RELAY_OFF' })
  assert.equal(config.signing + other.config.signing, 0)
})

test('pending signatures time out and confirmed failures surface as errors', async t => {
  const { open, statuses } = await setup(t)
  const tx = open(), sig = base58(randomBytes(64))
  assert.equal(await tx.confirm(sig), false)
  statuses.set(sig, { confirmationStatus: 'confirmed', err: 'AccountNotFound' })
  await assert.rejects(tx.confirm(sig), { code: 'REVERT' })
})

test('an ambiguous wallet failure does not cause a second funding transfer before expiry', async t => {
  const { open, args, config } = await setup(t)
  config.drop = true
  await assert.rejects(open().self(args), { code: 'WALLET' })
  await assert.rejects(open().recover(args), { code: 'TIMEOUT' })
  await assert.rejects(open().self(args), { code: 'TIMEOUT' })
  assert.equal(config.signing, 1)
  config.height = 201
  await open().recover(args)
  config.drop = false
  const self = await open().self(args)
  assert.equal(config.signing, 2)
  await self.close()
})
