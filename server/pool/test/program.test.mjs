import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createIndex } from '../index.mjs'
import { scan } from '../../../app/pool/account-state.mjs'
import { createProgram, pda } from '../../../app/pool/program.mjs'
import { base58, unbase58, message, transaction, decodeTransaction } from '../../../app/pool/wire.mjs'
import { createTransport } from '../../../app/pool/transport.mjs'
import { programSplit, split } from '../../../app/pool/client/split.mjs'
import { orderBytes } from '../../../app/pool/client/order.mjs'

const fill = n => Buffer.alloc(32, n), addr = n => base58(fill(n)), hash = n => fill(n).toString('hex')
const programId = addr(8), payer = addr(1), sys = addr(0), to = addr(5)
const pd = (...s) => pda(programId, ...s)
const tree = n => pd('tree', Buffer.from([n, 0, 0, 0]))
const data = b => ({ owner: programId, lamports: 1, data: [b.toString('base64'), 'base64'] })
const size = instructions => transaction(message({ payer, instructions, blockhash: sys, priority: 1n, heapSize: 262144 })).length
function setup(opts = {}) {
  const rows = new Map()
  function add(key, tag, len) {
    const b = Buffer.alloc(len)
    b[0] = tag
    rows.set(key, b)
    return b
  }
  const c = add(pd('config'), 1, 112)
  c.set(fill(4), 40); c[72] = 30; c[76] = 3; c[80] = 2
  c.writeBigUInt64LE(1000n, 88)
  const t = add(tree(0), 3, 10904)
  t[8] = 5; t[12] = 3; t[16] = 2
  t.set(fill(7), 2712); t.set(fill(9), 2744)
  const a = add(pd('asset-id', Uint8Array.of(2, 0, 0, 0)), 2, 72)
  a[1] = 6; a[4] = 2; a.set(fill(2), 8); a.set(fill(3), 40)
  const read = k => rows.has(k) ? data(rows.get(k)) : null
  const rpc = async (method, [k]) => {
    if (method === 'getAccountInfo') return { value: read(k) }
    if (method === 'getMultipleAccounts') return { value: k.map(read) }
    if (method === 'getBalance') return { value: 1234 }
    if (method === 'getMinimumBalanceForRentExemption') return 1000
    if (method === 'getLatestBlockhash') return { value: { blockhash: sys, lastValidBlockHeight: 42 } }
    if (method === 'getProgramAccounts') return [...rows].filter(([, b]) => b[0] === 4).map(([pubkey]) => ({ pubkey, account: read(pubkey) }))
    assert.fail(method)
  }
  const p = createProgram({ programId, rpc, proofDigest: () => fill(10), ...opts })
  const build = async (kind, args = {}) => p.instructions({ kind, payer, ...args })
  return { p, build, add, c, t, rows }
}

test('canonical PDA vectors, account snapshot, root ring, queue and spent prefix', async () => {
  const { p, build, add, t } = setup()
  // Solana web3.js PublicKey.findProgramAddressSync，event 的 bump 为 254。
  assert.equal(pd('event'), 'AtmZPazXtAMY42D1zCWyVAc4bgMwfT5tN27kgSBdqddh')
  assert.equal(tree(0), '8nksFL72JFsiaTpg2MGgnGKsyUnpoRp7U7JzEmJjCTBX')
  const cfg = await p.snapshot()
  assert.deepEqual([cfg.treasury, cfg.feeBps, cfg.minDeposit, cfg.deposited, cfg.assets[1].mint], [addr(4), 30, '1000', '234', addr(2)])
  assert.deepEqual(cfg.trees, [{ treeId: 0, count: 5, inserted: 3, root: hash(9) }])
  assert.deepEqual(await p.queue(), { treeId: 0, count: 2 })
  assert.deepEqual([...(await build('append', { append: 8 }))[0].data], [10, 0, 0, 0, 0, 2])
  const j = { tree: 0, root: hash(7), nfs: [hash(17), hash(18)] }
  await p.check(j)
  const nf = add(pd('nf', Uint8Array.of(68, 0)), 7, 24)
  nf[2] = 68; nf.fill(17, 8)
  await assert.rejects(p.check(j), { code: 'ALREADY_SPENT' })
  await assert.rejects(p.check({ ...j, root: hash(6) }), { code: 'UNKNOWN_ROOT' })
  t[8] = 70
  await assert.rejects(p.trees(), { code: 'SYNC' })
})

