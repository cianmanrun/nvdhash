import { createRequire } from 'node:module'
import { Fault } from '../../server/common.mjs'
import { base58 } from '../../app/pool/wire.mjs'

// 复用发币库锁定的官方 SDK。没有行情请求时不加载。
const launch = createRequire(new URL('../launch/package.json', import.meta.url))
const clock = 'SysvarC1ock11111111111111111111111111111111', sysvar = 'Sysvar1111111111111111111111111111111111111'
const unavailable = () => new Fault('QUOTE', 'No quote is available for this market and input amount.', 422)
const max = (1n << 64n) - 1n
const usdc='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const dlmm='LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo'
const checks=['HTvjzsfX3yU6BUodCjZ5vZkUrAxMDTrBs3CJaq43ashR','5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6']
const pairTag=Buffer.from([33,11,49,98,181,101,177,13])
function units(amount, decimals) {
  if (typeof amount !== 'string' || amount.length > 32 || !/^\d+(?:\.\d+)?$/.test(amount)) throw unavailable()
  const [whole, part = ''] = amount.split('.')
  if (part.length > decimals) throw unavailable()
  const n = BigInt(whole + part.padEnd(decimals, '0'))
  if (!n || n > max) throw unavailable()
  return n
}
function ui(n, decimals) {
  const s = String(n).padStart(decimals + 1, '0')
  return (s.slice(0, -decimals) + '.' + s.slice(-decimals)).replace(/\.?0+$/, '')
}
function bytes(account, owner, size, tag) {
  if (account?.owner !== owner || account.data?.[1] !== 'base64') throw unavailable()
  const b = Buffer.from(account.data[0], 'base64')
  if (b.length !== size || (tag && !b.subarray(0, 8).equals(tag))) throw unavailable()
  return b
}

