import { PublicKey } from '@solana/web3.js'

const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'
const RAY = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C', FEE = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ'
const SOL = 'So11111111111111111111111111111111111111112', SYS = PublicKey.default.toBase58()
const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', programs = [null, PUMP, AMM, RAY]
const writable = [null, [13,14,15,16,17,18,19,20,23,24], [13,14,15,17], [14,15,16]]
const bytes = key => new PublicKey(key).toBuffer()
const derive = (program, ...seeds) => PublicKey.findProgramAddressSync(seeds, new PublicKey(program))[0].toBase58()
const pda = (program, seed, ...keys) => derive(program, Buffer.from(seed), ...keys.map(bytes))
const ata = (owner, mint = SOL, token = SPL) => owner && derive(ATA, bytes(owner), bytes(token), bytes(mint))
const key = (d, i) => new PublicKey(d.subarray(i, i + 32)).toBase58()
const u64 = (d, i) => d.readBigUInt64LE(i)

function fail(code, message) { throw Object.assign(Error(message), { code }) }
function check(ok) { if (!ok) fail('INVALID_ACCOUNT', 'The swap account does not match the selected market.') }
function address(x) {
  try { return new PublicKey(x).toBase58() }
  catch { fail('INVALID_ADDRESS', 'A valid Solana public key is required.') }
}
function data(a, owner, len, tag) {
  check(a && String(a.owner) === owner && !a.executable)
  check(a.data instanceof Uint8Array || (Array.isArray(a.data) && typeof a.data[0] === 'string' && a.data[1] === 'base64'))
  const d = Array.isArray(a.data) ? Buffer.from(a.data[0], 'base64') : Buffer.from(a.data)
  check(d.length >= len && (!tag || d.toString('hex', 0, 8) === tag))
  return d
}
function balance(a, token, mint, owner) {
  const d = data(a, token, 165)
  check(key(d, 0) === mint && key(d, 32) === owner && d[108] === 1)
  check(d.length === 165 || (token === T22 && d.length !== 355 && d[165] === 2))
  return u64(d, 64)
}

let queue = Promise.resolve()
async function mainnet(method, params) {
  const turn = queue
  queue = turn.then(() => new Promise(resolve => setTimeout(resolve, 510)))
  await turn
  const r = await fetch('https://api.mainnet-beta.solana.com', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })
  return (await r.json()).result
}
async function read(rpc, keys) {
  try {
    const r = await rpc('getMultipleAccounts', [keys, { encoding: 'base64', commitment: 'confirmed' }])
    if (Array.isArray(r?.value) && r.value.length === keys.length) return r.value
  } catch {}
  fail('RPC_ERROR', 'The Solana RPC request failed.')
}

async function discover(mint, curve, venue, rpc) {
  if (venue !== 3) {
    const creator = pda(PUMP, 'pool-authority', mint)
    const amm = derive(AMM, Buffer.from('pool'), Buffer.alloc(2), bytes(creator), bytes(mint), bytes(SOL))
    if (venue === 1) return [1, curve]
    if (venue === 2) return [2, amm]
    const [a, b] = await read(rpc, [curve, amm])
    if (a && !data(a, PUMP, 49, '17b7f83760d8ac60')[48]) return [1, curve]
    if (b) return [2, amm]
  }
  // 默认费率档直接从 RPC 发现。CPMM 配置索引用大端，币对按公钥字节排序。
  const [x, y] = [bytes(mint), bytes(SOL)].sort(Buffer.compare)
  const pools = Array.from({ length: 16 }, (_, i) => {
    const cfg = derive(RAY, Buffer.from('amm_config'), Buffer.from([0, i]))
    return derive(RAY, Buffer.from('pool'), bytes(cfg), x, y)
  })
  const found = await read(rpc, pools)
  const candidates = pools.filter((_, i) => String(found[i]?.owner) === RAY)
  if (candidates.length === 1) return [3, candidates[0]]
  // 多池按流动性排序，也覆盖非 PDA 池。索引只提供候选地址，再从链上核验。
  const params = new URLSearchParams({ mint1: mint, mint2: SOL, poolType: 'standard', poolSortField: 'liquidity', sortType: 'desc', pageSize: 100, page: 1 })
  let list
  try {
    const r = await fetch('https://api-v3.raydium.io/pools/info/mint?' + params, { signal: AbortSignal.timeout(8000) })
    list = (await r.json()).data.data
  } catch {}
  if (!Array.isArray(list)) fail('INDEX_ERROR', 'The Raydium pool index is unavailable.')
  const hit = list.find(p => p?.programId === RAY)
  if (!hit) fail('POOL_NOT_FOUND', 'No supported SOL pool was found for this mint.')
  return [3, address(hit.id)]
}