test('legacy deposits, tree rollover, pinned root, finish accounts, meter close and refund', async () => {
  const { build, t, add, p } = setup()
  const args = { asset: 1, amount: 1200n, part: hash(11), lock: false, memo: 'abcd' }
  const [dep, append] = await build('deposit', args)
  const wallet = createTransport(p)
  const raw = await wallet.build({ ...args, payer, kind: 'deposit' })
  const tx = decodeTransaction(raw)
  assert.equal(tx.version, 'legacy')
  assert.deepEqual(tx.instructions.map(x => x.programId), ['ComputeBudget111111111111111111111111111111', programId, programId])
  assert.equal(Buffer.from(tx.instructions[0].data).readUInt32LE(1), 1400000)
  assert.equal(dep.keys[7].pubkey, pd('dep', fill(1)))
  assert.equal(dep.data.length, 48)
  assert.equal(append.data[5], 1)
  const [lock] = await build('deposit', { ...args, asset: 2, lock: true })
  assert.equal(lock.keys.length, 12)
  assert.equal(lock.data[45], 1)
  const root = hash(9), pub = Buffer.alloc(328)
  pub.set(fill(9), 128); pub.set(fill(17), 160); pub.set(fill(18), 192)
  const body = { publicInputs: pub, memos: ['abcd', 'ef'], order: orderBytes({ asset: 2, amount: 30n, recipient: to, deadline: 1, relayFee: 5n }) }
  const [pin] = await build('pin', { job: { root, tree: 0 } })
  const saved = add(pin.keys[1].pubkey, 5, 72)
  saved.set(pin.data.subarray(1), 4); saved.set(fill(1), 40)
  assert.equal((await build('unpin', { root }))[0].keys[1].pubkey, pin.keys[1].pubkey)
  t.writeUInt32LE(1048575, 8); t.writeUInt32LE(1048575, 12)
  const [exit, last, first] = await build('finish', { body })
  assert.equal(exit.keys[10].pubkey, pin.keys[1].pubkey)
  assert.equal(exit.keys[11].pubkey, to)
  assert.equal(exit.keys[17].pubkey, lock.keys[10].pubkey)
  assert.equal(exit.keys[18].pubkey, tree(1))
  assert.deepEqual([...exit.data.slice(-7)], [2, 0, 171, 205, 1, 0, 239])
  assert.deepEqual([last.data[1], last.data[5], first.data[1], first.data[5]], [0, 1, 1, 1])
  const m = add(pd('meter', fill(9)), 8, 120)
  m.set(fill(9), 4); m[36] = 2; m.set(fill(1), 46)
  const close = await build('meter_close', { root, k: 2, preimage: hash(6) })
  assert.equal(close.length, 1)
  assert.equal(close[0].data.length, 35)
  assert.equal((await build('meter_refund', { root }))[0].data[0], 9)
})

test('self payer recovers a Session from ext, reads 35 query flags and closes by digest', async () => {
  const { add, build, p } = setup()
  const h = hash(10), id = hash(20)
  const d = add(pd('session', fill(1), fill(10)), 4, 6744)
  d.set(fill(1), 8); d.set(fill(10), 40); d[80] = 1
  for (let i = 0; i < 8; i++) d.fill(20, 6480 + i * 8, 6484 + i * 8)
  assert.deepEqual((await p.status(id, payer)).begin, [0])
  d[80] = 4; d.set(fill(10), 96); d.writeBigUInt64LE((1n << 35n) - 1n, 88)
  assert.equal((await p.session({ body: {} }, payer)).queries.length, 35)
  assert.deepEqual([...(await build('close', { id }))[0].data], [14, ...fill(10)])
  assert.ok(await p.exists(h, payer))
  d[88 + 6] = 1
  await assert.rejects(p.exists(h, payer), { code: 'SYNC' })
})

