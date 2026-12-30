import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import settings from '../../config.json' with {type:'json'}
import { database } from '../store.mjs'
import { fleet } from '../fleet.mjs'
import { provider } from '../providers.mjs'
import { key, machine, sig, temp } from './helpers.mjs'

const rate=Math.ceil(3.08e9/59)
function fixture(t,compute={enabled:true,minLamports:0}) {
  const dir=temp(), {pin}=machine(), catalog=[], changes=[], calls=[]
  const config={...settings,fee:{...settings.fee,compute}}
  const state={time:1800000000000,fx:59,stats:{},pin,changes,calls,catalog,dir:dir.path}
  const env={DATA_DIR:dir.path}, control=new AbortController()
  const deps={fetch:async(url,options)=>{
    calls.push(url)
    assert.equal(options.redirect,'error')
    if (state.fail) return new Response(null,{status:503})
    if (url===pin.address+'/status') return Response.json({machine:pin.publicKey,calls24h:state.stats})
    assert.equal(url,pin.address+'/v1/models')
    return Response.json({data:catalog.map(id=>({id,object:'model'}))})
  }}
  function open() {
    state.db=database(dir.path)
    state.host=fleet({db:state.db,env,config,now:()=>state.time,usd:()=>state.fx,machines:()=>[pin],signal:control.signal,deps})
    state.host.onChange(ids=>changes.push(ids))
  }
  async function close() { await state.host.close(); state.db.close() }
  open()
  t.after(async()=>{await close();dir.remove()})
  state.restart=async()=>{await close();open()}
  state.mapping=()=>JSON.parse(readFileSync(join(dir.path,'mints.json'),'utf8'))
  state.version=mint=>{
    const commitment=randomBytes(32).toString('hex')
    state.db.prepare('INSERT INTO versions(mint,commitment) VALUES(?,?)').run(mint,commitment)
    catalog.push(commitment)
    return commitment
  }
  state.model=()=>{
    const mint=key()
    state.db.prepare('INSERT INTO models(mint) VALUES(?)').run(mint)
    return {mint,commitment:state.version(mint)}
  }
  state.credit=(mint,value,final=true)=>{
    const tx=sig()
    if (!final) state.db.prepare('INSERT INTO records(tx,final) VALUES(?,0)').run(tx)
    state.db.prepare("INSERT INTO ledger(mint,at,kind,lamports,tx,ref,details) VALUES(?,?,?,?,?,?,'{}')")
      .run(mint,state.time/1000,final?'topup':'prepay',value,tx,tx)
    return tx
  }
  return state
}

test('按当前 commitment 读 /status，/v1/models 查封存目录，缓存两分钟过期，换版不串号',async t=>{
  const s=fixture(t,{enabled:false,minLamports:0}), {mint,commitment}=s.model()
  s.stats={[commitment]:0,[mint]:55}
  await s.host.tick()
  assert.equal(s.host.status(mint).calls24h,0)
  assert.ok(s.host.status(mint).endpoint)
  assert.deepEqual(s.calls,[s.pin.address+'/status',s.pin.address+'/v1/models'])
  s.stats={[commitment]:4}
  await s.host.tick()
  assert.equal(s.host.status(mint).calls24h,4)
  s.stats={[commitment]:-1}
  s.time+=119999
  await s.host.tick()
  assert.equal(s.host.status(mint).calls24h,4)
  s.time++
  assert.equal(s.host.status(mint).calls24h,null)
  s.stats={[commitment]:8}
  await s.host.tick()
  const current=s.version(mint)
  assert.equal(s.host.status(mint).calls24h,null)
  assert.equal(s.host.status(mint).endpoint,null)
  s.stats[current]=1
  await s.host.tick()
  assert.equal(s.host.status(mint).calls24h,1)
  assert.deepEqual(s.mapping(),{[mint]:current})
  const {items}=s.host.ledger(mint)
  assert.equal(items.length,1)
  assert.equal(items[0].details.commitment,commitment)
  assert.equal(items[0].details.seconds,120)
  assert.equal(items[0].lamports,String(-Math.floor(rate/30)))
})

