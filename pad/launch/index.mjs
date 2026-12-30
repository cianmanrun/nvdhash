import {transaction} from './common.mjs'
import {prepare,verify,estimate,versionMemo} from './launch.mjs'
import {buy,sell,quote} from './trade.mjs'
import {creatorFees,platformFees,claimCreator,claimPlatform,migrate} from './fees.mjs'
import {events} from './events.mjs'

// 由应用绑定可信配置、RPC 和机器名单。返回钱包待签交易，不广播。
export function createLaunch(options) {
  const bind=fn=>(mint,extra)=>fn(mint,{...options,...extra})
  const swap=fn=>async args=>{
    const input={...options,...args}
    const {instructions,quote}=await fn(input)
    return {quote,transactions:[await transaction(input.owner,instructions,input.rpc)]}
  }
  return {
    prepare:input=>prepare(input,options),
    verify:(mint,rpc=options.rpc,extra)=>verify(mint,rpc,{...options,...extra}),
    estimate:(params,extra)=>estimate(params,{...options,...extra}),
    versionMemo:(card,mint=options.mint)=>versionMemo(card,{...options,mint}),
    events:x=>events(x,options),quote:args=>quote({...options,...args}),buy:swap(buy),sell:swap(sell),
    creatorFees:bind(creatorFees),platformFees:bind(platformFees),claimCreator:bind(claimCreator),
    claimPlatform:bind(claimPlatform),migrate:bind(migrate)
  }
}
