import {standalone} from './estimate.mjs'
import assert from 'node:assert/strict'
import {toHex} from 'viem'
import {tradeAmounts} from '../client/index.mjs'
import {addr,rpc,tokens} from './rpc.mjs'
import {pool,verifier,treasury,guardian,recipient,batch,user,c,setup,gas,enc,dec,encode,depData,depEvent,append,generateSeed,prepareDeposit,OKB,make,recover,merkle,priceOrder,exitOrder,amount,relay,bps,save} from './common.mjs'

const {runtime,stateDiff}=await setup()
const overrides={[verifier]:{code:c.Verify.code},[pool]:{code:runtime,stateDiff},[batch]:{code:c.Batch.code},[user]:{balance:toHex(amount)}}
async function scout(block='latest'){
  const to=addr(),list=[pool,verifier,batch,user,recipient,treasury]
  const code='0x466000524360205242604052'+list.map((a,i)=>'73'+a.slice(2)+'3f61'+(96+i*32).toString(16).padStart(4,'0')+'52').join('')+'6101206000f3'
  const raw=await rpc({to,data:'0x'},{[to]:{code}},block)
  const [chain,h,ts,...hashes]=raw.slice(2).match(/.{64}/g).map(x=>BigInt('0x'+x))
  assert(chain===196n&&hashes.length===6&&hashes.every(x=>!x))
  return {block:toHex(h),deadline:ts+300n}
}
async function test(token,graduated,{block,deadline}){
  const seed=await generateSeed(),d=await prepareDeposit(seed,amount),events=[depEvent(d)],proofs=[]
  const calls=[depData(d),'0x','0x','0x'],start=Date.now()
  const tx=()=>({to:batch,from:user,value:toHex(amount),data:enc('Batch','run',pool,token,recipient,calls)})
  const spot=dec('SeloraPool','price',await rpc({to:pool,data:enc('SeloraPool','price',token)},overrides,block))
  async function run(i){
    const raw=await rpc(tx(),overrides,block)
    const [height,done,steps]=dec('Batch','run',raw)
    assert.equal(height,BigInt(block))
    assert.equal(done,graduated)
    console.log(Number(block),token,'通过步骤',i+1)
    return steps
  }
  const quote=dec('SeloraPool','quote',await rpc({to:pool,data:enc('SeloraPool','quote',OKB,token,amount,relay)},overrides,block))
  const buy=await make(seed,events,{...priceOrder(OKB,token,amount,deadline,batch),triggerKind:1,triggerPrice:spot},proofs)
  calls[1]=encode(buy)
  const {net:bought,quotedSell}=(await run(1))[1]
  assert(bought>0n)
  const buyFill=tradeAmounts(OKB,amount,bought,bps,relay)
  assert.deepEqual(quote,[buyFill.swapIn,bought,buyFill.fee,bought])
  append(events,buy,bought)
  let tokenExit
  if(graduated){
    const exit=await make(seed,events,exitOrder(token,bought,deadline,batch))
    calls[2]=encode(exit)
    const tokenSteps=await run(2)
    tokenExit=tokenSteps[2].receivedToken
    assert.equal(tokenExit,bought-relay)
    assert.equal(tokenSteps[2].relayedToken,relay)
    assert.equal(tokenSteps[2].tokens,tokenSteps[1].tokenFee)
  }
  const sell=await make(seed,events,{...priceOrder(token,OKB,bought,deadline,batch),triggerKind:2,triggerPrice:1n},proofs)
  calls[2]=encode(sell)
  const back=(await run(2))[2].net
  assert(back>0n)
  append(events,sell,back)
  const out=await make(seed,events,exitOrder(OKB,back,deadline,batch),proofs)
  calls[3]=encode(out)
  const s=await run(3)
  append(events,out)
  const restored=await recover(seed,events)
  assert.equal(restored.notes.length,0)
  const {okbFee,tokenFee}=s[3]
  assert.equal(tokenFee,0n)
  const sellFee=okbFee-buyFill.fee
  const sellFill=tradeAmounts(token,bought,back+sellFee+relay,bps,relay)
  assert.equal(sellFill.net,back)
  assert.equal(sellFill.fee,sellFee)
  assert.equal(quotedSell,back)
  const steps=s.map((v,i)=>{
    assert.equal(v.root,merkle(restored.trees[0].slice(0,[1,4,7,9][i])).root)
    assert.equal(v.okb,[amount,buyFill.fee,back+okbFee,okbFee][i])
    assert.equal(v.tokens,[0n,bought,0n,0n][i])
    assert.equal(v.received,i===3?back-relay:0n)
    assert.equal(v.relayed,BigInt(i)*relay)
    assert.equal(v.net,[0n,bought,back,0n][i])
    assert.equal(v.okbFee,[0n,buyFill.fee,okbFee,okbFee][i])
    assert.equal(v.tokenFee,0n)
    assert.equal(v.relayedToken,0n)
    const bill=gas(v.gasUsed,calls[i])
    if(i===1||i===2)assert(bill.total<=30000000&&bill.bytes<=118000)
    return {...v,gas:bill}
  })
  const solo={from:user,to:pool,value:toHex(amount),data:calls[0]}
  const depositEstimate=Number(await rpc(solo,overrides,block,'eth_estimateGas'))
  const buyEstimate=await standalone(block,runtime,calls[1],restored.trees[0].slice(0,1),amount,stateDiff)
  const withdrawEstimate=await standalone(block,runtime,calls[3],restored.trees[0].slice(0,7),back+okbFee,stateDiff)
  assert(buyEstimate<=30000000)
  let batchEstimate
  try{batchEstimate=Number(await rpc(tx(),overrides,block,'eth_estimateGas'))}
  catch(e){batchEstimate=e.message}
  return {token,graduated,spot,quote,quotedSell,buyFill,sellFill,bought,back,received:back-relay,tokenExit,steps,proofs,calldata:(tx().data.length-2)/2,depositEstimate,buyEstimate,withdrawEstimate,batchEstimate,seconds:(Date.now()-start)/1000}
}
for(let n=0;n<3;n++){
  const info=await scout()
  try{
    // Independent simulations with fresh overrides. Settle both before changing block.
    const pair=await Promise.allSettled([test(tokens[0],false,info),test(tokens[1],true,info)])
    for(const entry of pair)if(entry.status==='rejected')throw entry.reason
    const results=pair.map(x=>x.value)
    assert.deepEqual(await scout(info.block),info)
    save('主网.json',{block:Number(info.block),pool,batch,verifier,user,recipient,treasury,guardian,amount,bps,relay,results})
    console.log('主网两条路径均通过',Number(info.block))
    break
  }catch(e){
    if(n===2||!/header not found|missing trie|state.*(unavailable|prun|not found)|block.*not found|historical|old block/i.test(e.message))throw e
    console.log('固定块状态已过期，换块重跑')
  }
}
