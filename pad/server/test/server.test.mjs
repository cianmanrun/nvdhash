import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { servePad } from '../index.mjs'
import { projection } from '../store.mjs'
import settings from '../../config.json' with {type:'json'}
import { key, machine, sig, temp, http } from './helpers.mjs'

test('指定参考池的 SOL/USDC 汇率换算，过期时不再估值',async t=>{
  const dir=temp(),pool=key()
  let now=1800000000000
  const app=await http(41249,dir.path,{now:()=>now,chain:{reference:async address=>{
    assert.equal(address,pool)
    return 100
  }}},{SOL_USD_POOL:pool})
  t.after(async()=>{await app.close();dir.remove()})
  assert.equal(app.desk.list().solUsd,null)
  await app.exchange()
  assert.equal(app.desk.list().solUsd,'100')
  now+=90001
  assert.equal(app.desk.list().solUsd,null)
})

test('独立服务提供正式静态页面、空目录和机器名单，拒绝越界文件与错误请求',async t=>{
  const dir=temp(),{pin}=machine()
  const app=servePad({DATA_DIR:dir.path,PORT:41247},{machines:[pin],timers:false},{draft:false,ca:null,pool:null,pad:true})
  t.after(async()=>{await app.stop();dir.remove()})
  await once(app.server,'listening')
  const get=(path,opts)=>fetch('http://127.0.0.1:41247'+path,opts)
  const res=await get('/models')
  assert.equal(res.status,200)
  assert.match(res.headers.get('content-security-policy'),/127\.0\.0\.1:41248/)
  assert.match(await res.text(),/<base href="\/">/)
  assert.match(await (await get('/config.js')).text(),/"draft":false/)
  assert.equal((await get('/pad/server/data/pad.sqlite')).status,404)
  assert.deepEqual((await (await get('/api/models')).json()).items,[])
  assert.equal((await (await get('/api/machines')).json()).items[0].publicKey,pin.publicKey)
  for(const [path,options,status] of [
    ['/api/launch/prepare',{},405],
    ['/api/launch/prepare',{method:'POST',body:'{}'},415],
    ['/api/version/confirm',{method:'POST',headers:{'content-type':'application/json'},body:'{x'},400],
    ['/api/launch/estimate?params=-1',{},400],
    ['/api/trades/'+key()+'?limit=-2',{},400],
    ['/api/image/unknown.png',{},404],
    ['/api/model/'+key(),{},404],
    ['/m/invalid',{},404],
  ]) {
    const r=await get(path,options)
    assert.equal(r.status,status)
    const {error}=await r.json()
    assert.match(error.code,/^[A-Z_]+$/)
    assert.match(error.message,/^[A-Z].+\.$/)
  }
  assert.equal(app.info().rpc.count,0)
})

test('合住平摊整台小时价，重启补扣、跨分钟成交、冷暖轮询、云开关默认关闭',async t=>{
  let at=1800000000000, hits=0, creates=0
  const root=temp(), m=machine(), ids=[key(),key()], catalog=[]
  const deps={now:()=>at,machines:[m.pin],solUsd:()=>100,status:async()=>({machine:m.pin.publicKey,models:catalog}),
    provider:{create(){creates++;throw Error('cloud')}},chain:{snapshots:async rows=>{hits++;return rows.map(r=>({...r,priceSol:0.1,liquiditySol:20,progress:0.5}))}}}
  let app=await http(41248,root.path,deps)
  t.after(async()=>{await app.close();root.remove()})
  const store=projection(app.db,settings)
  for(const [i,mint] of ids.entries()) {
    const pool=key(),card=m.certificate(key()),init={kind:'launch',mint,pool,card,name:'N'+i,symbol:'S',config:key(),about:'',uri:''}
    catalog.push(card.commitment)
    const trade={kind:'trade',mint,pool,sol:'1',amount:'10',usd:100,trader:card.owner,side:'buy'}
    store.commit({tx:sig(),slot:10,at:at/1000,final:true,events:[init,trade,{kind:'fee',mint,pool,platformLamports:'2000000000'}]})
    store.commit({tx:sig(),slot:11,at:at/1000+65,final:true,events:[{...trade,amount:'5'}]})
  }
  await app.host.tick()
  assert.equal(creates,0)
  for(const mint of ids) {
    assert.equal(app.host.status(mint).budget.mode,'shared')
    assert.equal(app.host.status(mint).calls24h,null)
    assert.equal(app.desk.candles(mint,'1m').items.length,2)
    for (const [tf,step] of Object.entries({'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400}))
      assert.deepEqual(app.desk.candles(mint,tf).items,[[Math.floor(at/1000/step)*step,10,20,10,20,200]])
  }
  await app.desk.refresh()
  at+=3000;await app.desk.refresh();assert.equal(hits,1)
  const stream=await app.get('/api/live?a='+ids[0])
  await app.desk.refresh();assert.equal(hits,2)
  at+=2999;await app.desk.refresh();assert.equal(hits,2)
  at+=1;await app.desk.refresh();assert.equal(hits,3)
  await stream.body.cancel()
  await app.close()
  at+=7200000
  app=await http(41249,root.path,deps)
  await app.host.tick();await app.host.tick()
  const rate=Math.ceil(settings.machine.sizes[settings.machine.first]*1e9/100)
  assert.equal(ids.reduce((s,id)=>s+Number(app.host.status(id).budget.spentLamports),0),2*rate)
  for(const mint of ids) assert.equal(app.host.ledger(mint).items.filter(r=>r.kind==='hour').length,2)
  assert.equal(creates,0)
})

test('创建回执丢失时只查原名称，未注册的机器不接流量',async t=>{
  const root=temp(),m=machine(),mint=key(),pool=key(),card=m.certificate(key())
  const calls=[]
  const provider={
    async create({name}){calls.push(name);throw Error('unknown')},
    async get(name){calls.push(name);return {id:'cvm_test',name,status:'running',address:m.pin.address,publicKey:m.pin.publicKey}}
  }
  const app=await http(41249,root.path,{provider},{MACHINES_LIVE:'true'})
  t.after(async()=>{await app.close();root.remove()})
  projection(app.db,settings).commit({tx:sig(),slot:1,at:1,final:true,events:[{kind:'launch',mint,pool,config:key(),card,name:'A',symbol:'A',about:'',uri:''}]})
  await assert.rejects(app.host.tick(),/provider unavailable/)
  await app.host.tick()
  assert.equal(calls.length,2);assert.equal(calls[0],calls[1])
  assert.equal(app.host.status(mint).endpoint,null)
})
