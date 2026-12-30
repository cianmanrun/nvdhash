import {hex,bytes} from './codec.mjs'
import {owner,partial,pack,leaf,compress,nf,dayNf,zero} from './hash.mjs'
import {chain,orderBytes,externalHash} from './order.mjs'

const seq=(n,start)=>hex(Uint8Array.from({length:n},(_,i)=>(i+start)&255))
export function vectors(){
  // 公开编码样本，不使用真实账户或助记词。
  const sk=[1n,2n,3n,4n],rho=[5n,6n,7n],assetId=42,unlockDay=21035,day=21000,treeId=9,index=12345
  const amount='1234567890123456789',pk=owner(sk),part=partial(pk,rho),coin=leaf(part,assetId,amount,unlockDay)
  const right=leaf(part,1,1000000),programId=seq(32,0),executor=seq(32,32),relayFee=5000,deadline=1900000000
  const meter=[[1,1,0],[17,6,32],[4096,2049,64]].map(([units,k,i])=>{
    const x0=seq(32,i),m=chain(units,x0)
    return {x0,units,k,preimage:m.reveal(k),root:m.root}
  })
  const orders={
    trade:{assetIn:1,amountIn:90000000,assetOut:42,minOut:3500000,deadline,venue:2,pool:seq(32,64),
      triggerKind:1,triggerPrice:'123456789012345678901234',executor,relayFee,partialOut:part},
    exit:{asset:42,amount,recipient:seq(32,96),deadline,executor,relayFee},
    meter:{amount:22000,root:meter[1].root,units:17,unitLamports:1000,payee:seq(32,128),expiresAt:deadline,executor,relayFee,partialRefund:part}
  }
  const ext={}
  for(const [k,o] of Object.entries(orders)){
    const memos=[seq(60,0),seq(60,64),seq(60,128)].slice(0,k==='exit'?2:3)
    const h=externalHash(programId,o,memos),v=new DataView(bytes(h).buffer)
    ext[k]={order:o,orderBytes:hex(orderBytes(o)),memos,hash:h,limbs:Array.from({length:8},(_,i)=>v.getUint32(i*4,true))}
  }
  return {sk:sk.map(Number),rho:rho.map(Number),assetId,unlockDay,amount,index,treeId,day,
    pk:pack(pk),partial:part,leaf:coin,left:coin,right,node:compress(coin,right),
    nf:nf(sk,coin,index,treeId),dayNf:dayNf(sk,coin,index,treeId,day),programId,ext,meter,emptyRoot:zero[20],zero}
}
