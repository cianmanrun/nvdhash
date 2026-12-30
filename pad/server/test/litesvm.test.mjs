import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { start as vmStart } from '../../launch/test/vm.mjs'
import { buy, sell } from '../../launch/trade.mjs'
import { transaction } from '../../launch/common.mjs'
import { claimPlatform, migrate } from '../../launch/fees.mjs'
import { http, machine, image, temp } from './helpers.mjs'
import defaults from '../../config.json' with {type:'json'}
import {legacyFee} from '../../launch/test/legacy.mjs'

const kit = createRequire(new URL('../../launch/package.json',import.meta.url))('@solana/kit')
const exe = new URL('../../launch/target/debug/launch-vm'+(process.platform==='win32'?'.exe':''),import.meta.url)
const decode = s=>kit.getTransactionDecoder().decode(Buffer.from(s,'base64'))
test('LiteSVM 真实 DBC、DAMM v2、手续费与版本登记，网站取数及 SSE', { skip:existsSync(exe)?false:'Build the task 21 LiteSVM runner first.' },async t=>{
  const old=process.cwd()
  let vm
  process.chdir(fileURLToPath(new URL('../../launch/',import.meta.url)))
  try { vm=await vmStart() } finally { process.chdir(old) }
  const tmp=temp()
  let app
  t.after(async()=>{ await app?.close();vm.close();tmp.remove() })
  const [creator,platform,trader,keeper]=await Promise.all(Array.from({length:4},()=>kit.generateKeyPairSigner()))
  const {pin,certificate}=machine(), other=machine('http://127.0.0.1:41249').pin
  await vm.fund([creator,platform,trader,keeper])
  const params='750000000', card=certificate(creator.address,params), config={...defaults,fee:legacyFee,platformWallet:platform.address}
  let at=Number(await vm.rpc('getBlockTime'))*1000
  let active, creates=0, stops=0
  const provider = {
    async create({name,mint,size}) { assert.equal(size,'h200'); creates++; return active={ ...other,id:'test',name,mint,status:'running' } },
    async get() { return active },
    async stop() { stops++; return active={...active,status:'stopped',address:null} }
  }
  const fx=400
  const deps={config,now:()=>at,solUsd:()=>fx,machines:[pin,other],rpc:vm.rpc,provider,
    status:async p=>p===undefined || (p.publicKey===other.publicKey && active?.status!=='running') ? null :
      {machine:p.publicKey,models:[card.commitment],calls24h:{[card.commitment]:36}}}
  app=await http(41247,tmp.path,deps,{MACHINE_PROVIDER:'local'})
  const {call,get,index,desk}=app
  const estimate=await call('launch/estimate?params='+params+'&initialBuySol=1&creator='+creator.address)
  const request={name:'SeloraX1.0',symbol:'SX',about:'A local model.',card,initialBuySol:1,image}
  const prepared=await call('launch/prepare',request), {mint,pool}=prepared
  assert.equal(prepared.transactions.length,2)
  const meta=await (await get(new URL(prepared.uri).pathname)).json()
  assert.equal(meta.card.commitment,card.commitment)
  const configTx=await vm.send('config',decode(prepared.transactions[0]),creator)
  const init=await vm.send('launch',decode(prepared.transactions[1]),creator)
  const tx=init.x.transaction.signatures[0]
  assert.equal(estimate.totalLamports,configTx.debit+init.debit)
  const confirmed=await call('launch/confirm',{mint,tx})
  assert.equal(confirmed.model.about,request.about)
  assert.deepEqual(await call('launch/prepare',request),{mint,existing:true})
  await app.host.tick()
  assert.equal(JSON.parse(readFileSync(join(tmp.path,'mints.json')))[mint],card.commitment)
  await desk.refresh(true)
  const model=(await call('models')).items[0]
  assert.equal(model.budget.mode,'shared')
  assert.equal(model.mint,mint); assert.equal(model.calls24h,36)
  assert.ok(+model.priceSol>0);assert.equal(model.curve.graduated,false)
  assert.equal((await get(model.image)).headers.get('content-type'),'image/webp')
  const feed=await get('/api/live?a='+mint,{signal:AbortSignal.timeout(10000)})
  const reader=feed.body.getReader()
  await reader.read()
  const options={mint,pool,config:prepared.config,rpc:vm.rpc,owner:trader.address,settings:config}
  const submit=async(label,raw,signer)=>{
    const {x}=await vm.send(label,raw,signer)
    const id=x.transaction.signatures[0]
    assert.ok(await index.ingest(id));return id
  }
  async function trade(fn,amount) {
    const {instructions,quote}=await fn({...options,amount})
    await submit(quote.side,await transaction(trader.address,instructions,vm.rpc),trader)
    return quote
  }
  const first=await trade(buy,2000000000n)
  await trade(sell,first.amountOut/2n)
  await trade(buy,100000000000n)
  const migration=await migrate(mint,{...options,payer:keeper.address})
  await submit('migration',migration.transactions[0],keeper)
  await vm.tick()
  const second=await trade(buy,2000000000n)
  await trade(sell,second.amountOut/2n)
  await desk.refresh(true)
  const moved=await call('model/'+mint)
  assert.equal(moved.curve.graduated,true);assert.equal(moved.pair,migration.dammPool);assert.ok(+moved.priceSol>0)
  let stream=''
  while (!stream.includes('"add":')) {
    const r=await reader.read()
    if (r.done) break
    stream+=new TextDecoder().decode(r.value)
  }
  assert.match(stream,/event: markets/);assert.ok(stream.includes(migration.dammPool));assert.match(stream,/"graduated":true/)
  const pushed=stream.split('\n').filter(s=>s.startsWith('data: ')).flatMap(s=>JSON.parse(s.slice(6)))
  assert.equal(pushed.filter(p=>p.add>0).length,1)
  assert.equal(pushed.at(-1).stale,false)
  await reader.cancel()
  const dashboard=await call('creator/'+creator.address)
  assert.ok(+dashboard.items[0].creatorFees?.lamports>0)
  const claim=await claimPlatform(mint,{...options,positions:migration.positions})
  const feeTx=await submit('claim',claim.transactions[0],platform)
  await index.ingest(feeTx)
  const ledger=await call('ledger/'+mint)
  assert.ok(ledger.items.every(r=>r.tx===feeTx))
  assert.equal(ledger.items.reduce((n,r)=>n+BigInt(r.details.platformLamports),0n),claim.quote)
  assert.equal(BigInt(ledger.budget.lamports),[claim.dbc.quote,claim.damm.quote].reduce((n,x)=>n+x*4n/5n,0n))
  await app.host.tick()
  assert.equal(creates,1)
  assert.equal((await call('model/'+mint)).budget.mode,'dedicated')
  const rate=Math.ceil(defaults.machine.sizes.h200*1e9/fx)
  const hours=Math.max(defaults.machine.gpuMinHours,Math.floor(+ledger.budget.lamports/rate)-23)
  for (let i=0;i<hours;i++) {
    at+=3600000
    await app.host.tick()
  }
  const after=await call('ledger/'+mint)
  assert.equal(after.budget.mode,'shared')
  assert.equal(stops,1)
  assert.equal(after.budget.spentLamports,String(rate*hours))
  assert.equal(after.items.length,ledger.items.length+hours)
  assert.ok(+after.budget.lamports<24*rate && +after.budget.lamports>0)
  assert.equal((await call('ledger/'+mint+'?limit=2')).next,ledger.items[1].id)
  const next=certificate(creator.address,params)
  const version=await call('version/prepare',{mint,card:next})
  const update=await vm.send('version',decode(version.transactions[0]),creator)
  await call('version/confirm',{mint,signature:update.x.transaction.signatures[0]})
  assert.equal((await call('model/'+mint)).versions.length,2)
  assert.equal((await call('model/'+mint)).commitment,next.commitment)
  const tape=await call('trades/'+mint)
  assert.equal(tape.items.length,6)
  const bars=await call('candles/'+mint+'?tf=1m')
  assert.ok(bars.items.length>=1)
  t.diagnostic(JSON.stringify({launchBytes:prepared.transactions.map(s=>Buffer.from(s,'base64').length),estimate:estimate.totalLamports,
    trades:tape.items.length,bars:bars.items.length,creator:dashboard.items[0].creatorFees.lamports,platform:String(claim.quote),compute:ledger.budget.lamports,
    hours,remaining:after.budget.lamports}))
  await app.close()
  app=await http(41248,tmp.path,deps,{MACHINE_PROVIDER:'local',PUBLIC_ORIGIN:new URL(prepared.uri).origin})
  await app.host.tick()
  assert.deepEqual((await app.call('ledger/'+mint)).items,after.items)
  assert.equal(JSON.parse(readFileSync(join(tmp.path,'mints.json')))[mint],next.commitment)
  assert.equal((await app.call('model/'+mint)).versions.length,2)
  assert.equal((await app.call('trades/'+mint)).items.length,6)
  assert.equal((await app.get(new URL(prepared.uri).pathname)).status,200)
  const replay=temp()
  const rpc=async(method,args)=>{
    if(method!=='getProgramAccounts') return vm.rpc(method,args)
    assert.equal(args[0],defaults.dbcProgram)
    assert.equal(args[1].filters[1].memcmp.bytes,defaults.quote)
    assert.equal(args[1].filters[2].memcmp.bytes,platform.address)
    return [{pubkey:prepared.config}]
  }
  const rebuilt=await http(41249,replay.path,{...deps,rpc})
  try {
    await rebuilt.index.tick()
    await rebuilt.index.tick([mint])
    at+=500
    await rebuilt.index.tick([mint])
    const discovered=await rebuilt.call('model/'+mint)
    assert.equal(discovered.commitment,next.commitment)
    assert.equal(discovered.curve.pool,migration.dammPool)
    assert.equal(discovered.budget.lamports,ledger.budget.lamports)
    assert.equal((await rebuilt.call('trades/'+mint)).items.length,6)
  } finally { await rebuilt.close();replay.remove() }
  await browserAPI(t,app,mint)
})

async function browserAPI(t,app,mint) {
  const globals = {window:{SELORA:{draft:false}},location:{search:''},matchMedia:()=>({matches:false}),
    document:{baseURI:app.url+'/',documentElement:{classList:{toggle(){}}}},fetch:app.get}
  for (const [k,v] of Object.entries(globals)) {
    const desc=Object.getOwnPropertyDescriptor(globalThis,k)
    Object.defineProperty(globalThis,k,{value:v,configurable:true})
    t.after(()=>{if(desc) Object.defineProperty(globalThis,k,desc);else delete globalThis[k]})
  }
  const api=await import('../../../app/js/api.js')
  const list=await api.markets(), m=await api.detail(mint)
  assert.equal(list[0].address,mint)
  assert.equal((await api.market(mint)).mint,mint)
  assert.equal((await api.search('SX'))[0].mint,mint)
  assert.equal((await api.trades(mint)).length,6)
  for(const tf of api.frames) assert.equal((await api.candles(mint,tf)).items[0].length,6)
  const q=await api.quote(m,'buy','0.01')
  assert.ok(+q.amountOut>0 && +q.priceImpact>=0)
}
