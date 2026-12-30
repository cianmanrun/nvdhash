// 本机虚拟时钟，一百个通过模板编码的池、十条真实 HTTP SSE 连接，RPC 只回本地账户。
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { start } from './index.mjs'
import { once } from 'node:events'
import { dbcAccount } from './test/pool-fixture.mjs'
import { key, sig, machine, temp } from './test/helpers.mjs'
import { projection } from './store.mjs'
import config from '../config.json' with {type:'json'}

const dir=temp(), platformWallet=key(), pin=machine()
const prices=new Map(), viewers=[], rows=[]
let now=1800000000000, ctx, peak=0
const duration=Number(process.argv[2] || 3600)
const rpc=async(method,[ids])=>{
  if (method==='getMultipleAccounts') return {value:ids.map(k=>prices.get(k))}
  if (method==='getSignaturesForAddress' || method==='getProgramAccounts') return []
  throw Error(method)
}
const memory=()=>{const bytes=process.memoryUsage.rss();peak=Math.max(peak,bytes);return +(bytes/1048576).toFixed(1)}
const app=start({DATA_DIR:dir.path,PORT:'41253',SOL_USD:'100'},{
  timers:false,config:{platformWallet},machines:[pin.pin],rpc,now:()=>now,clock:()=>now,sleep:async n=>{now+=n},
  ready:s=>{ctx=s}
})
try {
  await once(app.server,'listening')
  const initial=memory(), shop=projection(ctx.db,config)
  for(let i=0;i<100;i++) {
    const mint=key(),pool=key(),creator=key(),card=pin.certificate(creator),row={mint,pool,creator,config:key()}
    prices.set(pool,dbcAccount(row))
    shop.commit({tx:sig(),slot:i+1,at:now/1000,final:true,events:[{...row,kind:'launch',name:'Model '+i,symbol:'M'+i,card,about:'',uri:''}]})
    rows.push(row)
  }
  const url='http://127.0.0.1:41253/api/'
  for(const r of rows.slice(0,10)) {
    const reader=(await fetch(url+'live?a='+r.mint)).body.getReader()
    await reader.read()
    viewers.push(reader)
  }
  assert.equal(app.info().viewers,10)
  assert.equal((await (await fetch(url+'models')).json()).items.length,100)
  const begin=now
  let samples=0, next=now
  while(now<begin+duration*1000) {
    const start=now
    if (now>=next) {
      await ctx.desk.refresh(true)
      next+=3000
      samples++
      if(samples===1) await Promise.all(viewers.map(r=>r.read()))
      memory()
    }
    await ctx.index.tick(ctx.follow())
    now=Math.max(start+500,now)
    if(samples%20===0) await flush()
  }
  const info=app.info(), current=memory()
  assert.equal(ctx.db.prepare('SELECT count(*) n FROM prices').get().n,100)
  assert.equal(samples,info.rpc.methods.getMultipleAccounts)
  assert.ok(info.rpc.count<=duration*8)
  console.log(JSON.stringify({ ...info,seconds:(now-begin)/1000,samples,initialRssMiB:initial,peakRssMiB:+(peak/1048576).toFixed(1),
    endRssMiB:current,heapMiB:+(process.memoryUsage().heapUsed/1048576).toFixed(1),elapsedSec:+(performance.now()/1000).toFixed(2) }))
} finally {
  await Promise.all(viewers.map(r=>r.cancel()))
  await app.stop()
  dir.remove()
}
