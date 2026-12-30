import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import defaults from '../../config.json' with {type:'json'}
import { pad } from '../pad.mjs'
import { platformConsole } from '../admin.mjs'
import { clockAccount,clockKey,d } from './pool-fixture.mjs'
import { reference,replay39,selora } from './stest39.mjs'

const {mint}=selora, other='2'.repeat(43)
function fixture(t) {
  const f=replay39(), {rpc,now}=f.deps
  f.accounts.set(clockKey,clockAccount(reference.slot,Math.floor(now()/1000)))
  const account=f.accounts.get(selora.config)
  const {feeClaimer}=d.getPoolConfigDecoder().decode(Buffer.from(account.data[0],'base64'))
  const config={...defaults,official:null,platformWallet:feeClaimer,hidden:[mint,'3'.repeat(43)]}
  let service
  const api=pad({},{...f.deps,offline:true,config,ready:s=>{service=s}})
  t.after(()=>api.stop())
  const {db,desk}=service, store=f.seed(db)
  const admin=platformConsole({db,config,rpc})
  // 在内存里走实际路由，SSE 的每次写入都能同步断言，无需端口或等待。
  async function get(path) {
    const writes=[]
    const res=Object.assign(new EventEmitter(),{
      setHeader(){},writeHead(status){this.status=status},end(b){this.body=b},
      write(chunk){if (chunk.startsWith('event: markets')) writes.push(JSON.parse(chunk.split('data: ')[1])); return true}
    })
    await api.route({method:'GET',url:'/api/'+path,headers:{},socket:{remoteAddress:'127.0.0.1'}},res)
    assert.equal(res.status,200,path+' '+(res.status===200?'':res.body))
    return res.body?JSON.parse(res.body):writes
  }
  function addVisible() {
    const card=desk.one(mint).card
    store.commit({tx:'visible',slot:reference.slot,at:Math.floor(now()/1000),events:[{
      kind:'launch',mint:other,card:{...card,commitment:'a'.repeat(64)},name:'Visible',symbol:'SHOW',
      about:'',uri:'',pool:'other',config:'other'
    }]})
  }
  return {get,desk,admin,addVisible,accounts:f.accounts,api}
}

test('隐藏模型不进入目录、搜索和统计，按地址仍可查看成交、分钟线、账本及双向报价',async t=>{
  const {get,desk,addVisible,api}=fixture(t)
  await desk.refresh(true)
  assert.equal(api.info().models,0)
  for(const path of ['models','markets','search?q=stest','search?q='+mint]) assert.deepEqual((await get(path)).items,[])
  for(const path of ['model/','market/']) {
    const m=await get(path+mint)
    assert.equal(m.hidden,true)
    assert.equal(m.priceSol,selora.priceSol)
  }
  assert.equal((await get('trades/'+mint)).items.length,5)
  assert.equal((await get('candles/'+mint+'?tf=1m')).items.length,1)
  assert.equal((await get('ledger/'+mint)).items.length,1)
  for(const [side,amount] of [['buy','0.001'],['sell','10']]) {
    const q=await get('quote?mint='+mint+'&side='+side+'&amount='+amount)
    assert.equal(q.address,mint)
    assert.ok(+q.amountOut>0)
  }
  addVisible()
  assert.equal(api.info().models,1)
  for(const path of ['models','markets','search?q=SHOW']) assert.deepEqual((await get(path)).items.map(m=>m.mint),[other])
})

test('普通和指定地址的 SSE 均屏蔽成交、快照、回滚和移除，混合批次保留公开行',async t=>{
  const {get,desk,addVisible}=fixture(t)
  const feeds=[await get('live'),await get('live?a='+mint)]
  desk.notify([mint],{tx:selora.trades[0].tx})
  await desk.refresh(true)
  desk.notify([mint,'3'.repeat(43)],{rollback:true})
  for (const feed of feeds) assert.deepEqual(feed,[])
  addVisible()
  desk.notify([mint,other],{sampled:true})
  for (const feed of feeds) assert.deepEqual(feed.map(batch=>batch.map(m=>m.mint)),[[other]])
})

test('后台算力账、平台收入及读取失败行保留隐藏标识，原预付和待领金额不变',async t=>{
  const {admin,accounts}=fixture(t)
  const ledger=admin.ledger(), revenue=await admin.revenue('')
  assert.equal(ledger.items[0].hidden,true)
  assert.equal(ledger.totals.balance,20000000n)
  assert.equal(revenue.items[0].hidden,true)
  assert.equal(revenue.totals.total,5012230n)
  accounts.delete(selora.pool)
  const {errors}=await admin.revenue('')
  assert.equal(errors[0].mint,mint)
  assert.equal(errors[0].hidden,true)
})
