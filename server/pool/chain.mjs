import { createProgram } from '../../app/pool/program.mjs'
import { check, fault, zero } from './protocol.mjs'

// 只有指定池子和 venue 后才取储备，不能把另一个同币池的价格套进证明。
export function solana({programId,rpc,assets=[],tradeAccounts,quote,signature}) {
  const market=tradeAccounts??(async(...args)=>(await import('../../sol/swap/accounts.mjs')).accounts(...args))
  const program=createProgram({programId,rpc,assets,tradeAccounts:market,signature})
  const commitment='confirmed'
  const current=async (o,payer=o.executor??zero)=>{
    const id=o.assetIn===1?o.assetOut:o.assetIn
    const asset=await program.asset(id)
    check(asset && o.pool && o.venue,'QUOTE')
    const r=await market(asset.mint,{programId,payer,venue:o.venue,pool:o.pool,rpc})
    check(r.pool===o.pool && r.venue===o.venue && r.price>0n,'QUOTE')
    return r
  }
  async function curve(o,payer) {
    const route=await current(o,payer)
    const keys=route.accounts.map(x=>x.pubkey)
    const r=await rpc('getMultipleAccounts',[keys,{commitment,encoding:'base64'}])
    const a=r.value.map((v,i)=>({key:keys[i],data:Buffer.from(v?.data?.[0]??'','base64')}))
    a.slot=r.context?.slot
    const calc=quote??(await import('../../sol/swap/formula.mjs')).quote
    return amount=>{
      try {return calc(o.venue,o.assetIn===1,amount,a)}
      catch {throw fault('QUOTE')}
    }
  }
  async function preview({o},payer) {
    const bps=BigInt((await program.snapshot()).feeBps),buy=o.assetIn===1
    const after=n=>n-n*bps/10000n-o.relayFee
    const out=(await curve(o,payer))(buy?after(o.amountIn):o.amountIn)
    check((buy?out:after(out))>=o.minOut,'MINIMUM')
  }
  async function preflight(j,payer) {
    await program.check(j)
    if(j.o.kind==='trade') {
      if(j.o.triggerKind) await current(j.o,payer)
      else await preview(j,payer)
    }
  }
  async function exitCurve(asset,payer) {
    const t=assets.find(x=>x.id===asset)
    check(t?.pool && t.venue,'QUOTE')
    return curve({...t,assetIn:asset,assetOut:1},payer)
  }
  async function exitValue(asset,amount,payer) {
    return (await exitCurve(asset,payer))(amount)
  }
  async function exitFee(asset,target,payer) {
    const calc=await exitCurve(asset,payer), max=(1n<<64n)-1n
    // 在同一份池快照上反求，覆盖换币费与价格影响，不把估值当作实际可兑金额。
    let lo=0n, hi=max
    while(lo+1n<hi) {
      const n=(lo+hi)>>1n
      try { if(calc(n)>=target) hi=n; else lo=n }
      catch { hi=n }
    }
    check(calc(hi)>=target,'QUOTE')
    return String(hi)
  }
  async function rent() {
    // 公开报价按两个未建桶计，Session、RootPin 和临时 WSOL 只影响垫资。
    const [session,bucket,meter,pin,token]=await Promise.all([6744,24,180,72,165].map(async n=>{
      const lamports=await rpc('getMinimumBalanceForRentExemption',[n,{commitment}])
      check(Number.isSafeInteger(lamports) && lamports>0,'RPC_UNAVAILABLE')
      return BigInt(lamports)
    }))
    return {session,advance:pin+token,trade:2n*bucket,meter:2n*bucket+meter}
  }
  function error(e) {
    if(e?.InstructionError?.[1]?.Custom===13001) return 'ALREADY_SPENT'
    return 'REVERT'
  }
  return {...program,check:preflight,price:async o=>(await current(o)).price,preview,exitValue,exitFee,rent,error,batch:4,withFinish:3}
}
