import {readFileSync} from 'node:fs'
import {toHex} from 'viem'
import {OKB,externalHash} from '../client/index.mjs'
import {owner,partial,leaf,unpack,limbs,merkle} from '../client/hash.mjs'
import {pool,bps,depData,encode} from './common.mjs'

// 即使重新生成整份有效证明，也不能把成交归属换成别人的 partial。
export async function wrongOwner(foreign,order,memos){
  const rand=n=>Array.from(crypto.getRandomValues(new BigUint64Array(n)),x=>x>>1n)
  const sk=rand(4),rho=rand(3),part=partial(owner(sk),rho),amount=order.amountIn
  const coin=leaf(part,OKB,amount)
  const result=rand(3)
  const o={...order,partialOut:foreign??partial(owner(sk),result)}
  const ext=externalHash(196,pool,o,memos)
  const data=[...sk,...limbs(0n,40,4),...limbs(amount,32,3),BigInt(bps),...limbs(ext,32,8),0n,...result]
  for(const i of [0n,1n])data.push(i,0n,...limbs(i?0n:amount,32,3),...(i?rand(3):rho),
    ...merkle([coin]).path.flatMap(unpack),0n,0n,0n,...rand(3))
  const {instance:{exports:w}}=await WebAssembly.instantiate(readFileSync('client/prover.wasm'),{env:{stage(){}}})
  const p=w.input()
  crypto.getRandomValues(new Uint8Array(w.memory.buffer,p,32))
  new BigUint64Array(w.memory.buffer,p+32,data.length).set(data)
  const n=w.run()
  if(!n)throw Error('合法证明未通过 WASM 自验')
  const raw=new Uint8Array(w.memory.buffer,w.output(),n)
  return {deposit:depData({partial:part,memo:'0x'}),trade:encode({proof:toHex(raw.slice(328)),publicInputs:toHex(raw.slice(0,328)),order:o,memos})}
}
