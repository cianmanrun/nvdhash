import {getAddressEncoder, getAddressDecoder, isAddress} from '@solana/kit'
import {MEMO} from './common.mjs'

const utf8 = new TextEncoder()
export function normalize(input) {
  if (input?.card && Object.keys(input).every(k=>['card','signature','accepted'].includes(k)) && Object.keys(input.card).length===6)
    return {...input.card,signature:input.signature}
  return input
}

export async function checkCard(input,machines=[]) {
  const card=normalize(input)
  const {v,commitment,params,owner,machine,at,signature}=card??{}
  const registered=Array.isArray(machines) && machines.some(m=>(m.publicKey??m)===machine)
  const valid=v===1 && Object.keys(card).length===7 && typeof commitment==='string' && /^[0-9a-f]{64}$/.test(commitment) &&
    typeof params==='string' && /^[1-9]\d{0,13}$/.test(params) && BigInt(params)<=18446744073709n &&
    typeof owner==='string' && isAddress(owner) && typeof machine==='string' && isAddress(machine) &&
    Number.isSafeInteger(at) && at>=0 && typeof signature==='string' && /^[A-Za-z0-9+/]{86}==$/.test(signature)
  let signed=false
  if (valid) {
    try {
      const key=await crypto.subtle.importKey('raw',getAddressEncoder().encode(machine),'Ed25519',false,['verify'])
      const digest=await crypto.subtle.digest('SHA-256',utf8.encode(JSON.stringify({v,commitment,params,owner,machine,at})))
      const raw=atob(signature)
      signed=btoa(raw)===signature && await crypto.subtle.verify('Ed25519',key,Uint8Array.from(raw,c=>c.charCodeAt(0)),digest)
    } catch { signed=false }
  }
  return {card:valid,signature:signed,machine:registered}
}

export function memo(card,mint) {
  const {commitment,params,machine,signature,at,owner}=card
  // Memo 程序要求所有传入账户签名。版本交易只有 owner 签名，mint 直接写进消息。
  const text=['selora','1',commitment,params,machine,signature,at,...(mint?[mint]:[])].join(':')
  return {programAddress:MEMO,accounts:[{address:owner,role:2}],data:utf8.encode(text)}
}

// 仅在完整的 v1 文本放不下时使用。签名和待验的 v1 字段逐字节保留。
export function compactMemo(card,gb) {
  if(card.at>0xffffffff) throw RangeError('The certificate timestamp exceeds the compact format limit.')
  const bytes=new Uint8Array(138), view=new DataView(bytes.buffer)
  bytes.set(card.commitment.match(/../g).map(s=>parseInt(s,16)))
  bytes.set(getAddressEncoder().encode(card.machine),32)
  bytes.set(Uint8Array.from(atob(card.signature),c=>c.charCodeAt(0)),64)
  view.setBigUint64(128,BigInt(card.params),true)
  view.setUint32(134,card.at,true)
  const text='s2:'+btoa(String.fromCharCode(...bytes))+(gb?':'+gb:'')
  return {...memo(card),data:utf8.encode(text)}
}
export function parseMemo(i) {
  if (i?.program!==MEMO || i.keys.length!==1) return
  const parts=new TextDecoder().decode(i.data).split(':')
  if(parts[0]==='s2') {
    if(!/^[a-zA-Z0-9+/]{184}$/.test(parts[1]) || !(parts.length===2 ||
        parts.length===3 && /^[1-9]\d{0,15}$/.test(parts[2]))) return
    const bytes=Uint8Array.from(atob(parts[1]),c=>c.charCodeAt(0)), view=new DataView(bytes.buffer)
    const commitment=Array.from(bytes.subarray(0,32),x=>x.toString(16).padStart(2,'0')).join('')
    const machine=getAddressDecoder().decode(bytes.slice(32,64))
    const signature=btoa(String.fromCharCode(...bytes.subarray(64,128)))
    const params=String(view.getBigUint64(128,true)&0xffffffffffffn), at=view.getUint32(134,true)
    return {prepay:parts[2] && 'selora:prepay:'+parts[2],card:{v:1,commitment,params,owner:i.keys[0],machine,at,signature}}
  }
  const [tag,v,commitment,params,machine,signature,at,mint]=parts
  if (tag!=='selora' || v!=='1' || !/^(0|[1-9]\d*)$/.test(at) ||
      !(parts.length===7 || (parts.length===8 && isAddress(mint)))) return
  return {mint,card:{v:1,commitment,params,owner:i.keys[0],machine,at:Number(at),signature}}
}
