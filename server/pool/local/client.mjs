// 只供本地链测试。复用任务 12 的密文、树和订单，测试证明没有密码学效力。
import { keys, seal } from '../../../sol/client/memo.mjs'
import { leaf, merkle, nf, unpack, limbs, pack } from '../../../sol/client/hash.mjs'
import { externalHash } from '../../../sol/client/order.mjs'
import { bytes, hex, join, le } from '../../../sol/client/codec.mjs'
import { keccak_256 as hash } from '../../../sol/client/noble/sha3.js'
export { merkle } from '../../../sol/client/hash.mjs'
export { prepareDeposit, generateSeed, keys, recover } from '../../../sol/client/memo.mjs'
export { orderBytes, externalHash, amounts, meter } from '../../../sol/client/order.mjs'
const tag=new TextEncoder().encode('Selora/local/test')
const proofOf=p=>hex(hash(join(tag,bytes(p))))
export const verify=(proof,p)=>proofOf(p)===hex(bytes(proof))
export async function prove({seed,programId,feeBps,inputs,leaves,order},stage=()=>{}) {
  stage('witness')
  const k=await keys(seed), {tree,asset,unlockDay}=inputs[0], amount=BigInt(order.amountIn??order.amount)
  const total=inputs.reduce((a,n)=>a+n.amount,0n)
  if(!amount || amount>total || inputs.length>2 || new Set(inputs.map(n=>n.index)).size!==inputs.length) throw Error()
  for(const n of inputs) if(n.tree!==tree || n.asset!==asset || n.unlockDay!==unlockDay || n.leaf!==leaves[n.index] ||
    n.nf!==nf(k.sk,n.leaf,n.index,tree)) throw Error()
  const [a,b,c]=await Promise.all([seal(k,total-amount),seal(k,0n),seal(k,null)])
  const memos=[a.memo,b.memo], o={...order}
  if(!o.recipient) { memos.push(c.memo); o[o.payee?'partialRefund':'partialOut']=c.part }
  const ext=bytes(externalHash(programId,o,memos)), v=new DataView(ext.buffer,ext.byteOffset,32)
  const fields=[asset,0,0,unlockDay,...limbs(amount,32,3),feeBps,...Array.from({length:8},(_,i)=>v.getUint32(4*i,true)),
    ...unpack(merkle(leaves).root),...unpack(inputs[0].nf),...unpack(inputs[1]?.nf??nf(k.sk,leaf(b.part,asset,0,unlockDay),0,tree)),
    ...unpack(leaf(a.part,asset,total-amount,unlockDay)),...unpack(leaf(b.part,asset,0,unlockDay)),...unpack(c.part),tree]
  stage('prove')
  const publicInputs=pack(fields.map(BigInt))
  stage('verify')
  stage('done')
  return {order:o,proof:proofOf(publicInputs),publicInputs,memos}
}
export function split(proof,p) {
  if(!verify(proof,p)) throw Error()
  const piece=(n,i,v)=>{const a=new Uint8Array(n);a.set(v);a[n-1]=i;return a}
  return {begin:[piece(2825,100,bytes(p)),piece(3377,101,bytes(proof))],
    queries:Array.from({length:35},(_,i)=>piece(3673,i,hash(join(bytes(proof),le(i,1)))))}
}