test('现行垫付规则按整小时、合住与实际秒数记账，余额不足和重启都不停服',async t=>{
  const s=fixture(t,settings.fee.compute), {mint,commitment}=s.model()
  s.credit(mint,60000000)
  await s.host.tick()
  s.time+=3*3600000
  await s.restart()
  await Promise.all([s.host.tick(),s.host.refresh(),s.host.tick()])
  const {items,budget}=s.host.ledger(mint)
  assert.equal(items.length,4)
  assert.ok(items.slice(1).every(r=>r.kind==='hour' && r.tx===null && r.lamports===String(-rate)))
  assert.equal(budget.spentLamports,String(3*rate))
  assert.equal(budget.incomeLamports,'60000000')
  assert.equal(budget.lamports,'-96610170')
  assert.equal(budget.advanceLamports,'96610170')
  assert.equal(budget.hours,0)
  assert.ok(s.host.status(mint).endpoint)
  assert.deepEqual(s.mapping(),{[mint]:commitment})
  s.time+=1800000
  const other=s.model().mint
  await s.host.refresh()
  assert.equal(s.host.ledger(mint).items.at(-1).details.seconds,1800)
  assert.equal(s.host.status(mint).budget.hourlyLamports,String(rate/2))
  s.time+=3600000
  await s.host.tick()
  assert.equal(s.host.status(mint).budget.spentLamports,String(rate*4))
  assert.equal(s.host.status(other).budget.advanceLamports,String(rate/2))
  assert.ok(s.host.status(other).endpoint)
  s.credit(mint,rate*4)
  await s.host.refresh()
  assert.equal(s.host.status(mint).budget.advanceLamports,'0')
  assert.equal(s.host.status(mint).budget.lamports,'60000000')
})

test('平台垫付期间已登记的专机不因零余额被撤下',async t=>{
  const s=fixture(t,settings.fee.compute), {mint}=s.model()
  s.pin.mint=mint
  await s.host.tick()
  assert.equal(s.host.status(mint).budget.mode,'dedicated')
  s.time+=25*3600000
  await s.host.tick()
  const {budget,endpoint}=s.host.status(mint)
  assert.ok(endpoint)
  assert.equal(budget.mode,'dedicated')
  assert.equal(budget.advanceLamports,String(25*Math.ceil(settings.machine.sizes.h200*1e9/59)))
})

test('仅已结算余额开放入口，按小时停机，补款恢复，重启和并发刷新不重复扣款',async t=>{
  const s=fixture(t),{mint,commitment}=s.model(),tx=s.credit(mint,rate,false)
  await s.host.tick()
  assert.equal(s.host.status(mint).endpoint,null)
  assert.equal(s.host.status(mint).budget.availableLamports,'0')
  assert.deepEqual(s.mapping(),{})
  s.db.prepare('UPDATE records SET final=1 WHERE tx=?').run(tx)
  await s.host.refresh()
  assert.deepEqual(s.mapping(),{[mint]:commitment})
  assert.equal(s.host.status(mint).budget.hourlyLamports,String(rate))
  s.time+=3600000
  await Promise.all([s.host.tick(),s.host.refresh(),s.host.tick()])
  const {items,budget}=s.host.ledger(mint)
  assert.equal(items.length,2)
  assert.equal(items[1].lamports,String(-rate))
  assert.equal(items[1].details.seconds,3600)
  assert.equal(items[1].details.size,'h100')
  assert.equal(items[1].details.commitment,commitment)
  assert.equal(budget.suspended,true)
  assert.equal(s.host.status(mint).endpoint,null)
  assert.deepEqual(s.host.status(mint).machines,[])
  assert.deepEqual(s.mapping(),{})
  assert.equal(s.db.prepare('SELECT count(*) n FROM versions').get().n,1)
  s.time+=7200000
  s.credit(mint,rate*3)
  await s.host.refresh()
  assert.deepEqual(s.mapping(),{[mint]:commitment})
  assert.equal(s.host.status(mint).budget.suspended,false)
  s.time+=7200000
  await s.restart()
  await s.host.tick()
  await s.host.tick()
  assert.equal(s.host.status(mint).budget.availableLamports,String(rate))
  const hours=s.host.ledger(mint).items.filter(r=>r.kind==='hour')
  assert.equal(hours.length,3)
  assert.equal(new Set(hours.map(r=>r.ref)).size,3)
  assert.equal(hours[1].details.start-hours[0].details.end,7200)
  assert.ok(s.changes.length>=5)
})

