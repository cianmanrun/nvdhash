import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createVM} from '@ethereumjs/vm'
import {createCustomCommon,Mainnet} from '@ethereumjs/common'
import {createAddressFromString as address,createAccount} from '@ethereumjs/util'
import {encodeFunctionData,encodeDeployData,decodeFunctionResult,toHex,hexToBytes} from 'viem'
import {generateSeed,prepareDeposit,prove,recover,stages,OKB} from '../client/index.mjs'
import {leaf,merkle,pack} from '../client/hash.mjs'
import {addr} from './rpc.mjs'

export const {contracts:c,metrics,layout}=JSON.parse(readFileSync('.tmp/build.json'))
export const pool=addr(),verifier=addr(),treasury=addr(),recipient=addr(),batch=addr(),user=addr(),guardian=addr()
export const bps=25,amount=10n**16n,per=3n*amount,cap=5n*amount,relay=10n**10n
export const enc=(k,functionName,...args)=>encodeFunctionData({abi:c[k].abi,functionName,args})
export const dec=(k,functionName,data)=>decodeFunctionResult({abi:c[k].abi,functionName,data})
export const save=(path,obj)=>writeFileSync(path,JSON.stringify(obj,(_,v)=>typeof v==='bigint'?String(v):v,2)+'\n')
export const gas=(exec,data,refund=0)=>{
  const bytes=hexToBytes(data),intrinsic=bytes.reduce((s,x)=>s+(x?16:4),21000)
  const gross=Number(exec)+intrinsic,total=gross-Math.min(Math.floor(gross/5),Number(refund))
  return {bytes:bytes.length,execution:Number(exec),intrinsic,refund:Number(refund),total,okb:(total*2e-11).toFixed(11)}
}
export async function setup(){
  const common=createCustomCommon({chainId:196},Mainnet,{hardfork:'cancun'})
  const vm=await createVM({common})
  const set=async(a,code='0x',balance=0n)=>{
    await vm.stateManager.putAccount(address(a),createAccount({balance}))
    await vm.stateManager.putCode(address(a),hexToBytes(code))
  }
  await set(verifier,c.Verify.code)
  await set(pool)
  // 仅本机解释构造器，保留不可变量与初始存储。
  const init=encodeDeployData({abi:c.SeloraPool.abi,bytecode:c.SeloraPool.init,args:[verifier,bps,treasury,per,cap,guardian]})
  const r=await vm.evm.runCode({code:hexToBytes(init),to:address(pool),gasLimit:40000000n})
  assert(!r.exceptionError&&r.returnValue.length===metrics.sizes.SeloraPool,'构造参数')
  const runtime=toHex(r.returnValue)
  // Preserve the constructor's mutable slots in both local VM and RPC overrides.
  const stateDiff={}
  for(const [name,expected] of Object.entries({addressCap:per,totalCap:cap,guardian:BigInt(guardian)})){
    const key=toHex(BigInt(layout[name]),{size:32})
    const data=await vm.stateManager.getStorage(address(pool),hexToBytes(key))
    assert.equal(BigInt(toHex(data)),expected,name)
    stateDiff[key]=toHex(expected,{size:32})
  }
  await vm.stateManager.putCode(address(pool),hexToBytes(runtime))
  return {vm,set,runtime,stateDiff}
}
export function digest(v,start){
  const buf=Buffer.from(v.slice(2),'hex')
  return pack(Array.from({length:4},(_,i)=>buf.readBigUInt64LE((start+i)*8)))
}
export const encode=x=>x.memos?enc('SeloraPool','trade',x.proof,x.publicInputs,x.order,x.memos)
  :enc('SeloraPool','withdraw',x.proof,x.publicInputs,x.order)
export const depData=d=>enc('SeloraPool','deposit',d.partial,d.memo)
export const note=(index,leaf,amount,memo)=>({eventName:'Note',args:{tree:0,index,leaf,amount,memo}})
export const depEvent=(d,i=0)=>note(i,leaf(d.partial,OKB,d.value),d.value,d.memo)
export function append(events,x,net){
  const v=x.publicInputs,m=x.memos??x.order.memos,i=events.filter(e=>e.eventName==='Note').length
  for(const j of [20,24])events.push({eventName:'Spent',args:{nullifier:digest(v,j)}})
  for(let j=0;j<2;j++)events.push(note(i+j,digest(v,28+4*j),0n,m[j]))
  if(x.memos)events.push(note(i+2,leaf(x.order.partialOut,x.order.tokenOut,net),net,m[2]))
}
export const priceOrder=(tokenIn,tokenOut,amountIn,deadline,executor)=>({
  tokenIn,amountIn,tokenOut,minOut:1n,deadline,triggerKind:0,triggerPrice:0n,executor,relayFee:relay
})
export const exitOrder=(token,amount,deadline,executor)=>({token,amount,deadline,recipient,executor,relayFee:relay})
export async function make(seed,events,order,audit,change0){
  const {notes,trees}=await recover(seed,events),t=order.tokenIn??order.token
  const inputs=notes.filter(n=>n.token===t)
  const args={seed,chainId:196,pool,feeBps:bps,inputs,leaves:trees[0],order,change0}
  const log=[],start=performance.now()
  const x=await prove(args,s=>log.push(s))
  assert.deepEqual(log,stages)
  const size=(x.proof.length+x.publicInputs.length-4)/2
  assert(size<=metrics.maxBytes)
  const calldata=(encode(x).length-2)/2
  assert(calldata<=metrics.maxTrade)
  assert.equal(digest(x.publicInputs,16),merkle(trees[0]).root)
  audit?.push({ms:Math.round(performance.now()-start),bytes:size,calldata,stages:log})
  return x
}
export {generateSeed,prepareDeposit,OKB,recover,merkle,address}
