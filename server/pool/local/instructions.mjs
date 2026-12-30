import { base58 } from '../../../app/pool/wire.mjs'
import { bytes, join, le } from '../../../sol/client/codec.mjs'

// 本地测试把 id 作为 Session 地址，保持指令及账户的实际字节预算。
export function instructions({kind,id,programId,data,body,asset,amount,part,lock,memo,job,root,append}) {
  const result=[]
  function add(op,v,key) {
    const keys=key?[{pubkey:base58(bytes(key,32)),isWritable:true}]:[]
    result.push({programId,keys,data:join(le(op,1),v)})
  }
  if(kind==='deposit') {
    add(2,join(le(asset,4),le(amount,8),bytes(part),le(+lock,1),bytes(memo)))
    append=1
  } else if(kind==='begin' || kind==='query') add(kind==='begin'?3:4,data,id)
  else if(kind==='finish') {
    const b=bytes(body.order)
    add(b[0]+4,join(b,...body.memos.map(h=>bytes(h))),id)
    append??=2
  } else if(kind==='pin' || kind==='unpin') add(kind==='pin'?11:12,bytes(root??job.root))
  else if(kind==='close') add(14,new Uint8Array(),id)
  if(append) add(10,le(append,1))
  return result
}
