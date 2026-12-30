import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setImmediate as flush } from 'node:timers/promises'
import { start } from '../../../server/index.mjs'
import { servePad } from '../index.mjs'
import { fast, key, temp } from './helpers.mjs'
import { mint, curve, pool, token22, spl, account, minted, bonding, pair, fixture40 } from './official40.mjs'

async function setup(t,env={}) {
  const f=fixture40()
  let watcher
  const app=servePad({PORT:0,...env},{...fast(),...f,offline:true,timers:false,ready:s=>{watcher=s.official}},{draft:false})
  t.after(()=>app.stop())
  await once(app.server,'listening')
  const get=async path=>{
    const res=await fetch('http://127.0.0.1:'+app.server.address().port+path,{headers:{connection:'close'}})
    assert.equal(res.headers.get('cache-control'),'no-store')
    if (path==='/config.js') return JSON.parse((await res.text()).replace(/^window\.SELORA = /,''))
    return res.json()
  }
  const step=async()=>{
    f.state.time+=10000
    await watcher.tick()
    return (await get('/api/official')).official
  }
  return {get,step,state:f.state,app}
}

test('正式入口启动立即探测，按 3 秒轮询，首次命中后只查曲线，关闭后停止',{timeout:8000},async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  const dir=temp(),f=fixture40(), {state}=f, queried=Promise.withResolvers()
  const app=start({CA:mint,DATA_DIR:dir.path,PORT:41259,PLATFORM_WALLET:key()},{...fast(),...f,
    fetch:async url=>{queried.resolve();return f.fetch(url)}})
  t.after(async()=>{await app.stop();dir.remove()})
  await once(app.server,'listening')
  await flush()
  assert.deepEqual(state.reads.map(r=>r.address),[mint])
  assert.deepEqual(state.reads[0].opts,{commitment:'confirmed',encoding:'base64',dataSlice:{offset:0,length:166}})
  assert.equal(state.queries.length,0)
  t.mock.timers.tick(2999); await flush()
  assert.equal(state.reads.length,1)
  state.mint=minted()
  t.mock.timers.tick(1); await flush()
  const cfg=await (await fetch('http://127.0.0.1:41259/config.js',{headers:{connection:'close'}})).text()
  assert.ok(cfg.includes(mint))
  await queried.promise; await flush()
  assert.deepEqual(state.queries,['https://api.dexscreener.com/tokens/v1/solana/'+mint])
  // 找到以后每三次调度才读一次行情：分三步走，每步之间让上一次调度收尾
  for (let i=0;i<3;i++) { t.mock.timers.tick(3000); await flush() }
  assert.deepEqual(state.reads.map(r=>r.address),[mint,mint,curve,curve])
  assert.equal(app.info().rpc.methods.getAccountInfo,4)
  await app.stop()
  t.mock.timers.tick(30000); await flush()
  assert.equal(state.reads.length,4)
})

test('未发行、收过 SOL、未初始化、持币账户均不公开 CA 和行情，发行后即使行情失败也置顶',async t=>{
  const {get,step,state,app}=await setup(t)
  const fake=Buffer.alloc(166); fake[45]=1; fake[165]=2
  for (state.mint of [null,account('1'.repeat(32),Buffer.alloc(0)),account(spl,Buffer.alloc(82)),account(token22,fake)]) {
    assert.equal(await step(),undefined)
    for (const path of ['/config.js','/api/official','/api/models','/api/markets','/api/search?q=SLR','/api/market/'+mint]) {
      const v=await get(path)
      assert.ok(!JSON.stringify(v).includes(mint))
      assert.ok(!v.ca && !v.official)
    }
  }
  assert.equal(state.queries.length,0)
  state.mint=minted(spl);state.pairs=null
  const blank=await step()
  assert.deepEqual(blank,{mint,name:'Selora',kind:'official',symbol:'SLR',venue:'pump.fun',priceUsd:null,
    priceSol:null,marketCapUsd:null,marketCapSol:null,volume24hUsd:null})
  assert.equal((await get('/config.js')).ca,mint)
  for(const path of ['/api/models','/api/markets']) {
    const {items,ca,official}=await get(path)
    assert.deepEqual(items,[]);assert.equal(ca,mint);assert.deepEqual(official,blank)
  }
  assert.equal(app.info().models,0)
  state.mint=null
  assert.deepEqual(await step(),blank)
  assert.equal(state.reads.filter(r=>r.address===mint).length,5)
  assert.equal(state.queries.length,1)
})

test('CA 环境变量也要等待官方 mint，曲线按 SOL 计价，美元汇率缺失和无效账户不虚构数字',async t=>{
  const CA=key(),{get,step,state}=await setup(t,{CA})
  assert.equal((await get('/config.js')).ca,null)
  state.mint=minted();state.curve=bonding()
  const m=await step()
  assert.equal((await get('/config.js')).ca,CA)
  assert.equal((await get('/api/official')).ca,CA)
  assert.equal(m.mint,mint)
  assert.deepEqual([m.priceSol,m.marketCapSol,m.priceUsd,m.marketCapUsd,m.volume24hUsd],[4e-8,40,null,null,null])
  const b=Buffer.from(state.curve.data[0],'base64'), {owner}=state.curve
  for (state.curve of [account(spl,b),account(owner,Buffer.alloc(115)),account(owner,b.fill(1,83))]) {
    assert.equal((await step()).priceSol,null)
  }
})

test('内盘读虚拟储备，毕业切换官方 PumpSwap，拒绝错误的币对和池，掉线后无旧价或假零',async t=>{
  const {step,state}=await setup(t,{SOL_USD:'100'})
  state.mint=minted();state.curve=bonding()
  state.pairs=[pair(),pair(true)]
  const m=await step()
  assert.deepEqual([m.priceUsd,m.marketCapUsd,m.volume24hUsd,m.venue],[0.000004,4000,12345,'pump.fun'])
  state.curve=bonding(true)
  const p=pair(true)
  state.pairs=[pair(),{...p,baseToken:{address:key()}},{...p,quoteToken:{address:key()}},{...p,pairAddress:key()},
    {...p,chainId:'other'},{...p,dexId:'raydium'}]
  const blank=await step()
  assert.deepEqual([blank.priceUsd,blank.volume24hUsd,blank.venue],[null,null,'PumpSwap'])
  assert.equal(state.queries.length,2)
  assert.equal(p.pairAddress,pool)
  state.pairs=[p];state.time+=30000
  const swap=await step()
  assert.deepEqual([swap.marketCapUsd,swap.volume24hUsd,swap.venue],[25000,99800,'PumpSwap'])
  state.pairs=null;state.time+=30000
  assert.deepEqual(await step(),blank)
  state.pairs=[{...p,volume:{h24:0}}];state.time+=30000
  assert.equal((await step()).volume24hUsd,0)
  assert.deepEqual(state.reads.map(r=>r.address),[mint,curve,curve])
})
