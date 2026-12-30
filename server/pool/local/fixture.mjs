import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { relay } from '../relay.mjs'
import { signer } from '../sender.mjs'
import { hex } from '../protocol.mjs'
import { fake } from './chain.mjs'
import * as client from './client.mjs'

export async function fixture(options={}) {
  let time=Date.now()
  const now=()=>time, chain=fake({now,ttl:3}), wallet=signer(randomBytes(32)), key=randomBytes(32)
  const db=new DatabaseSync(':memory:'), deps={db,chain,wallet,key,client,now,...options}
  const r=relay(deps), seed=await client.generateSeed()
  chain.credit(wallet.address,10000000000n)
  const {part,memo}=await client.prepareDeposit(seed,1,1000000000n)
  chain.seed(part,memo,1000000000n)
  const [input]=await client.recover(seed,[{type:1,tree:0,index:0,leaf:chain.state.leaves[0],asset:1,amount:1000000000n,unlockDay:0,memo}])
  const order={kind:'trade',assetIn:1,assetOut:2,amountIn:200000000n,minOut:1n,venue:2,pool:chain.cfg.assets[1].pool,
    executor:wallet.address,relayFee:1000000n,deadline:Math.floor(time/1000)+300,triggerKind:0,triggerPrice:0n}
  const body=async(extra={})=>{
    const p=await client.prove({seed,programId:chain.programId,feeBps:50,leaves:[input.leaf],inputs:[input],order:{...order,...extra}})
    return {proof:p.proof.slice(2),publicInputs:p.publicInputs.slice(2),order:hex(client.orderBytes(p.order)),memos:p.memos.map(h=>h.slice(2))}
  }
  return {chain,r,db,body,deps,seed,advance:n=>time+=n,async stop(){await r.stop();db.close()}}
}