// base、quote 都是有效储备。virtualQuote 仅记录 PumpSwap 已计入 quote 的有符号调整量。
export async function accounts(input, opts = {}) {
  const mint = address(input), rpc = opts.rpc ?? mainnet, curve = pda(PUMP, 'bonding-curve', mint)
  const payer = opts.payer == null ? null : address(opts.payer)
  const derived = opts.programId == null ? null : pda(address(opts.programId), 'vault')
  const vault = opts.vault == null ? derived : address(opts.vault)
  check(mint !== SOL && mint !== SYS && (!derived || vault === derived) && (!payer || payer !== vault))
  let venue = opts.venue, pool = opts.pool == null ? null : address(opts.pool)
  if (venue != null && ![1,2,3].includes(venue)) fail('INVALID_VENUE', 'The selected venue is unsupported.')
  if (!pool) [venue, pool] = await discover(mint, curve, venue, rpc)
  if (!venue) venue = programs.indexOf(String((await read(rpc, [pool]))[0]?.owner))
  check(venue > 0 && (venue !== 1 || pool === curve))

  // 同一批读取池与金库，避免费用归集或成交期间跨 slot 混用余额。
  const program = programs[venue], ray = venue === 3
  const global = ray ? null : pda(program, venue === 1 ? 'global' : 'global_config')
  const baseVault = ray ? pda(RAY, 'pool_vault', pool, mint) : ata(pool, mint)
  const solVault = ray ? pda(RAY, 'pool_vault', pool, SOL) : ata(pool)
  const [a, m, b, q, g, b22] = await read(rpc, [pool, mint, baseVault, solVault, ...(ray ? [] : [global, ata(pool, mint, T22)])])
  const d = data(a, program, [0, 49, 243, 413][venue], [null, '17b7f83760d8ac60', 'f19a6d0411b16dbc', 'f7ede3f5d7c3de46'][venue])
  if (venue === 1 && d[48]) fail('COMPLETE', 'The bonding curve is complete.')
  const token = String(m?.owner)
  check([SPL, T22].includes(token))
  const md = data(m, token, 82)
  check(md[45] === 1 && (md.length === 82 || (token === T22 && md.length !== 355 && md[165] === 1)))
  const baseKey = ray ? baseVault : ata(pool, mint, token)
  const owner = ray ? pda(RAY, 'vault_and_lp_mint_auth_seed') : pool
  let base = balance(!ray && token === T22 ? b22 : b, token, mint, owner)
  let quote = venue === 1 ? 0n : balance(q, SPL, SOL, owner), virtualQuote = 0n
  const keys = [pool, mint, vault, ata(vault, mint, token), payer, token, SOL, SPL, SYS, ATA, ata(vault), program]
  if (ray) {
    const i = key(d, 168) === mint ? 0 : 1, j = 1 - i
    check(key(d, 168 + 32*i) === mint && key(d, 168 + 32*j) === SOL && !(d[329] & 4))
    check(key(d, 232 + 32*i) === token && key(d, 232 + 32*j) === SPL)
    check(key(d, 72 + 32*i) === baseKey && key(d, 72 + 32*j) === solVault)
    check(key(d, 296) === pda(RAY, 'observation', pool))
    const fees = n => u64(d, 341 + 8*n) + u64(d, 357 + 8*n) + u64(d, 397 + 8*n)
    base -= fees(i)
    quote -= fees(j)
    keys.push(owner, key(d, 8), baseKey, solVault, key(d, 296))
  } else {
    const inner = venue === 1
    const config = inner ? data(g, program, 997, 'a7e8e8b1c86c727f') : data(g, program, 899, '95089ccaa0fcb0d9')
    const buyback = key(config, inner ? 741 : 643)
    const volume = vault && pda(program, 'user_volume_accumulator', vault)
    const fee = pda(FEE, 'fee_config', program), event = pda(program, '__event_authority')
    check(buyback !== SYS)
    if (inner) {
      // 原生 SOL 的 quote_mint 是全零，旧内盘不含此字段。
      check(d.length >= 81 && !d.subarray(83, 115).some(Boolean))
      const recipient = key(config, d[81] ? 483 : 41), creator = pda(PUMP, 'creator-vault', key(d, 49))
      check(config[8] === 1 && recipient !== SYS)
      base = u64(d, 8)
      quote = u64(d, 16)
      keys.push(global, recipient, ata(recipient), buyback, ata(buyback), baseKey, solVault, creator, ata(creator),
        pda(FEE, 'sharing-config', mint), pda(PUMP, 'global_volume_accumulator'), volume, ata(volume), fee, FEE, event)
    } else {
      check(key(d, 43) === mint && key(d, 75) === SOL && key(d, 139) === baseKey && key(d, 171) === solVault)
      if (d.length >= 261) virtualQuote = (d.readBigInt64LE(253) << 64n) + u64(d, 245)
      quote += virtualQuote
      if (d[244]) fail('UNSUPPORTED_CASHBACK', 'Cashback pools are unsupported.')
      keys.push(global, baseKey, solVault, volume, fee, ata(buyback), event)
    }
  }
  if (base <= 0n || quote <= 0n || quote >= 1n << 64n) fail('INVALID_RESERVES', 'The pool has invalid effective reserves.')
  const accounts = keys.map((pubkey, i) => ({ pubkey, isSigner: i === 4, isWritable: [0,2,3,4,10].includes(i) || writable[venue].includes(i) }))
  return { venue, pool, accounts, price: quote * 10n ** 12n / base, reserves: { base, quote, virtualQuote } }
}