export function pools({ config, rpc }) {
  const { decimals, quote: sol, dbcProgram } = config
  let dbcDecoder, dammDecoder, configDecoder, dbc, amm
  const cache=new Map()
  const read = async keys => (await rpc('getMultipleAccounts', [keys, { encoding: 'base64', commitment: 'confirmed' }])).value
  function decode(row, account) {
    if (!row.graduated) {
      const d = dbc ??= launch('@meteora-ag/dynamic-bonding-curve-sdk')
      dbcDecoder ??= d.getVirtualPoolDecoder()
      const pool = dbcDecoder.decode(bytes(account, dbcProgram, dbcDecoder.fixedSize, d.VIRTUAL_POOL_DISCRIMINATOR))
      const p = pool.poolState
      if (p.baseMint !== row.mint || p.config !== row.config || p.isMigrated || !p.sqrtPrice) throw unavailable()
      // 收录时已逐项核验 DBC 模板，轮询时不必为每个池再读一次 config。
      const progress = Math.min(1, Number(p.quoteReserve) / Number(units(String(config.curve.graduationSol), 9)))
      return { sdk: d, pool, sqrt: p.sqrtPrice, base: p.baseReserve, quote: p.quoteReserve, progress, baseA: true }
    }
    const a = amm ??= launch('@meteora-ag/cp-amm-sdk')
    dammDecoder ??= a.getPoolDecoder()
    const p = dammDecoder.decode(bytes(account, a.CP_AMM_PROGRAM_ADDRESS, dammDecoder.fixedSize, a.POOL_DISCRIMINATOR))
    const baseA = p.tokenAMint === row.mint && p.tokenBMint === sol
    if (!baseA && !(p.tokenBMint === row.mint && p.tokenAMint === sol)) throw unavailable()
    if (!p.sqrtPrice || !p.liquidity || p.layoutVersion > a.LayoutVersion.V1) throw unavailable()
    let { tokenAAmount: x, tokenBAmount: y } = p
    if (p.layoutVersion === a.LayoutVersion.V0) {
      // V0 没有独立的储备字段，按当前价格和流动性区间计算可撤出的数量。
      if (p.collectFeeMode === a.CollectFeeMode.Compounding || p.sqrtMinPrice > p.sqrtPrice || p.sqrtPrice > p.sqrtMaxPrice) throw unavailable()
      ;[x, y] = a.getAmountsForModifyForConcentratedLiquidity(p.sqrtPrice, p.sqrtMinPrice, p.sqrtMaxPrice, p.liquidity, a.Rounding.Down)
    }
    return { sdk: a, pool: p, sqrt: p.sqrtPrice, base: baseA ? x : y, quote: baseA ? y : x, progress: 1, baseA }
  }
  async function reference(pool,now) {
    // 同槽读主池及两座高成交量池。单边区间池的 TVL 再高也不能拿边界价换算。
    const {value:[main,...pairs],context}=await rpc('getMultipleAccounts',[[pool,...checks],{encoding:'base64',commitment:'confirmed'}])
    let point
    try { point=decode({mint:usdc,graduated:true},main) } catch { return null }
    const {pool:p,base,quote,baseA,sqrt}=point
    const time=Math.floor(now()/1000)
    if (p.poolStatus!==0 || p.activationPoint>(p.activationType===0 ? context.slot : time) ||
        base<150_000_000n || quote<3_000_000_000n || sqrt<=p.sqrtMinPrice || sqrt>=p.sqrtMaxPrice) return null
    const ratio=(Number(sqrt)/2**64)**2
    const prices=[(baseA ? 1/ratio : ratio)*1000]
    for (const account of pairs) {
      // Meteora dlmm-sdk/idls/dlmm.json，LbPair 的变动时间、active_id、bin_step、状态及两个 mint。
      let b
      try { b=bytes(account,dlmm,904,pairTag) } catch { continue }
      const age=time-Number(b.readBigInt64LE(56)), step=b.readUInt16LE(80)
      if (age< -15 || age>=90 || !step || b[82]!==0 || base58(b.subarray(88,120))!==sol || base58(b.subarray(120,152))!==usdc) continue
      prices.push(1000*(1+step/10000)**b.readInt32LE(76))
    }
    prices.sort((a,b)=>a-b)
    if (prices.length<2 || !prices.every(v=>Number.isFinite(v) && v>0) || prices.at(-1)>prices[0]*1.01) return null
    return prices.length===3 ? prices[1] : (prices[0]+prices[1])/2
  }
  async function snapshots(rows) {
    const out = []
    for (let i = 0; i < rows.length; i += 100) {
      const page = rows.slice(i, i + 100), accounts = await read(page.map(r => r.pool))
      for (const [j, row] of page.entries()) {
        const prior=cache.get(row.pool), account=accounts[j]
        if (prior && prior.mint===row.mint && prior.config===row.config && prior.graduated===row.graduated &&
            account?.data?.[1]==='base64' && prior.owner===account.owner && prior.data===account.data[0]) {
          out.push({ ...prior.value }); continue
        }
        let state
        try { state = decode(row, account) } catch (e) { if (e instanceof Fault) continue; throw e }
        const { sqrt, base, quote, progress, baseA } = state
        const raw = (Number(sqrt) / 2 ** 64) ** 2, priceSol = (baseA ? raw : 1 / raw) * 10 ** (decimals - 9)
        const liquiditySol = Number(quote) / 1e9 + Number(base) / 10 ** decimals * priceSol
        const value={ mint: row.mint, pool: row.pool, priceSol, liquiditySol, progress }
        if (cache.size>=512) cache.delete(cache.keys().next().value)
        cache.set(row.pool,{mint:row.mint,config:row.config,graduated:row.graduated,owner:account.owner,data:account.data[0],value})
        out.push({...value})
      }
    }
    return out
  }
  async function quote(row, side, amount, details=false) {
    if (side !== 'buy' && side !== 'sell') throw unavailable()
    const buy = side === 'buy', input = units(amount, buy ? 9 : decimals)
    const [account, time, cfg] = await read(row.graduated ? [row.pool, clock] : [row.pool, clock, row.config])
    const now = bytes(time, sysvar, 40)
    const point = type => type === 0 ? now.readBigUInt64LE() : now.readBigInt64LE(32)
    const { sdk, pool, baseA, sqrt, base, quote: reserve } = decode(row, account)
    const aToB = baseA !== buy
    let result
    try {
      if (row.graduated) {
        if (!baseA || pool.tokenAFlag || pool.tokenBFlag || pool.collectFeeMode !== sdk.CollectFeeMode.OnlyB) throw unavailable()
        result = sdk.swapQuoteExactInput(pool, point(pool.activationType), input, 0, aToB, false, baseA ? decimals : 9, baseA ? 9 : decimals)
        if (result.amountLeft) throw unavailable()
      } else {
        configDecoder ??= sdk.getPoolConfigDecoder()
        const c = configDecoder.decode(bytes(cfg, dbcProgram, configDecoder.fixedSize, sdk.POOL_CONFIG_DISCRIMINATOR))
        const t = point(c.activationType)
        if (c.quoteMint !== sol || c.tokenDecimal !== decimals || c.transferFeeFlag || c.quoteTokenFlag || c.tokenType ||
            c.collectFeeMode || c.migrationOption !== 1 || c.poolFees.dynamicFee.initialized || c.poolFees.baseFee.baseFeeMode ||
            c.poolFees.baseFee.firstFactor || pool.poolState.migrationProgress || t < pool.poolState.activationPoint ||
            reserve >= c.migrationQuoteThreshold) throw unavailable()
        // 与 launch/trade.mjs 一致，毕业前最后一单只消耗曲线还能接收的 SOL。
        const math = launch('@meteora-ag/dynamic-bonding-curve-sdk/math'), direction = buy ? 1 : 0
        const calculate = buy ? math.getSwapResultFromPartialInput : math.getSwapResultFromExactInput
        result = calculate(pool, c, input, math.getFeeMode(c.collectFeeMode, direction, false), direction, t, false)
      }
    } catch { throw unavailable() }
    const { includedFeeInputAmount: used, outputAmount: output } = result
    if (used <= 0n || used > input || output <= 0n || output > (buy ? base : reserve)) throw unavailable()
    // 网站用相对无冲击现价的到账缺口，单位为比例，包含交易费。
    const ratio = sqrt * sqrt, scale = 1n << 128n
    const expected = used * (aToB ? ratio : scale), received = output * (aToB ? scale : ratio)
    const impact = Math.max(0, Number(expected - received) / Number(expected))
    const fee=result.protocolFee + (result.tradingFee ?? result.claimingFee + result.compoundingFee)
    return { amountIn: ui(used, buy ? 9 : decimals), amountOut: ui(output, buy ? decimals : 9), priceImpact: String(impact),
      ...(details && {feeSol:ui(fee,9),venue:row.graduated?'damm-v2':'dbc'}) }
  }
  return { snapshots, quote, reference }
}
