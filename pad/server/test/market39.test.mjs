import test from 'node:test'
import assert from 'node:assert/strict'
import { a,acct } from './pool-fixture.mjs'
import { http,temp,key,sig } from './helpers.mjs'
import { database } from '../store.mjs'
import { pools } from '../pools.mjs'
import config from '../../config.json' with {type:'json'}
import { env39,reference,replay39,selora } from './stest39.mjs'

const {mint,pool}=selora, primary=env39.SOL_USD_POOL
const near=(v,w)=>assert.ok(Math.abs(v/w-1)<1e-10,v+' vs '+w)

test('主网同槽交叉报价，拒绝单边 TVL 第一、错误 owner/mint、停用、低储备和偏离',async()=>{
  const f=replay39(), {rpc,now}=f.deps, {reference:price}=pools({config,rpc})
  const main=f.accounts.get(primary), decode=()=>a.getPoolDecoder().decode(Buffer.from(main.data[0],'base64'))
  assert.equal(main.owner,a.CP_AMM_PROGRAM_ADDRESS)
  assert.equal(decode().tokenAMint,config.quote)
  assert.equal(decode().tokenBMint,'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
  near(await price(primary,now),59.42528733182198)
  assert.equal(await price(reference.keys[0],now),null)
  for (const change of [{tokenBMint:key()},{poolStatus:1},{tokenAAmount:0n},{tokenBAmount:10n},{sqrtPrice:decode().sqrtPrice*2n}]) {
    f.accounts.set(primary,acct(main.owner,a.getPoolEncoder().encode({...decode(),...change})))
    assert.equal(await price(primary,now),null)
  }
  f.accounts.set(primary,{...main,owner:config.dbcProgram})
  assert.equal(await price(primary,now),null)
  f.accounts.set(primary,main)
  f.accounts.delete(reference.keys[5])
  near(await price(primary,now),(59.37308850974121+59.447668799389035)/2)
  f.advance(90000)
  assert.equal(await price(primary,now),null)
})

test('旧库零美元 K 线升级，STEST 五笔补出一根，汇率启停、过期及重启不丢成交',async t=>{
  const f=replay39(), dir=temp(), db=database(dir.path)
  f.seed(db)
  // 只在一次性夹具里复原旧版数据库结构。
  db.exec('DROP TABLE sol_minutes')
  assert.equal(db.prepare('SELECT count(*) n FROM minutes').get().n,0)
  db.close()
  let app=await http(0,dir.path,f.deps,env39)
  t.after(async()=>{await app.close();dir.remove()})
  const path='candles/'+mint+'?tf=', model='model/'+mint
  await app.desk.refresh(true)
  const m=await app.call(model)
  assert.deepEqual(m,(await app.call('models')).items[0])
  assert.equal(m.priceSol,selora.priceSol)
  assert.equal(m.solUsd,null); assert.equal(m.volume24hUsd,null)
  near(m.marketCapSol,+m.priceSol*m.params); near(m.volume24hSol,1.005507558)
  const tape=(await app.call('trades/'+mint)).items.toReversed()
  const prices=tape.map(x=>x.sol/x.amount)
  for (const [i,r] of tape.entries()) { near(r.priceSol,prices[i]); assert.equal(r.priceUsd,null) }
  const expected=[prices[0],Math.max(...prices),Math.min(...prices),prices.at(-1),1.005507558]
  for (const [tf,step] of Object.entries({'1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400})) {
    const bars=await app.call(path+tf)
    assert.equal(bars.currency,'SOL'); assert.equal(bars.stale,false)
    assert.equal(bars.items.length,1); assert.equal(bars.items[0][0],tape[0].time-tape[0].time%step)
    expected.forEach((n,i)=>near(bars.items[0][i+1],n))
  }
  await app.exchange()
  const priced=await app.call(model), bars=await app.call(path+'1m')
  near(priced.solUsd,59.42528733182198)
  near(priced.volume24hUsd,priced.solUsd*1.005507558)
  assert.equal(priced.volume24hUsdEstimated,true)
  assert.equal(bars.currency,'USD'); assert.deepEqual(bars.estimatedTimes,[bars.items[0][0]])
  expected.forEach((n,i)=>near(bars.items[0][i+1],n*priced.solUsd))
  const main=f.accounts.get(primary)
  f.accounts.delete(primary)
  await assert.rejects(app.exchange(),{code:'REFERENCE_UNAVAILABLE'})
  assert.equal((await app.call(path+'1m')).currency,'SOL')
  f.accounts.set(primary,main)
  await app.exchange();f.advance(90000)
  assert.equal((await app.call(model)).priceUsd,null)
  await app.close()
  app=await http(0,dir.path,f.deps)
  assert.equal((await app.call(path+'1m')).currency,'SOL')
  assert.equal((await app.call('ledger/'+mint)).items.length,1)
  assert.equal((await app.call(model)).volume24hSol,m.volume24hSol)
  f.advance((tape[0].time+86400+1)*1000-f.deps.now())
  near((await app.call(model)).volume24hSol,0.497206128)
  f.advance(15000)
  assert.equal((await app.call(model)).volume24hSol,'0')
  assert.equal((await app.call(path+'1m')).items.length,1)
})

test('同分钟混合成交只折算缺报价的部分，重放与回滚保持开高低收量一致',async t=>{
  const f=replay39(),dir=temp()
  const app=await http(0,dir.path,{...f.deps,solUsd:()=>100})
  t.after(async()=>{await app.close();dir.remove()})
  const store=f.seed(app.db),at=1800000000
  const add=(slot,usd,amount)=> {
    const tx=sig()
    store.commit({tx,slot,at,events:[{kind:'trade',mint,pool,sol:'1',amount,usd,side:'buy',trader:key()}]})
    return tx
  }
  add(500000001,80,'10')
  const last=add(500000003,null,'2')
  add(500000002,120,'20')
  const bar=()=>app.desk.candles(mint,'1m').items.at(-1)
  assert.deepEqual(bar(),[at,8,50,6,50,300])
  store.rollback(last,at)
  assert.deepEqual(bar(),[at,8,8,6,6,200])
  add(500000000,null,'100')
  assert.deepEqual(bar(),[at,1,8,1,6,300])
})

test('无汇率时补扫旧成交仍通知刷新，只有新成交计入一次 SOL 实时增量',async t=>{
  const f=replay39(),dir=temp()
  const app=await http(0,dir.path,f.deps)
  t.after(async()=>{await app.close();dir.remove()})
  f.seed(app.db)
  await app.desk.refresh(true)
  const stream=await app.get('/api/live?a='+mint,{signal:AbortSignal.timeout(5000)})
  const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf=''
  async function next() {
    for (;;) {
      while (!buf.includes('\n\n')) {
        const {done,value}=await reader.read()
        assert.equal(done,false)
        buf+=value
      }
      const end=buf.indexOf('\n\n'), event=buf.slice(0,end)
      buf=buf.slice(end+2)
      if (event.includes('data: ')) return JSON.parse(event.split('data: ')[1])[0]
    }
  }
  app.desk.notify([mint],{tx:selora.trades.at(-1).tx})
  assert.equal((await next()).traded,true)
  const last=selora.trades[0]
  f.advance(last.time*1000-f.deps.now())
  app.desk.notify([mint],{tx:last.tx})
  assert.equal((await next()).traded,true)
  await app.desk.refresh(true)
  const update=await next()
  assert.equal(update.addSol,+last.sol)
  assert.equal(update.add,undefined)
  app.desk.notify([mint],{sampled:true})
  assert.equal((await next()).addSol,undefined)
  await reader.cancel()
})
