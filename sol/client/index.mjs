import {keys,nonce,seal} from './memo.mjs'
import {assetId,bytes,fail,hex,uint} from './codec.mjs'
import {leaf,limbs,partial,token,P} from './hash.mjs'
import {kind,amounts,externalHash} from './order.mjs'
export {generateSeed,keys,prepareDeposit,recover} from './memo.mjs'
export {orderBytes,externalHash,amounts,meter} from './order.mjs'
export {merkle,leaf,partial,compress,nf,dayNf} from './hash.mjs'
export {verify,verifyDay} from './wasm.mjs'
export {split,proofDigest,programSplit} from './split.mjs'

export const stages=Object.freeze(['witness','prove','verify','done'])
const node=typeof process!=='undefined'&&!!process.versions?.node
async function workerProof(day,data,leaves,onStage){
  if(data.length!==(day?96:212)||!data.every(x=>typeof x==='bigint'&&x>=0n&&x<P))fail('WITNESS')
  const WorkerClass=node?(await import('node:worker_threads')).Worker:Worker
  const w=new WorkerClass(new URL('./worker.mjs',import.meta.url),{type:'module',execArgv:[]})
  try{
    const buf=await new Promise((resolve,reject)=>{
      const error=()=>reject(Object.assign(new Error('PROVER'),{code:'PROVER'}))
      const accept=m=>{
        if(m.error)return error()
        if(m.data)return resolve(m.data)
        try{onStage(stages[m.stage])}catch(e){reject(e)}
      }
      if(node){w.on('message',accept);w.on('error',error);w.on('exit',error)}
      else {w.onmessage=e=>accept(e.data);w.onerror=error}
      const words=BigUint64Array.from(data)
      data.fill(0n)
      w.postMessage({day,data:words,leaves},[words.buffer])
    })
    const n=day?104:328
    const result={publicInputs:hex(buf.subarray(0,n)),proof:hex(buf.subarray(n))}
    onStage(stages[3])
    return result
  }finally{await w.terminate()}
}
function input(k,n,leaves){
  if(!Array.isArray(leaves)||leaves.length>2**20||!n)fail('TREE')
  const index=uint(n.index,20),tree=uint(n.tree,32),amount=uint(n.amount,64)
  const asset=assetId(n.asset),unlock=uint(n.unlockDay??0,32)
  if(!amount||index>=leaves.length||!Array.isArray(n.rho)||n.rho.length!==3)fail('NOTE')
  const rho=n.rho.map(x=>uint(x,64))
  const coin=leaf(partial(k.pk,rho),asset,amount,unlock)
  if(hex(bytes(leaves[Number(index)],32))!==coin||n.leaf!=null&&hex(bytes(n.leaf,32))!==coin)fail('OWNER')
  return {asset,tree,index,amount,unlock,rho}
}
const money=x=>[...limbs(x,32,2),0n]
const path=Array(80).fill(0n)

export async function prove({seed,programId,feeBps,inputs,leaves,order,change0},onStage=()=>{}){
  onStage(stages[0])
  if(!Array.isArray(inputs)||![1,2].includes(inputs.length)||!order)fail('INPUTS')
  const k=await keys(seed),ns=inputs.map(n=>input(k,n,leaves))
  const {asset,tree,unlock}=ns[0]
  if(ns[1]&&ns[1].index===ns[0].index)fail('DUPLICATE')
  if(ns.some(n=>n.asset!==asset||n.tree!==tree||n.unlock!==unlock))fail('INPUTS')
  const type=kind(order),exit=type==='exit',trade=type==='trade',bps=uint(feeBps,32)
  const amount=uint(trade?order.amountIn:order.amount,64)
  if(asset!==(trade?assetId(order.assetIn):exit?assetId(order.asset):1n))fail('ASSET')
  if(!amount||bps>=10000n)fail('AMOUNT')
  if(trade){
    if(![1n,2n,3n].includes(uint(order.venue,8))||!uint(order.minOut,64))fail('ROUTE')
    const trigger=uint(order.triggerKind??0,8)
    if(trigger>2n||trigger&&!uint(order.triggerPrice,128))fail('TRIGGER')
    if(asset===1n)amounts(order,1,bps)
    else if(assetId(order.assetOut)!==1n)fail('ROUTE')
  }else amounts(order,0,bps)
  const rest=ns.reduce((x,n)=>x+n.amount,0n)-amount
  if(rest<0n)fail('BALANCE')
  const a=uint(change0??(rest>>64n?2n**64n-1n:rest),64),b=uint(rest-a,64)
  const changes=await Promise.all([seal(k,a),seal(k,b)])
  const out=exit?{rho:nonce()}:await seal(k,null)
  const o={...order,relayFee:order.relayFee??0n}
  const memos=changes.map(x=>x.memo)
  if(!exit){
    o[trade?'partialOut':'partialRefund']=out.part
    memos.push(out.memo)
  }
  const ext=new DataView(bytes(externalHash(programId,o,memos)).buffer)
  const words=Array.from({length:8},(_,i)=>BigInt(ext.getUint32(4*i,true)))
  const data=[...k.sk,...token(asset,unlock),...money(amount),bps,...words,tree,...out.rho]
  for(let i=0;i<2;i++){
    const n=ns[i]??{index:0n,amount:0n,rho:nonce()}
    data.push(ns[i]?0n:1n,n.index,...money(n.amount),...n.rho,...path,...money(i?b:a),...changes[i].rho)
  }
  return {...await workerProof(false,data,leaves,onStage),order:o,memos}
}

export async function proveDay({seed,note,leaves,tier,day},onStage=()=>{}){
  onStage(stages[0])
  const k=await keys(seed),n=input(k,note,leaves)
  const min=uint(tier,64),today=uint(day,32)
  if(n.amount<min)fail('TIER')
  if(n.unlock<=today||n.unlock-today>65536n)fail('LOCK')
  const data=[...k.sk,n.asset,...limbs(n.amount,32,2),n.unlock,n.index,n.tree,...n.rho,...limbs(min,32,2),today,...path]
  return workerProof(true,data,leaves,onStage)
}