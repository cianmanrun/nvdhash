import test from 'node:test'
import assert from 'node:assert/strict'
import defaults from '../../config.json' with {type:'json'}
import data from './market39.json' with {type:'json'}
import {d} from './pool-fixture.mjs'
import {events} from '../../launch/events.mjs'
import {paid} from '../../launch/payment.mjs'
import {database,projection,json} from '../store.mjs'
import {platformConsole} from '../admin.mjs'
import {launchChain} from '../chain.mjs'

test('STEST 主网五笔成交、预付、平台与创作者待领金额一致，重放不重复记账',async t=>{
  const {accounts,txs,selora:s}=data, db=database()
  t.after(()=>db.close())
  const account=k=>accounts.value[accounts.keys.indexOf(k)]
  const bytes=k=>Buffer.from(account(k).data[0],'base64')
  const cfg=d.getPoolConfigDecoder().decode(bytes(s.config))
  const {poolState:pool}=d.getVirtualPoolDecoder().decode(bytes(s.pool))
  const config={...defaults,platformWallet:cfg.feeClaimer}, store=projection(db,config)
  const rpc=async(method,[keys])=>{
    assert.equal(method,'getMultipleAccounts')
    return {value:keys.map(account)}
  }
  let protocol=0n,creator=0n,platform=0n
  for(const x of txs) {
    const decoded=events(x,{settings:config})
    for(const e of decoded) {
      if(e.kind==='launch') {
        assert.ok(paid(x,pool.creator,cfg.feeClaimer,20000000,'selora:prepay:1'))
        e.prepay=s.ledger.items[0].details.prepay
        e.about=''
      } else if(e.kind==='trade') {
        const fee=BigInt(e.fee), share=(fee-fee/5n)*BigInt(cfg.creatorTradingFeePercentage)/100n
        assert.equal(BigInt(e.protocolFee),fee/5n)
        protocol+=fee/5n
        creator+=share
        platform+=fee-fee/5n-share
        e.usd=null
      }
    }
    const row={tx:x.transaction.signatures[0],slot:x.slot,at:x.blockTime,events:decoded,final:true}
    assert.ok(store.commit(row))
    assert.equal(store.commit(row),false)
  }
  const tape=db.prepare('SELECT time,side,sol,amount,trader,tx,usd AS priceUsd FROM trades ORDER BY id DESC').all()
  assert.deepEqual(tape.map(r=>({...r})),s.trades)
  assert.equal(tape.length,5)
  assert.deepEqual([protocol,creator,platform],[2021060n,3072010n,5012230n])
  assert.deepEqual([pool.protocolQuoteFee,pool.creatorQuoteFee,pool.partnerQuoteFee],[protocol,creator,platform])
  const admin=platformConsole({db,config,rpc}), revenue=await admin.revenue('')
  assert.deepEqual(revenue.errors,[])
  assert.deepEqual(revenue.totals,{curve:platform,pool:0n,graduation:0n,total:platform})
  assert.equal(db.prepare('SELECT count(*) n FROM ledger').get().n,1)
  assert.deepEqual(admin.ledger().totals,{prepay:20000000n,graduation:0n,income:20000000n,spent:0n,balance:20000000n,advance:0n})
  const chain=launchChain({config,rpc,db,connected:true,machines:()=>[]})
  const fees=await chain.creatorFees(s.mint,db.prepare('SELECT * FROM models WHERE mint=?').get(s.mint))
  assert.equal(fees.lamports,String(creator))
  assert.deepEqual(JSON.parse(json(fees)),s.creatorFees)
})