test('trade tails bind the selected pool, token accounts and payer, and meter roots select the PDA', async () => {
  const pub = Buffer.alloc(328), pool = addr(7), vault = pd('vault')
  pub.set(fill(9), 128); pub.set(fill(17), 160); pub.set(fill(18), 192)
  const ata = pda('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', unbase58(vault), fill(3), fill(2))
  let invalid = false
  const tradeAccounts = (mint, opts) => {
    assert.deepEqual([mint, opts.venue, opts.pool, opts.payer], [addr(2), 2, pool, payer])
    const list = [invalid ? to : pool, mint, vault, ata, payer, addr(3), ...Array.from({ length: 13 }, (_, i) => addr(32 + i))]
    return { accounts: list.map((pubkey, i) => ({ pubkey, isSigner: i === 4, isWritable: [0, 2, 3, 4].includes(i) })) }
  }
  const { build } = setup({ tradeAccounts })
  const body = { publicInputs: pub, memos: ['01', '02', '03'] }
  for (const [assetIn, assetOut] of [[1, 2], [2, 1]]) {
    body.order = orderBytes({ assetIn, assetOut, amountIn: 100, minOut: 1, deadline: 9, pool, venue: 2, partialOut: hash(6) })
    const list = await build('finish', { body })
    assert.equal(list[0].data[0], 5)
    assert.deepEqual(list[0].keys.slice(13, 19).map(k => k.pubkey), [pool, addr(2), vault, ata, payer, addr(3)])
    assert.ok(size(list) <= 4096)
  }
  invalid = true
  await assert.rejects(build('finish', { body }), { code: 'INVALID_ROUTE' })
  body.order = orderBytes({ amount: 50, root: hash(22), units: 2, unitLamports: 25, payee: to, expiresAt: 10, partialRefund: hash(7) })
  const [open] = await build('finish', { body })
  assert.equal(open.keys[11].pubkey, pd('meter', fill(22)))
  assert.equal(open.data[0], 7)
})

test('real proof fixture matches both begin pieces and all 35 program queries', async () => {
  const file = readFileSync(new URL('../../../试验/Solana验证明/fixtures/a.bin', import.meta.url))
  const proof = file.subarray(328), publicInputs = file.subarray(0, 328), body = { proof, publicInputs }
  const raw = split(proof, publicInputs), expected = programSplit(proof, publicInputs)
  const p = createProgram({ programId })
  assert.equal(p.sessionKey({ body }), Buffer.from(expected.digest).toString('hex'))
  for (const kind of ['begin', 'query']) {
    const group = kind === 'begin' ? 'begin' : 'queries'
    for (const [index, data] of raw[group].entries()) {
      const list = await p.instructions({ kind, payer, index, data, body })
      assert.deepEqual(list[0].data.slice(kind === 'query' ? 1 : 33), expected[group][index])
      assert.ok(size(list) <= 4096)
      if (kind === 'query') assert.equal(size(list), 3902)
    }
  }
})

const programDir = new URL('../../../sol/program/', import.meta.url)
const production = 'target/sbpfv3-solana-solana/release/selora.so'
const built = [production, 'target/debug/pool-vm.exe', 'target/sbpfv3-solana-solana/debug/pool_fixture.so']
  .every(name => existsSync(new URL(name, programDir)))
