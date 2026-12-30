import {address,assetId,bytes,fail,hex,integer,join,le,uint} from './codec.mjs'
import {unpack} from './hash.mjs'
import {keccak_256 as hash} from './noble/sha3.js'

const id=x=>le(assetId(x),4),u64=x=>le(x,8)
const i64=x=>u64(uint(integer(x)+(1n<<63n),64)^(1n<<63n))
const digest=x=>{unpack(x);return bytes(x,32)}
export const zeroKey='0x'+'00'.repeat(32)
export function kind(o){
  const type=o.assetIn!=null?'trade':o.recipient!=null?'exit':'meter'
  if(o.kind!=null&&o.kind!==type&&o.kind!==['','trade','exit','meter'].indexOf(type))fail('ORDER')
  return type
}
export function orderBytes(o){
  const tail=join(address(o.executor??zeroKey),u64(o.relayFee??0))
  switch(kind(o)){
    case 'trade': return join(le(1,1),id(o.assetIn),u64(o.amountIn),id(o.assetOut),u64(o.minOut),i64(o.deadline),
      le(o.venue,1),address(o.pool),le(o.triggerKind??0,1),le(o.triggerPrice??0,16),tail,digest(o.partialOut))
    case 'exit': return join(le(2,1),id(o.asset),u64(o.amount),address(o.recipient),i64(o.deadline),tail)
    case 'meter': return join(le(3,1),u64(o.amount),bytes(o.root,32),le(o.units,2),u64(o.unitLamports),
      address(o.payee),i64(o.expiresAt),tail,digest(o.partialRefund))
  }
}
export function externalHash(programId,o,memos){
  const data=typeof o==='string'||o instanceof Uint8Array?bytes(o):orderBytes(o)
  if(![1,2,3].includes(data[0])||data.length!==[0,155,93,163][data[0]])fail('ORDER')
  const exit=data[0]===2
  if(!Array.isArray(memos)||memos.length!==(exit?2:3)&&!(exit&&memos.length===3&&bytes(memos[2]).length===0))fail('MEMOS')
  const hashes=Array.from({length:3},(_,i)=>hash(bytes(memos[i]??'')))
  return hex(hash(join(new TextEncoder().encode('selora:1'),address(programId),data,...hashes)))
}
export function amounts(o,gross,feeBps=0){
  const type=kind(o),relay=uint(o.relayFee??0,64),bps=uint(feeBps,32)
  if(bps>=10000n)fail('FEE')
  if(type!=='trade'){
    const a=uint(o.amount,64)
    if(a<=relay)fail('AMOUNT')
    if(type==='meter'){
      const units=uint(o.units,16)
      if(units<1n||units>4096n||a-relay!==units*uint(o.unitLamports,64))fail('METER')
    }
    return {swapIn:0n,gross:a,fee:0n,net:a-relay}
  }
  const buy=assetId(o.assetIn)===1n,amount=uint(o.amountIn,64)
  if(buy===(assetId(o.assetOut)===1n))fail('ROUTE')
  gross=uint(gross,64)
  const fee=(buy?amount:gross)*bps/10000n
  const swapIn=buy?amount-fee-relay:amount,net=buy?gross:gross-fee-relay
  if(swapIn<=0n||net<=0n)fail('AMOUNT')
  return {swapIn,gross,fee,net}
}
export function chain(units,x){
  units=Number(uint(units,16))
  if(!units||units>4096)fail('UNITS')
  const v=[bytes(x,32).slice()]
  for(let i=0;i<units;i++)v.push(hash(v[i]))
  return {root:hex(v[units]),reveal(k){
    k=Number(uint(k,16))
    if(k>units)fail('UNITS')
    return hex(v[units-k])
  }}
}
export const meter=units=>chain(units,crypto.getRandomValues(new Uint8Array(32)))
