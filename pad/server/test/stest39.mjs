import { events } from '../../launch/events.mjs'
import config from '../../config.json' with {type:'json'}
import data from './market39.json' with {type:'json'}
import { projection } from '../store.mjs'

export const { selora,reference }=data
export const env39={SOL_USD_POOL:reference.keys[1]}
export function replay39() {
  let time=Date.parse(reference.at)
  const accounts=new Map()
  for (const {keys,value} of [data.accounts,reference]) keys.forEach((k,i)=>accounts.set(k,value[i]))
  const rpc=async(method,[keys])=>{
    if (method!=='getMultipleAccounts') throw Error(method)
    return {context:{slot:reference.slot},value:keys.map(k=>accounts.get(k) ?? null)}
  }
  function seed(db) {
    const store=projection(db,config)
    for (const x of data.txs) {
      const rows=events(x)
      for (const row of rows) {
        if (row.kind==='launch') Object.assign(row,{about:'',prepay:selora.ledger.items[0].details.prepay})
        if (row.kind==='trade') row.usd=null
      }
      store.commit({tx:x.transaction.signatures[0],at:x.blockTime,slot:x.slot,events:rows,final:true})
    }
    return store
  }
  // 固定在五笔成交时的公开目录状态，不依赖后续官方币和屏蔽名单的变更。
  return {deps:{rpc,now:()=>time,timers:false,config:{hidden:[],official:null}},accounts,seed,advance(ms){time+=ms}}
}