test('Mollusk self-CPI bytes rebuild the same root and balance through SQLite', { skip: !built }, async t => {
  const { fixture } = await import('../../../sol/program/testlib.mjs')
  const client = await import('../../../app/pool/client/index.mjs')
  // 任务 13 的启动器按工作目录找已有二进制文件。只在同步 spawn 期间切换。
  const cwd = process.cwd()
  let starting
  try {
    process.chdir(fileURLToPath(programDir))
    starting = fixture(true, false, production)
  } finally { process.chdir(cwd) }
  const f = await starting
  t.after(() => f.stop())
  const payer = base58(f.p), programId = base58(f.program)
  const rpc = async (method, [key]) => {
    assert.equal(method, 'getAccountInfo')
    const a = await f.read(unbase58(key))
    return { value: a.lamports ? { owner: base58(a.owner), data: a.data, lamports: Number(a.lamports) } : null }
  }
  const p = createProgram({ programId, rpc }), seed = await client.generateSeed()
  const run = async (kind, args) => {
    const list = await p.instructions({ kind, payer, ...args })
    const ix = list.map(x => [Buffer.from(x.data).toString('hex'), x.keys.map(k =>
      [Buffer.from(unbase58(k.pubkey)).toString('hex'), (k.isSigner ? 2 : 0) | (k.isWritable ? 1 : 0)])])
    const r = await f.call({ ix })
    assert.ok(r.ok, kind + ' ' + r.err)
    return r
  }
  const amount = 100000000n, { part, memo } = await client.prepareDeposit(seed, 1, amount)
  const dep = await run('deposit', { asset: 1, amount, part, memo, lock: false })
  assert.equal(await p.deposits(payer), amount)
  const leaf = client.leaf(part, 1, amount)
  const inputs = await client.recover(seed, [{ type: 1, tree: 0, index: 0, asset: 1, amount, unlockDay: 0, leaf, memo }])
  const x = await client.prove({ seed, programId, feeBps: 25, inputs, leaves: [leaf],
    order: { asset: 1, amount: 10000000n, recipient: base58(f.recipient), deadline: 1814400600, executor: payer, relayFee: 5000n } })
  const body = { ...x, order: orderBytes(x.order) }
  const parts = split(x.proof, x.publicInputs)
  for (const [index, data] of parts.begin.entries()) await run('begin', { index, data, body })
  assert.deepEqual((await p.session({ body }, payer)).begin, [0, 1])
  for (const [index, data] of parts.queries.entries()) await run('query', { index, data, body })
  assert.equal((await p.session({ body }, payer)).queries.length, 35)
  const before = await f.read(f.recipient)
  const out = await run('finish', { body })
  assert.equal((await f.read(f.recipient)).lamports - before.lamports, 9995000n)
  assert.equal(await p.session({ body }, payer), null)
  assert.equal(await p.spent([inputs[0].nf]), true)
  // 只合成 RPC 的交易外壳，事件数据逐字节来自程序的自我 CPI。
  const rows = [f.events, dep.events, out.events].map((list, i) => ({
    signature: base58(Buffer.alloc(64, i + 1)), slot: i + 1, err: null, list }))
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const index = createIndex({ db, programId, startSlot: 1, rpc: async (name, [arg, opts]) => {
    if (name === 'getSlot') return 3
    if (name === 'getSignaturesForAddress') return opts.before ? [] : rows.toReversed()
    assert.equal(name, 'getTransaction')
    const { slot, list } = rows.find(r => r.signature === arg)
    return { slot, transaction: { signatures: [arg], message: { accountKeys: [programId], instructions: [{ programIdIndex: 0 }] } },
      meta: { err: null, innerInstructions: [{ index: 0, instructions: list.map(b => ({ programIdIndex: 0, stackHeight: 2, data: base58(b) })) }] } }
  } })
  await index.sync()
  const events = index.read().items, root = events.findLast(r => r[0] === 4)
  const tree = (await f.read(f.t)).data
  assert.equal(root[6], tree.toString('hex', 2712 + 32, 2712 + 64))
  const state = await scan(client, { seed, rows: events, trees: [{ treeId: 0, count: 3, inserted: 3, root: root[6] }],
    assets: [{ id: 1, decimals: 9 }] })
  assert.deepEqual(state.notes.map(n => n.amount), [90000000n])
  assert.equal(state.act[0].amount, 0.009995)
  t.diagnostic(JSON.stringify({ cpi: events.length, deposit: dep.cu, exit: out.cu, balance: String(state.notes[0].amount) }))
})
