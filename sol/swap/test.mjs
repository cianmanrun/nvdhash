import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
  ComputeBudgetProgram, AddressLookupTableAccount } from '@solana/web3.js'
import { build, env } from './build.mjs'
import { accounts } from './accounts.mjs'
import { quote } from './formula.mjs'
import './snapshot.mjs'

const probeBytes = build()
const data = JSON.parse(readFileSync('fixtures/state.json'))
const rpc = async (_, [keys]) => ({ value: keys.map(k => data.accounts[k] ?? null) })
const pk = k => new PublicKey(k), random = () => pk(randomBytes(32))
// 只固定本地测试程序的公钥，稳定 PDA 搜索的 CU。付款人每次新建。
const programId = pk(createHash('sha256').update('selora:swap:probe').digest())
const payer = Keypair.generate(), owner = payer.publicKey
const vault = PublicKey.findProgramAddressSync([Buffer.from('vault')], programId)[0]
const opts = { rpc, programId, payer: owner }
const vm = spawn('target/debug/swap-vm.exe', [programId.toString()], { env, windowsHide: true, stdio: ['pipe','pipe','inherit'] })
const lines = createInterface({ input: vm.stdout })[Symbol.asyncIterator]()
async function ask(q) {
  if (q) vm.stdin.write(JSON.stringify(q) + '\n')
  const r = await lines.next()
  if (r.done) throw Error('LiteSVM terminated')
  return JSON.parse(r.value)
}
const { blockhash } = await ask()
const sys = PublicKey.default.toString()
const funded = { lamports: 10000000000, owner: sys, data: '' }
const budget = ComputeBudgetProgram.setComputeUnitLimit({ units: 900000 })
const key = (pubkey, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable })
function message(ix, lookup = []) {
  return new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: ix.keys.some(x => x.isSigner) ? [budget, ix] : [ix] }).compileToV0Message(lookup)
}
async function send(ix, query = {}, bad = false, lookup = []) {
  const tx = new VersionedTransaction(message(ix, lookup))
  tx.sign([payer])
  const bytes = tx.serialize()
  assert(bytes.length <= 1232)
  const r = await ask({ ...query, tx: Buffer.from(bytes).toString('base64') })
  if (!bad && r.error) throw Error(r.error + '\n' + r.logs.join('\n'))
  if (bad) {
    assert(r.error && r.error.includes('InstructionError'), JSON.stringify(r))
    assert(r.logs.some(x => x.includes('Program ' + programId + ' invoke')))
  }
  return { ...r, bytes: bytes.length }
}
const state = (r, keys) => r.accounts.map((x, i) => ({ key: keys[i], data: Buffer.from(x?.data || '', 'base64'), lamports: BigInt(x?.lamports || 0) }))
const u64 = b => b.readBigUInt64LE()
const asAccount = (k, modify) => {
  const a = data.accounts[k], d = Buffer.from(a.data[0], 'base64')
  modify(d)
  return { ...a, data: d.toString('base64') }
}
const rows = [], errors = [], sizes = [], more = [], edges = []
async function test(c) {
  const { mint, venue, pool, symbol } = c
  const info = await accounts(mint, { ...opts, venue, pool })
  assert.deepEqual(await accounts(mint, opts), info)
  const template = await accounts(mint, { rpc })
  assert.equal(template.price, info.price)
  assert.equal(template.accounts[2].pubkey, null)
  assert.equal(template.accounts[4].pubkey, null)
  assert(info.accounts.every(x => x.pubkey))
  const metas = info.accounts.map(x => ({ ...x, pubkey: pk(x.pubkey) }))
  const get = info.accounts.map(x => x.pubkey)
  assert.equal(metas.length, [0,28,19,17][venue])
  assert.equal(get[2], vault.toString())
  function ix(dir, amount, keys = metas, bind = get) {
    const d = Buffer.alloc(106)
    d[0] = venue
    d[1] = dir
    d.writeBigUInt64LE(amount, 2)
    for (const [i, j] of [0,1,4].entries()) pk(bind[j]).toBuffer().copy(d, 10 + 32*i)
    return new TransactionInstruction({ programId, data: d, keys })
  }
  const create = new TransactionInstruction({ programId: pk(get[9]), data: Buffer.from([1]),
    keys: [key(owner,true,true), key(pk(get[3]),false,true), key(vault), key(pk(mint)), key(pk(sys)), key(pk(get[5]))] })
  await send(create, { reset: true })
  const attack = async (label, instruction, query = {}, code = '') => {
    const r = await send(instruction, query, true)
    assert(r.error.includes(code) && !r.error.includes('ComputationalBudgetExceeded'), label + ': ' + r.error)
    errors.push({ symbol, label, error: r.error })
  }
  let pre = state(await ask({ get }), get)
  async function fill(buy, n, record, tables = [], donated = 0n) {
    pre.slot = data.slot
    const expected = quote(venue, buy, n, pre)
    const tx = await send(ix(Number(buy), n), { get }, false, tables)
    const post = state(tx, get)
    assert(tx.logs.some(l => l.includes('Program ' + get[11] + ' success')))
    const change = i => post[i].lamports - pre[i].lamports
    const token = post[3].data.readBigUInt64LE(64) - pre[3].data.readBigUInt64LE(64)
    const actual = buy ? token : change(2), spent = buy ? -change(2) : -token
    const cost = -change(4) - BigInt(tx.fee)
    assert.equal(cost, venue === 3 ? 0n : change(venue === 1 ? 23 : 15) + (venue === 2 ? change(0) : 0n))
    assert.equal(post[10].lamports, donated)
    assert.equal(post[10].data.length, 0)
    assert.equal(u64(Buffer.from(tx.ret, 'base64')), actual)
    assert.equal(actual, expected)
    assert.equal(spent, n)
    const row = { venue, symbol, buy, amountIn: n, spent, actual, expected, diff: actual - expected, rent: cost,
      cu: tx.cu, count: get.length, unique: new Set(get).size, bytes: tx.bytes }
    record.push(row)
    pre = post
    return row
  }
  let n = 1000000n
  for (const buy of [true, false]) {
    const current = new Map(pre.map(x => [x.key, x.data]))
    const live = async (_, [ks]) => ({ value: ks.map(k => {
      const x = data.accounts[k]
      return x && current.has(k) ? { ...x, data: current.get(k) } : x ?? null
    }) })
    const { price } = await accounts(mint, { ...opts, venue, pool, rpc: live })
    const p = await send(ix(2, 0n))
    const b = Buffer.from(p.ret, 'base64')
    assert.equal(u64(b) + (b.readBigUInt64LE(8) << 64n), price)
    // 每个位置、每个方向都在可成交的前态测试。失败只能扣签名费。
    for (let j = 0; j < metas.length; j++) {
      const keys = metas.slice()
      keys[j] = key(random(), false, keys[j].isWritable)
      await attack((buy ? 'buy-' : 'sell-') + 'replace-' + j, ix(Number(buy), n, keys))
    }
    const after = state(await ask({ get }), get)
    assert.deepEqual(after.filter((_,i) => i !== 4), pre.filter((_,i) => i !== 4))
    pre = after
    const row = await fill(buy, n, rows)
    Object.assign(row, { price, priceCU: p.cu })
    console.log(symbol, buy ? 'buy' : 'sell', 'in', n, 'out', row.actual, 'expected', row.expected, 'CU', row.cu, 'payer rent', row.rent)
    n = row.actual
  }
  const common = [2,4,6,7,8,9,10,11,...(venue === 1 ? [12,13,14,15,16,22,23,24,25,26,27] : venue === 2 ? [12,15,16,17,18] : [12])]
  const addresses = [...new Set(common.map(i => get[i]).filter(k => k !== get[4]))]
  const lookup = new AddressLookupTableAccount({ key: random(), state: { deactivationSlot: (1n<<64n)-1n, lastExtendedSlot: 0,
    lastExtendedSlotStartIndex: 0, addresses: addresses.map(pk) } })
  const header = Buffer.alloc(56)
  header.writeUInt32LE(1)
  header.writeBigUInt64LE(lookup.state.deactivationSlot, 4)
  const table = Buffer.concat([header, ...lookup.state.addresses.map(k => k.toBuffer())])
  await ask({ set: { [lookup.key]: { owner: 'AddressLookupTab1e1111111111111111111111111',
    lamports: (128 + table.length) * data.rentLamportsPerByte, data: table.toString('base64') } } })
  // 同一池连续交易，覆盖已有 volume 账户、非整额和重复关户。
  for (const input of [1000001n, 2002n, 1000013n, 1000193n, 1000494n]) {
    const first = await fill(true, input, more, [lookup])
    if (input === 1000001n) sizes.push({ symbol, indices: common.filter(i => i !== 4), withTable: first.bytes })
    await fill(false, first.actual, more, [lookup])
  }
  if (venue !== 1) {
    const donated = 1234567n
    await ask({ set: { [get[10]]: { ...funded, lamports: Number(donated) } } })
    // 分别覆盖已建的 WSOL ATA 及仅转入原生 SOL 的地址。
    if (symbol === 'CATE' || symbol === 'TWO') {
      const w = new TransactionInstruction({ ...create,
        keys: [create.keys[0], key(pk(get[10]), false, true), key(vault), key(pk(get[6])), key(pk(sys)), key(pk(get[7]))] })
      pre = state(await send(w, { get }), get)
    }
    const first = await fill(true, 1000000n, edges, [], donated)
    await fill(false, first.actual, edges, [], donated)
  }
  const other = data.cases.find(x => x.venue === venue && x.pool !== pool)
  await assert.rejects(accounts(other.mint, { ...opts, venue, pool }), { code: 'INVALID_ACCOUNT' })
  const pair = metas.slice()
  pair[1] = key(pk(other.mint))
  await attack('other-mint', ix(1, 1000000n, pair, pair.map(x => x.pubkey)))
  await attack('zero-in', ix(1, 0n))
  await attack('sell-empty', ix(0, 1n))
  await attack('unknown-venue', { ...ix(1, 1n), data: Buffer.from([4, ...ix(1, 1n).data.subarray(1)]) })
  const zero = venue === 1 ? pool : get[venue === 2 ? 13 : 14]
  const wrong = { ...data.accounts[pool], owner: sys }
  const fakeRpc = async (_, [keys]) => ({ value: keys.map(k => k === pool ? wrong : data.accounts[k]) })
  await assert.rejects(accounts(mint, { ...opts, venue, pool, rpc: fakeRpc }), { code: 'INVALID_ACCOUNT' })
  const mod = async (label, k, fn, code) => {
    await attack(label, ix(1, 1000000n), { set: { [k]: asAccount(k, fn) } }, code)
    await ask({ set: { [k]: data.accounts[k] } })
  }
  if (venue === 1) {
    await mod('complete', pool, b => { b[48] = 1 }, 'Custom(14001)')
    await mod('zero-quote', pool, b => b.writeBigUInt64LE(0n, 16), 'Custom(14003)')
  } else if (venue === 2) {
    const q = pre[14].data.readBigUInt64LE(64)
    const write = x => d => {
      d.writeBigUInt64LE(BigInt.asUintN(64,x),245)
      d.writeBigInt64LE(x>>64n,253)
    }
    await mod('zero-quote', pool, write(-q), 'Custom(14003)')
    await mod('negative-quote', pool, write(-q-1n), 'Custom(14003)')
    await mod('cashback', pool, b => { b[244] = 1 }, 'Custom(14002)')
    await assert.rejects(accounts(mint, { ...opts, venue: 1 }), { code: 'COMPLETE' })
    const curve = PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'),pk(mint).toBuffer()],pk('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'))[0]
    const inner = await accounts(data.cases[0].mint, { ...opts, venue: 1 })
    const keys = inner.accounts.map(x => ({ ...x, pubkey: pk(x.pubkey) }))
    keys[0].pubkey = curve
    keys[1].pubkey = pk(mint)
    keys[5].pubkey = pk(get[5])
    const real = ix(2, 0n, keys, keys.map(x => x.pubkey))
    real.data[0] = 1
    await attack('graduated-snapshot', real, {}, 'Custom(14001)')
  } else {
    await mod('zero-quote', get[15], b => b.writeBigUInt64LE(0n,64), 'Custom(14003)')
  }
  await mod('zero-base', zero, b => b.writeBigUInt64LE(0n, venue === 1 ? 8 : 64), 'Custom(14003)')
  const min = 128 * data.rentLamportsPerByte
  pre = state(await send(create, { reset: true, set: { [vault]: { ...funded, lamports: min + 1000000 } }, get }), get)
  await fill(true, 1000000n, edges)
  assert.equal(pre[2].lamports, BigInt(min))
}
try {
  await ask({ set: { [owner]: funded, [vault]: funded } })
  await ask({ save: true })
  for (const c of data.cases) await test(c)
  assert.equal(rows.length, 12)
  assert.equal(more.length, 60)
  assert.equal(edges.length, 14)
  assert.equal(errors.filter(x => x.label.includes('replace-')).length, 256)
  assert.equal(errors.length, 300)
  const result = { slot: data.slot, probeBytes, rows, sizes, more, edges, errors }
  writeFileSync('results.json', JSON.stringify(result, (_, v) => typeof v === 'bigint' ? String(v) : v, 2) + '\n')
  console.log('OK', rows.length, 'fills,', more.length, 'with ALT,', edges.length, 'edge fills,', errors.length, 'rejections')
} finally { vm.stdin.end() }