test('合住按 mint 平摊，失联按秒结清，低余额模型不参与下一轮分摊',async t=>{
  const s=fixture(t), ids=[s.model().mint,s.model().mint].sort()
  s.credit(ids[0],rate*2)
  s.credit(ids[1],Math.floor(rate/2))
  await s.host.tick()
  assert.equal(s.host.status(ids[0]).budget.hourlyLamports,String(Math.ceil(rate/2)))
  assert.equal(s.host.status(ids[1]).budget.hourlyLamports,String(Math.floor(rate/2)))
  s.time+=3600000
  await s.host.tick()
  assert.equal(s.host.status(ids[0]).budget.hourlyLamports,String(rate))
  assert.deepEqual(Object.keys(s.mapping()),[ids[0]])
  assert.equal(ids.reduce((sum,mint)=>sum+Number(s.host.status(mint).budget.spentLamports),0),rate)
  s.time+=1800000
  s.fail=true
  await s.host.tick()
  await s.host.tick()
  assert.equal(s.host.ledger(ids[0]).items.at(-1).details.seconds,1800)
  assert.equal(s.host.ledger(ids[0]).items.at(-1).lamports,String(-Math.floor(rate/2)))
  assert.deepEqual(s.mapping(),{})
})

test('最低余额与有效汇率共同控制下一小时的开放条件',async t=>{
  const s=fixture(t,{enabled:true,minLamports:rate*2}), {mint}=s.model()
  s.credit(mint,rate)
  await s.host.tick()
  assert.equal(s.host.status(mint).budget.requiredLamports,String(rate*2))
  assert.equal(s.host.status(mint).endpoint,null)
  s.fx=null
  s.credit(mint,rate)
  await s.host.refresh()
  assert.equal(s.host.status(mint).endpoint,null)
  s.fx=59
  await s.host.refresh()
  assert.ok(s.host.status(mint).endpoint)
  s.time+=7200000
  await s.host.tick()
  assert.equal(s.host.status(mint).endpoint,null)
  assert.equal(s.host.status(mint).budget.availableLamports,String(rate))
})

test('合住人数在计费中途变化时结清旧时段，原计费游标重放不重复入账',async t=>{
  const s=fixture(t), {mint}=s.model()
  s.credit(mint,rate*3)
  await s.host.tick()
  s.time+=1800000
  const second=s.model()
  s.credit(second.mint,rate)
  await s.host.refresh()
  const settled=s.host.ledger(mint).items.at(-1)
  assert.equal(settled.details.seconds,1800)
  assert.equal(settled.details.share,1)
  assert.equal(settled.lamports,String(-rate/2))
  const cursor=s.db.prepare('SELECT start FROM leases WHERE mint=?').get(mint).start
  s.time+=3600000
  await s.host.tick()
  const before=s.host.ledger(mint)
  assert.equal(before.budget.spentLamports,String(rate))
  assert.equal(before.items.at(-1).details.share,2)
  s.db.prepare('UPDATE leases SET start=? WHERE mint=?').run(cursor,mint)
  await s.host.tick()
  assert.deepEqual(s.host.ledger(mint),before)
})

