import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { base58, message, transaction } from '../../app/pool/wire.mjs'
import { check, fault } from './protocol.mjs'

export function signer(seed) {
  check(seed instanceof Uint8Array && [32,64].includes(seed.length),'RELAY_OFF')
  const key=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed.subarray(0,32)]),format:'der',type:'pkcs8'})
  const pub=createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32)
  check(seed.length===32 || pub.equals(seed.subarray(32)),'RELAY_OFF')
  return {address:base58(pub),sign:m=>sign(null,m,key)}
}

export function jsonRpc(url) {
  let id=0
  return async (method,params=[])=>{
    const r=await fetch(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(10000)})
    check(r.ok,'RPC_UNAVAILABLE',503)
    const x=await r.json()
    check(!x.error && Object.hasOwn(x,'result'),'RPC_UNAVAILABLE',503)
    return x.result
  }
}

export function sender(chain,wallet,opts={}) {
  const rpc=chain.rpc, payer=wallet.address, conf={commitment:'confirmed'}
  const cap=BigInt(opts.cap??100000), units=opts.units??1400000, base=BigInt(opts.base??5000)
  const latest=async()=> (await rpc('getLatestBlockhash',[conf])).value
  async function quote(shape=chain.shape) {
    const [samples,balance,rent]=await Promise.all([rpc('getRecentPrioritizationFees',[]),
      rpc('getBalance',[payer,conf]),chain.rent()])
    const prices=samples.toSorted((a,b)=>b.slot-a.slot).slice(0,40).map(x=>BigInt(x.prioritizationFee)).sort((a,b)=>Number(a-b))
    const micro=prices[Math.floor(prices.length*.75)]??0n
    check(micro>=0n && cap>=0n && base>0n,'RPC_UNAVAILABLE')
    const priority=((micro>cap?cap:micro)*BigInt(units)+999999n)/1000000n
    const count=shape.begin+shape.queries+1
    check(Number.isSafeInteger(count) && count>2 && count<=128,'RELAY_OFF')
    const fees={}
    for(const k of ['trade','held','exit','meter']){
      const n=count+(k==='held'?2:0)+(shape.extra?.[k]??0)
      fees[k]=String(BigInt(n)*(base+priority)+BigInt(rent[k]??rent.trade))
    }
    const peak=Object.values(fees).reduce((max,s)=>BigInt(s)>max?BigInt(s):max,0n)
    const min=BigInt(opts.low??0), need=BigInt(rent.session)+peak+BigInt(rent.advance??0)
    const low=BigInt(balance.value)<(need>min?need:min)
    return {ready:!low,low,address:payer,fees,priority:String(priority),count,sessionRent:String(rent.session)}
  }
  async function prepare(args,priority,block=undefined) {
    block??=await latest()
    check(Number.isSafeInteger(block.lastValidBlockHeight),'RPC_UNAVAILABLE')
    const instructions=await chain.instructions({...args,payer,programId:chain.programId})
    const msg=message({payer,blockhash:block.blockhash,instructions,units,priority:BigInt(priority),heapSize:opts.heapSize})
    const sig=await wallet.sign(msg)
    return {signature:base58(sig),raw:Buffer.from(transaction(msg,sig)).toString('base64'),until:block.lastValidBlockHeight}
  }
  async function simulate(t) {
    const v=(await rpc('simulateTransaction',[t.raw,{...conf,encoding:'base64',sigVerify:true}])).value
    if(v.err) throw fault(chain.error?.(v.err)??'REVERT')
  }
  async function send(t) {
    const s=await rpc('sendTransaction',[t.raw,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:0}])
    check(s===t.signature,'RPC_UNAVAILABLE')
  }
  async function lookup(t) {
    const read=async()=>{
      const res=await rpc('getSignatureStatuses',[[t.signature],{searchTransactionHistory:true}])
      check(res?.value?.length===1,'RPC_UNAVAILABLE')
      const s=res.value[0]
      if(!s) return null
      if(!['confirmed','finalized'].includes(s.confirmationStatus)) return {pending:true}
      return {error:s.err?(chain.error?.(s.err)??'REVERT'):null,slot:s.slot,final:s.confirmationStatus==='finalized'}
    }
    const s=await read()
    if(s) return s
    const height=await rpc('getBlockHeight',[{commitment:'finalized'}])
    check(Number.isSafeInteger(height) && height>=0,'RPC_UNAVAILABLE')
    if(height<=t.until) return {replay:true}
    // 在旧签名彻底过期之后再读一次，避免 RPC 跨节点读到不同高度。
    return await read()??{expired:true}
  }
  return {quote,prepare,simulate,send,lookup,latest,payer}
}
