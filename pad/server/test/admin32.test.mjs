import test from 'node:test'
import assert from 'node:assert/strict'
import defaults from '../../config.json' with {type:'json'}
import {database} from '../store.mjs'
import {platformConsole} from '../admin.mjs'
import {key} from './helpers.mjs'
import {d,dbcAccount,dbcConfigAccount} from './pool-fixture.mjs'

test('各模型垫付分别累计，冲正抵原始入账，正余额不抵其他模型的欠款',t=>{
  const db=database(), config={...defaults,platformWallet:key()}
  t.after(()=>db.close())
  const admin=platformConsole({db,config})
  const [a,b,c]=[key(),key(),key()]
  for(const mint of [a,b,c]) db.prepare('INSERT INTO models(mint) VALUES(?)').run(mint)
  const record=db.prepare('INSERT INTO ledger(mint,kind,lamports,ref) VALUES(?,?,?,?)')
  record.run(a,'prepay',60000000,'a')
  record.run(a,'migration',4250000000,'b')
  record.run(a,'reversal',-4250000000,'b')
  record.run(a,'migration',4250000000,'b')
  record.run(a,'hour',-52203390,null)
  record.run(b,'prepay',60000000,'c')
  record.run(b,'hour',-156610170,'d')
  record.run(c,'hour',-52203390,'e')
  record.run(c,'prepay',60000000,'f')
  record.run(c,'reversal',-60000000,'f')
  const {items,totals}=admin.ledger()
  assert.equal(items.length,3)
  assert.equal(items.find(x=>x.mint===b).advance,96610170n)
  assert.equal(items.find(x=>x.mint===c).prepay,0n)
  assert.deepEqual(totals,{balance:4108983050n,spent:261016950n,prepay:120000000n,graduation:4250000000n,
    income:4370000000n,advance:148813560n})
})

test('收入分页按 mint 排序且不重复，缺池保留报错行，未迁移可显示毕业款',async t=>{
  const db=database(), config={...defaults,platformWallet:key()}, accounts=new Map(), ids=[]
  t.after(()=>db.close())
  const rpc=async(method,[keys])=>{
    assert.equal(method,'getMultipleAccounts')
    return {value:keys.map(k=>accounts.get(k)??null)}
  }
  const admin=platformConsole({db,config,rpc})
  for(let i=0;i<10;i++) {
    const mint=key(), address=key(), pool=await d.deriveDbcPoolAddress(config.quote,mint,address)
    db.prepare('INSERT INTO models(mint,dbc,config) VALUES(?,?,?)').run(mint,pool,address)
    ids.push(mint)
    if(i===2) continue
    const opts={mint,creator:key(),config:address,settings:config}
    accounts.set(address,dbcConfigAccount(opts))
    accounts.set(pool,dbcAccount({...opts,state:{partnerQuoteFee:BigInt(i+1),
      ...(i===0 && {quoteReserve:85000000000n,migrationProgress:2})}}))
  }
  const a=await admin.revenue(''),b=await admin.revenue(a.next)
  assert.ok(a.next)
  assert.equal(b.next,null)
  assert.deepEqual([...a.errors,...b.errors].map(r=>r.mint),[ids[2]])
  const rows=[...a.items,...b.items]
  assert.deepEqual(rows.map(r=>r.mint),ids.filter((_,i)=>i!==2).sort())
  assert.equal(rows.find(r=>r.mint===ids[0]).graduation,4250000000n)
  assert.equal(a.totals.total+b.totals.total,4250000052n)
})
