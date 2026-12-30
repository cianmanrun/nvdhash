import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { PublicKey } from '@solana/web3.js'
import { accounts } from './accounts.mjs'

const dir = new URL('./fixtures/', import.meta.url), file = name => new URL(name, dir)
const data = a => Buffer.from(a.data[0], 'base64')
const ids = ['6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA', 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C', 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ']
const loader = 'BPFLoaderUpgradeab1e11111111111111111111111'
const rent = 'SysvarRent111111111111111111111111111111111'
const digest = b => createHash('sha256').update(b).digest('hex')
let next = 0
async function rpc(method, params) {
  for (let i = 0; ; i++) {
    await wait(Math.max(0, next - Date.now()))
    next = Date.now() + 550
    const r = await fetch('https://api.mainnet-beta.solana.com', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(45000)
    })
    if (r.status === 429 && i < 3) {
      await r.body.cancel()
      await wait(11000)
      continue
    }
    if (!r.ok) throw Error(method + ' HTTP ' + r.status)
    // rentEpoch 可为 u64::MAX，保留原始数字，避免浮点舍入后超出 Rust u64。
    const { result, error } = JSON.parse(await r.text(), (_, v, ctx) =>
      typeof v === 'number' && !Number.isSafeInteger(v) ? JSON.rawJSON(ctx.source) : v)
    if (error) throw Error(error.message)
    return result
  }
}
const get = (keys, dataSlice) => rpc('getMultipleAccounts', [keys, { encoding: 'base64', commitment: 'finalized', dataSlice }])

async function programs(state) {
  const meta = file('programs.json'), records = {}
  const old = existsSync(meta) ? JSON.parse(readFileSync(meta)) : {}
  const { value } = await get(ids)
  const keys = value.map(a => {
    if (!a.executable || a.owner !== loader || data(a).readUInt32LE() !== 2) throw Error('Unexpected program account')
    return new PublicKey(data(a).subarray(4, 36)).toBase58()
  })
  const headers = await get(keys, { offset: 0, length: 45 })
  for (const [i, id] of ids.entries()) {
    const so = file(id + '.so'), header = data(headers.value[i])
    const deployed = Number(header.readBigUInt64LE(4))
    if (deployed > state.slot) throw Error('Program changed after the snapshot')
    if (old[id]?.deployed === deployed && existsSync(so) && digest(readFileSync(so)) === old[id].sha256) {
      records[id] = old[id]
      continue
    }
    const { context, value: [a] } = await get([keys[i]])
    const bytes = data(a), elf = bytes.subarray(45)
    if (a.owner !== loader || bytes.readUInt32LE() !== 3 || !header.equals(bytes.subarray(0, 45)) || elf.readUInt32BE() !== 0x7f454c46) throw Error(id)
    records[id] = { address: keys[i], slot: context.slot, deployed, sha256: digest(elf) }
    writeFileSync(so, elf)
  }
  writeFileSync(meta, JSON.stringify(records, null, 2))
}

// 内盘从主网区块 487497590 选出。其余四个 mint 来自 server/seeds.json。
const cases = [
  { venue: 1, symbol: 'SIMBO', mint: 'egkBoYywy7wiWt3H6rooC6EwnDbaGeLmgMQEKY4pump', pool: '86Ly2y8PEJQ5ArUGArYEWNq2TbJnTPCKv6fkoNHrCx5v' },
  { venue: 1, symbol: 'WATER', mint: 'GJt2vhdpZu3Y4RyqrxCw7TYJN68zUmBP2ZeEjpqwpump', pool: '2j7LZN1C591YheCrjocr2VpWPZPVXysDArrjMWujE1Rz' },
  { venue: 2, symbol: 'CATE', mint: 'Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump', pool: 'HMzvsEEmtzHhvZNw9uwbaG85HCTmFnkbhzUx16cy7ca3' },
  { venue: 2, symbol: '2027', mint: '8LfGm2V7n27JRxdNuJsWoWJxHCwtDGZUxU3SU1wpump', pool: 'Rd3cUubAvp1V43QhGGsqunFbpSDnBU8a7iykyVM5CDN' },
  { venue: 3, symbol: 'TWO', mint: '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump', pool: '2S77EECLuR2q1p6hQxC2dcMyza9cQyHkppEUii2CD9md' },
  { venue: 3, symbol: 'USELESS', mint: 'Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk', pool: 'Q2sPHPdUWFMg7M7wwrQKLrn619cAucfRsmhVJffodSp' }
]

async function snapshot() {
  const keys = new Set(), cached = {}
  // 预取仅用于推导地址。实际测试数据在同一批 finalized 中取得。
  const query = async (_, [list]) => {
    const missing = list.filter(k => !(k in cached))
    if (missing.length) {
      const r = await get(missing)
      missing.forEach((k, i) => { cached[k] = r.value[i] })
    }
    return { value: list.map(k => cached[k]) }
  }
  for (const c of cases) {
    const a = await accounts(c.mint, { ...c, rpc: query })
    for (const { pubkey } of a.accounts) if (pubkey) keys.add(pubkey)
    if (c.venue === 2) {
      const mint = new PublicKey(c.mint).toBuffer()
      keys.add(PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), mint], new PublicKey(ids[0]))[0].toBase58())
    }
  }
  for (const k of Object.keys(cached)) keys.add(k)
  const { context: { slot }, value } = await get([...keys, rent])
  const account = value.pop(), rate = Number(data(account).readBigUInt64LE())
  const time = await rpc('getBlockTime', [slot])
  if (!time) throw Error('No block time')
  return { slot, time, cases, rentLamportsPerByte: rate, rentSource: { key: rent, slot, account },
    accounts: Object.fromEntries([...keys].map((k, i) => [k, value[i]])) }
}

async function verify(state) {
  const d = data(state.rentSource.account)
  if (state.rentSource.key !== rent || Number(d.readBigUInt64LE()) !== state.rentLamportsPerByte || d.readDoubleLE(8) !== 1)
    throw Error('Unexpected rent parameters')
  const rpc = async (_, [list]) => ({ value: list.map(k => state.accounts[k]) })
  const signs = new Set()
  for (const c of state.cases) {
    const a = await accounts(c.mint, { ...c, rpc })
    if (a.accounts.some(x => x.pubkey && !(x.pubkey in state.accounts))) throw Error('Account list changed')
    if (c.venue === 2) signs.add(Math.sign(Number(a.reserves.virtualQuote)))
    console.log(c.symbol, a.reserves)
  }
  if (!signs.has(1) || !signs.has(-1)) throw Error('Both signs of virtual quote reserves are required')
  console.log(state.slot, new Date(state.time * 1000).toISOString(), Object.keys(state.accounts).length)
}

// 默认只离线复核，显式 --refresh 或无快照时才重取主网。
const out = file('state.json'), refresh = !existsSync(out) || process.argv.includes('--refresh')
const state = refresh ? await snapshot() : JSON.parse(readFileSync(out))
await verify(state)
if (refresh) {
  mkdirSync(dir, { recursive: true })
  await programs(state)
  writeFileSync(out, JSON.stringify(state, null, 2))
}
const records = JSON.parse(readFileSync(file('programs.json')))
for (const id of ids) {
  const p = records[id], program = data(state.accounts[id])
  if (p.deployed > state.slot || new PublicKey(program.subarray(4, 36)).toBase58() !== p.address ||
    digest(readFileSync(file(id + '.so'))) !== p.sha256) throw Error('Invalid program snapshot ' + id)
}
