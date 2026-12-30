import { createRequire } from 'node:module'
import { base58, unbase58 } from '../../app/pool/wire.mjs'
import { isMint } from '../../server/common.mjs'

const launch = createRequire(new URL('../launch/package.json',import.meta.url))
const spl='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', token22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const pump='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', swap='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'
const curveTag=Buffer.from([23,183,248,55,96,216,172,96])
const bytes = a => a?.data?.[1]==='base64' && typeof a.data[0]==='string' ? Buffer.from(a.data[0],'base64') : null
const positive = x => (typeof x==='number' || typeof x==='string') && Number.isFinite(+x) && +x>0 ? +x : null

// 地址可在发行前收到 SOL。只认已初始化的 SPL / Token-2022 mint，排除系统账户和持币账户。
function mintDecimals(a) {
  const b=bytes(a)
  if (!b || b[45]!==1 || ![spl,token22].includes(a.owner)) return
  if (b.length===82 || (a.owner===token22 && b[165]===1)) return b[44]
}
async function addresses(mint,sol) {
  const {getProgramDerivedAddress}=launch('@solana/kit')
  const key=unbase58(mint)
  const [curve]=await getProgramDerivedAddress({programAddress:pump,seeds:['bonding-curve',key]})
  const [authority]=await getProgramDerivedAddress({programAddress:pump,seeds:['pool-authority',key]})
  const [pool]=await getProgramDerivedAddress({programAddress:swap,seeds:['pool',new Uint8Array(2),unbase58(authority),key,unbase58(sol)]})
  return {curve,pool}
}
function readCurve(a,decimals,sol) {
  const b=bytes(a)
  if (a?.owner!==pump || !b || b.length<49 || !b.subarray(0,8).equals(curveTag)) return null
  if (b[48]===1) return {complete:true}
  // 新版曲线还支持非 SOL 计价。原生 SOL 的 quote_mint 全为零。
  const quote=b.subarray(83,115)
  if (b[48]!==0 || (quote.some(Boolean) && base58(quote)!==sol)) return null
  const token=Number(b.readBigUInt64LE(8)), lamports=Number(b.readBigUInt64LE(16))
  if (!token || !lamports) return null
  const priceSol=lamports/token * 10**(decimals-9)
  return {priceSol,marketCapSol:positive(lamports/token * Number(b.readBigUInt64LE(40))/1e9)}
}

export function officialToken({config,ca,rpc,usd,now,signal,say,fetch=globalThis.fetch}) {
  const {official:coin,quote:sol}=config
  if (!coin || config.hidden?.includes(coin.mint)) return
  const {mint,name,symbol}=coin
  if (!isMint(mint) || unbase58(mint).length!==32 || (ca && !isMint(ca))) throw Error('Invalid official token address')
  let current, decimals, ids, graduated=false, nextDex=0, dex=null
  const read=async(address,length)=>(await rpc('getAccountInfo',[address,{
    commitment:'confirmed',encoding:'base64',dataSlice:{offset:0,length}
  }])).value
  function publish(curve) {
    const pair=graduated ? dex?.pool : dex?.curve
    const priceSol=curve?.priceSol ?? positive(pair?.priceNative)
    const fx=usd()
    const priceUsd=priceSol && fx ? priceSol*fx : positive(pair?.priceUsd)
    const marketCapSol=curve?.marketCapSol ?? null
    const marketCapUsd=marketCapSol && fx ? marketCapSol*fx : positive(pair?.marketCap)
    const volume=pair?.volume?.h24
    const change24h=Number.isFinite(pair?.priceChange?.h24)?pair.priceChange.h24:null
    const official={kind:'official',mint,name,symbol,venue:graduated?'PumpSwap':coin.venue,
      ...change24h!=null?{change24h}:{},priceSol,priceUsd,marketCapSol,marketCapUsd,volume24hUsd:volume===0 || volume==='0' ? 0 : positive(volume)}
    if (JSON.stringify(current?.official)===JSON.stringify(official)) return
    current={ca:ca || mint,official}
    say('official',current)
  }
  async function pairs() {
    const r=await fetch('https://api.dexscreener.com/tokens/v1/solana/'+mint,{
      redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])
    })
    if (!r.ok) { await r.body?.cancel(); return null }
    const rows=(await r.json()).filter(p=>p?.chainId==='solana' && p.baseToken?.address===mint && p.quoteToken?.address===sol)
    // 其他人也能建同名、同币对的池，毕业只认 pump.fun 迁移用的零号池。
    return {curve:rows.find(p=>p.dexId==='pumpfun' && [ids.curve,mint].includes(p.pairAddress)),
      pool:rows.find(p=>p.dexId==='pumpswap' && p.pairAddress===ids.pool)}
  }
  async function tick() {
    if (!current) {
      decimals=mintDecimals(await read(mint,166))
      if (decimals==null) return
      publish()
    }
    ids ??= await addresses(mint,sol)
    let curve=null
    if (!graduated) {
      curve=readCurve(await read(ids.curve,115).catch(()=>null),decimals,sol)
      if (curve?.complete) { graduated=true; nextDex=0; publish() }
    }
    if (now()>=nextDex) {
      nextDex=now()+30000
      dex=await pairs().catch(()=>null)
      if (dex?.pool && !curve) graduated=true
    }
    publish(curve)
  }
  return {tick,snapshot:()=>current}
}