test('未充值的模型不能使其他模型在已覆盖的小时内提前掉线',async t=>{
  const s=fixture(t), {mint,commitment}=s.model()
  s.credit(mint,rate)
  await s.host.tick()
  s.model()
  s.time+=3500000
  await s.host.tick()
  assert.deepEqual(s.mapping(),{[mint]:commitment})
  assert.equal(s.host.status(mint).budget.spentLamports,'0')
  s.time+=100000
  await s.host.tick()
  assert.deepEqual(s.mapping(),{})
  assert.equal(s.host.status(mint).budget.spentLamports,String(rate))
})

test('映射文件被短暂占用时异步重试，原文件始终可读且仅结算一次',async t=>{
  const s=fixture(t), {mint,commitment}=s.model(), original=fs.rename
  s.credit(mint,rate)
  await s.host.tick()
  let attempts=0
  t.mock.method(fs,'rename',async(from,to)=>{
    if (to===join(s.dir,'mints.json')) {
      assert.deepEqual(s.mapping(),{[mint]:commitment})
      if (++attempts<=3) throw Object.assign(new Error('busy'),{code:'EPERM'})
    }
    return original(from,to)
  })
  s.time+=3600000
  await Promise.all([s.host.tick(),s.host.refresh()])
  assert.equal(attempts,4)
  assert.deepEqual(s.mapping(),{})
  assert.equal(s.host.ledger(mint).items.length,2)
})

test('余额不足或到账刷新均不触发云端创建，显式调度采用首机 H100',async t=>{
  const dir=temp(), db=database(dir.path), mint=key(), created=[]
  const host=fleet({db,env:{DATA_DIR:dir.path,MACHINES_LIVE:'true'},
    config:{...settings,fee:{...settings.fee,compute:{enabled:true,minLamports:0}}},
    now:()=>1800000000000,usd:()=>59,machines:()=>[],signal:new AbortController().signal,
    deps:{provider:{create:async vm=>{created.push(vm.size);return {...vm,status:'starting',id:'cvm_test'}}}}})
  t.after(async()=>{await host.close();db.close();dir.remove()})
  db.prepare('INSERT INTO models(mint) VALUES(?)').run(mint)
  db.prepare('INSERT INTO versions(mint,commitment) VALUES(?,?)').run(mint,randomBytes(32).toString('hex'))
  await host.tick()
  db.prepare("INSERT INTO ledger(mint,at,kind,lamports,tx,ref,details) VALUES(?,1800000000,'api',?,?,?,'{}')").run(mint,rate,sig(),sig())
  await host.refresh()
  assert.deepEqual(created,[])
  await host.tick()
  assert.deepEqual(created,['h100'])
  assert.equal(host.status(mint).endpoint,null)
})

test('H100 首机需显式 GPU 规格与部署文件，预检不匹配时拒绝提交',async()=>{
  const name='selora-h100', calls=[]
  const env={MACHINE_PROVIDER:'phala',MACHINES_LIVE:'1',PHALA_API_KEY:randomBytes(32).toString('hex'),
    PHALA_H200_TYPE:'test.h200',PHALA_GPU_COMPOSE:'services: {}'}
  const p=provider(env,{fetch:async(url,opts)=>{
    const body=JSON.parse(opts.body)
    calls.push(body)
    if (body.token) return Response.json({name,id:'cvm_h100',status:'starting'})
    return Response.json({token:'test',compose_hash:'f'.repeat(64),instance_type:'test.h100',requires_gpu:calls.length!==1})
  }})
  await assert.rejects(p.create({name}),{code:'MACHINE_CONFIG'})
  assert.equal(calls.length,0)
  env.PHALA_H100_TYPE='test.h100'
  await assert.rejects(p.create({name}),{code:'MACHINE_UNAVAILABLE'})
  assert.equal(calls.length,1)
  await p.create({name})
  assert.equal(calls[1].instance_type,env.PHALA_H100_TYPE)
  assert.equal(calls[1].compose_file.docker_compose_file,env.PHALA_GPU_COMPOSE)
  assert.deepEqual(calls[2],{token:'test'})
})
