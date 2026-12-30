import {wordlist} from './english.mjs'
import {assetId,bytes,fail,hex,join,le,uint} from './codec.mjs'
import {P,leaf,nf,owner,pack,partial,unpack} from './hash.mjs'

const random=n=>crypto.getRandomValues(new Uint8Array(n))
const sha=async a=>new Uint8Array(await crypto.subtle.digest('SHA-256',a))
const binary=a=>Array.from(a,x=>x.toString(2).padStart(8,'0')).join('')
const utf=x=>new TextEncoder().encode(x)

export async function generateSeed(){
  const a=random(32)
  const bits=binary(a)+binary((await sha(a)).subarray(0,1))
  a.fill(0)
  return bits.match(/.{11}/g).map(x=>wordlist[parseInt(x,2)]).join(' ')
}

// 拒绝采样，避免取模偏差。
function sample(buf){
  const v=new DataView(buf.buffer,buf.byteOffset,buf.byteLength)
  const xs=Array.from({length:v.byteLength/8},(_,i)=>v.getBigUint64(8*i,true))
  buf.fill(0)
  if(xs.every(x=>x<P))return xs
}

export async function keys(seed){
  if(typeof seed!=='string'||seed.length>1024)fail('SEED')
  const ids=seed.normalize('NFKD').trim().split(/\s+/).map(x=>wordlist.indexOf(x))
  if(ids.length!==24||ids.includes(-1))fail('SEED')
  const bits=ids.map(i=>i.toString(2).padStart(11,'0')).join('')
  const a=Uint8Array.from(bits.match(/.{8}/g),x=>parseInt(x,2))
  let k
  try{
    const entropy=a.subarray(0,32)
    if((await sha(entropy))[0]!==a[32])fail('SEED')
    k=await crypto.subtle.importKey('raw',entropy,'HKDF',false,['deriveBits','deriveKey'])
  }finally{a.fill(0)}
  const params=info=>({name:'HKDF',hash:'SHA-256',salt:utf('SeloraPool/solana/v1'),info:utf(info)})
  const aes=await crypto.subtle.deriveKey(params('memo'),k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  for(let i=0;;i++){
    const sk=sample(new Uint8Array(await crypto.subtle.deriveBits(params('spend/'+i),k,256)))
    if(sk)return {sk,pk:owner(sk),aes}
  }
}

export function nonce(){
  for(;;){
    const rho=sample(random(24))
    if(rho)return rho
  }
}

export async function seal(k,amount){
  const rho=nonce(),part=partial(k.pk,rho),iv=random(12)
  // 成交和退款的金额到执行时才确定。零额找零与它们等长，恢复时均核对叶子。
  const data=join(bytes(pack(rho)),le(amount===null?0n:amount,8))
  try{
    const enc=await crypto.subtle.encrypt({name:'AES-GCM',iv},k.aes,data)
    return {rho,part,memo:hex(join(iv,new Uint8Array(enc)))}
  }finally{data.fill(0)}
}

export async function prepareDeposit(seed,asset,amount,lock=false){
  assetId(asset)
  if(!uint(amount,64))fail('AMOUNT')
  if(typeof lock!=='boolean')uint(lock,1)
  const {part,memo}=await seal(await keys(seed),amount)
  return {part,memo}
}

async function open(k,a){
  let rho,stored,data
  try{
    const enc=bytes(a.memo,60)
    data=await crypto.subtle.decrypt({name:'AES-GCM',iv:enc.subarray(0,12)},k.aes,enc.subarray(12))
    rho=unpack(new Uint8Array(data,0,24),3)
    stored=new DataView(data).getBigUint64(24,true)
  }catch{return}finally{if(data)new Uint8Array(data).fill(0)}
  const eventAmount=uint(a.amount,64),amount=stored||eventAmount
  if(!amount||eventAmount&&eventAmount!==amount)return
  const asset=Number(assetId(a.asset)),unlockDay=Number(uint(a.unlockDay,32))
  const coin=leaf(partial(k.pk,rho),asset,amount,unlockDay)
  if(coin!==hex(bytes(a.leaf,32)))return
  const tree=Number(uint(a.tree,32)),index=Number(uint(a.index,20))
  return {asset,unlockDay,tree,index,amount,rho,nf:nf(k.sk,coin,index,tree),leaf:coin}
}

function rowNote([,,,,tree,index,leaf,asset,unlockDay,amount,memo]){
  return {tree,index,leaf,asset,unlockDay,amount,memo}
}

export async function recover(seed,events){
  const k=await keys(seed),spent=new Set(),notes=new Map()
  if(!Array.isArray(events))fail('EVENTS')
  for(const e of events){
    if(!e||typeof e!=='object')fail('EVENTS')
    const row=Array.isArray(e),type=row?e[0]:e.type??e.eventName,a=e.args??e
    if(type==='Spent'||type===2){
      const pair=row?e.slice(4,6):a.nf??a.nfs??[a.nf0,a.nf1]
      if(!Array.isArray(pair)||pair.length!==2)fail('EVENTS')
      for(const x of pair)spent.add(pack(unpack(x)))
    }else if(type==='Note'||type===1){
      const n=await open(k,row?rowNote(e):a)
      if(n)notes.set(n.nf,n)
    }
  }
  for(const x of spent)notes.delete(x)
  return [...notes.values()]
}
