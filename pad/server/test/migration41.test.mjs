import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {pad} from '../pad.mjs'
import {projection} from '../store.mjs'
import {fast,machine,temp,http} from './helpers.mjs'
import {a,d} from './pool-fixture.mjs'
import {start} from '../../launch/test/vm.mjs'
import {creator,platform,trader,keeper,details} from '../../launch/test/util.mjs'
import {transaction,SPL} from '../../launch/common.mjs'
import {prepare} from '../../launch/launch.mjs'
import {claimPlatform,migrate,platformFees} from '../../launch/fees.mjs'
import {buy,sell} from '../../launch/trade.mjs'
import {readBudget} from '../../launch/priority.mjs'
import defaults from '../../config.json' with {type:'json'}

const load=createRequire(new URL('../../launch/package.json',import.meta.url))
const kit=load('@solana/kit'), token=load('@solana-program/token')
const exe=new URL('../../launch/target/debug/launch-vm'+(process.platform==='win32'?'.exe':''),import.meta.url)
const opt={skip:existsSync(exe)?false:'Build the LiteSVM runner first.'}
const decode=s=>kit.getTransactionDecoder().decode(Buffer.from(s,'base64'))
const signature=x=>x.transaction.signatures[0]
const prices=[1000,2000,30000,90000].map((prioritizationFee,slot)=>({slot,prioritizationFee}))
const cost=12025250+15000+10500 // 两份永久仓位、三签和 350,000 CU 的 P75 优先费

async function graduate(t,{funded=true,drop=0,failSimulation=false,drain=false,legacy=false,lag}={}) {
  let vm,app,api
  const old=process.cwd(),dir=temp()
  t.after(async()=>{await api?.stop();vm?.close();dir.remove()})
  process.chdir(fileURLToPath(new URL('../../launch/',import.meta.url)))
  try {vm=await start()} finally {process.chdir(old)}
  await vm.fund([creator,platform,trader,...(funded?[keeper]:[])])
  const config=structuredClone(defaults)
  config.platformWallet=platform.address
  config.fee.prepay.fileBytes=1000000000
  const {pin,certificate}=machine(),machines=[pin]
  let now=Number(await vm.rpc('getBlockTime'))*1000
  const sent=[],simulations=[],receipts=[],failures=[]
  const rpc=async(method,args)=>{
    if(method==='getRecentPrioritizationFees') return prices
    if(method==='getBlockHeight') return Number(await vm.rpc('getSlot'))
    if(method==='isBlockhashValid') return {context:{slot:Number(await vm.rpc('getSlot'))},
      value:args[0]===(await vm.rpc('getLatestBlockhash')).value.blockhash}
    if(method==='getSignatureStatuses') return {context:{slot:Number(await vm.rpc('getSlot'))},value:args[0].map(id=>{
      const x=failures.find(x=>signature(x)===id)??vm.history.find(x=>signature(x)===id)
      return x?{confirmationStatus:'finalized',err:x.meta.err,slot:x.slot}:null
    })}
    if(method==='getTransaction') {
      if(lag?.id===args[0]) return null
      return failures.find(x=>signature(x)===args[0])??(await vm.rpc(method,args))??null
    }
    if(method==='getBalance' && legacy && args[1].minContextSlot) {
      const r=await vm.rpc(method,args)
      r.context.slot++
      return r
    }
    if(method==='simulateTransaction') {
      const result=await vm.rpc(method,args)
      if(failSimulation && !simulations.length) result.value={err:'BlockhashNotFound'}
      simulations.push({tx:decode(args[0]),...result.value})
      if(legacy) return {context:result.context,value:{err:null,accounts:[{lamports:result.value.postBalances[0]}]}}
      return result
    }
    if(method==='sendTransaction') {
      const tx=decode(args[0])
      sent.push(args[0])
      if(sent.length<=drop) return kit.getSignatureFromTransaction(tx)
      if(drain && sent.length===1) {
        const failed=await insufficientRent(vm,tx)
        failures.push(failed)
        return signature(failed)
      }
      // 不替后端补签。VM 直接校验原有三个签名。
      const receipt=await vm.send('auto',tx,kit.createNoopSigner(keeper.address))
      receipts.push(receipt)
      return signature(receipt.x)
    }
    return (await vm.rpc(method,args))??null
  }
  async function boot(timers=false) {
    await api?.stop()
    const source=timers?(method,args)=>['getProgramAccounts','getSignaturesForAddress'].includes(method)?[]:rpc(method,args):rpc
    api=pad({DATA_DIR:dir.path,MIGRATION_PAYER:keeper.address},{...fast(),now:()=>now,config:{...config,official:null},rpc:source,
      solUsd:()=>59,timers,status:async()=>null,machines,migrationSigner:keeper,ready:ctx=>{app=ctx}})
  }
  await boot()
  const card=certificate(creator.address,config.genesis.params,now/1000)
  const {mint,pool,config:address,transactions}=await prepare({...details,uri:'https://selora.test/m/test',initialBuySol:1,card},
    {settings:config,machines,rpc:vm.rpc})
  const context={mint,pool,config:address,rpc:vm.rpc,settings:config,owner:trader.address}
  const account=async(key,decoder)=>decoder().decode(Buffer.from((await vm.get(key)).data[0],'base64'))
  const model=()=>app.desk.one(mint)
  const ledger=()=>app.host.ledger(mint)
  const report=async()=>(await app.keeper.report()).items.find(r=>r.mint===mint)
  const tick=async(ms=5000)=>{now+=ms;await app.keeper.tick()}
  async function submit(label,tx,who) {
    const receipt=await vm.send(label,tx,who)
    await app.index.ingest(signature(receipt.x))
    return receipt
  }
  async function trade(side,amount) {
    const {instructions,quote}=await side({...context,amount})
    const input=String(Number(amount)/(side===buy?1e9:1e6))
    const shown=await app.desk.quote(mint,quote.side,input)
    assert.equal(shown.venue,quote.venue)
    assert.equal(quote.pool,model().pair)
    assert.equal(shown.amountOut,String(Number(quote.amountOut)/(side===buy?1e6:1e9)))
    await submit(quote.side,await transaction(trader.address,instructions,vm.rpc),trader)
    return quote
  }
  await vm.send('config',transactions[0],creator)
  await submit('launch',transactions[1],creator)
  assert.equal(model().verified,true)
  await tick()
  assert.equal(sent.length,0)
  await trade(buy,100000000000n)
  const {poolState}=await account(pool,d.getVirtualPoolDecoder)
  assert.equal(poolState.quoteReserve,85000000001n)
  assert.equal(model().curve.migrationPending,true)
  await assert.rejects(app.desk.quote(mint,'buy','2'))
  async function another() {
    await vm.tick()
    const card=certificate(creator.address,'750000000',now/1000)
    const r=await prepare({...details,card},{settings:config,machines,rpc:vm.rpc})
    await vm.send('config',r.transactions[0],creator)
    await submit('launch',r.transactions[1],creator)
    const {instructions}=await buy({...context,mint:r.mint,pool:r.pool,config:r.config,amount:100000000000n})
    await submit('graduate',await transaction(trader.address,instructions,vm.rpc),trader)
    return r.mint
  }
  return {vm,boot,context,model,ledger,report,tick,account,submit,trade,sent,simulations,receipts,failures,another,get app(){return app}}
}

// 已通过模拟后另一笔支出抢先落地。VM 对失败交易只抛出错误，用真实余额变化还原 RPC 费用字段。
async function insufficientRent(vm,tx) {
  const payer=keeper.address,balance=async()=>Number((await vm.get(payer)).lamports)
  const transfer=load('@solana-program/system').getTransferSolInstruction({
    source:kit.createNoopSigner(payer),destination:trader.address,amount:BigInt(await balance())-1000000n})
  await vm.send('spend',await transaction(payer,[transfer],vm.rpc),keeper)
  const before=await balance()
  let err
  try {await vm.send('failed',tx,kit.createNoopSigner(payer))} catch(e) {
    const match=/InstructionError\((\d+), Custom\((\d+)\)\)/.exec(e.message)
    if(!match) throw e
    err={InstructionError:[Number(match[1]),{Custom:Number(match[2])}]}
  }
  const after=await balance(), msg=kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  return {slot:Number(await vm.rpc('getSlot')),transaction:{signatures:[kit.getSignatureFromTransaction(tx)],
    message:{accountKeys:msg.staticAccounts}},meta:{err,preBalances:[before],postBalances:[after],fee:before-after}}
}

// 保持收款账户和支付租金方不变，只改变 DBC 提款指令的授权人。
async function checkAuthority({vm,context,account}) {
  const {pool,config}=context, {quoteVault}=(await account(pool,d.getVirtualPoolDecoder)).poolState
  const payer=kit.createNoopSigner(keeper.address),owner=platform.address,mint=defaults.quote
  const [ata]=await token.findAssociatedTokenPda({owner,mint,tokenProgram:SPL})
  const create=token.getCreateAssociatedTokenInstruction({payer,ata,owner,mint})
  async function simulate(key) {
    const ix=d.getWithdrawMigrationFeeInstruction({config,virtualPool:pool,tokenQuoteAccount:ata,quoteVault,quoteMint:mint,
      sender:kit.createNoopSigner(key.address),tokenQuoteProgram:SPL,eventAuthority:await d.deriveDbcEventAuthority(),
      program:defaults.dbcProgram,flag:0})
    const tx=await transaction(payer.address,[create,ix],vm.rpc,undefined,'claim')
    return (await vm.rpc('simulateTransaction',[kit.getBase64EncodedWireTransaction(tx)])).value.err
  }
  assert.equal(await simulate(platform),null)
  const error=await simulate(keeper)
  assert.equal(error,'InstructionError(3, Custom(6022))')
  return error
}

test('LiteSVM 第三方先迁移，代付钱包不支出且不能代领毕业费',opt,async t=>{
  const f=await graduate(t), {mint}=f.context
  const job=await migrate(mint,{...f.context,payer:trader.address})
  await f.vm.send('external',job.transactions[0],trader)
  t.diagnostic(await checkAuthority(f))
  await f.tick()
  assert.equal(f.model().pair,job.dammPool)
  await f.tick()
  assert.equal(f.sent.length,0)
  assert.equal(f.model().pair,job.dammPool)
  assert.deepEqual(f.model().positions,job.positions)
  const row=await f.report()
  assert.equal(row.status,'migrated')
  assert.deepEqual(row.expenses,[])
})

async function confirmed(f) {
  await f.tick()
  await f.tick()
  assert.equal(f.receipts.length,1)
  const [receipt]=f.receipts, row=await f.report()
  assert.equal(row.status,'migrated')
  assert.equal(row.expenses.length,1)
  const [expense]=row.expenses
  assert.equal(expense.status,'confirmed')
  assert.equal(expense.signature,signature(receipt.x))
  assert.equal(Number(expense.costLamports),receipt.debit)
  assert.equal(receipt.debit,cost)
  assert.equal(receipt.fee,25500)
  assert.equal(f.model().curve.migrationTx,expense.signature)
  assert.equal(f.model().curve.migrationPending,false)
  return receipt
}

test('LiteSVM 自动毕业，原签名重播，双仓永久锁定，外盘报价、成交、K 线和毕业费入账',opt,async t=>{
  const f=await graduate(t,{drop:1}), {vm,model,ledger,context,app}=f, {mint,pool}=context
  t.mock.timers.enable({apis:['setTimeout','Date']})
  await f.tick()
  assert.equal(f.sent.length,1)
  assert.equal(f.receipts.length,0)
  assert.ok(!JSON.stringify(await f.report()).includes(f.sent[0]))
  const wire=decode(f.sent[0]), [sim]=f.simulations
  assert.equal(sim.err,null)
  assert.deepEqual(wire.messageBytes,sim.tx.messageBytes)
  assert.equal(sim.preBalances[0]-sim.postBalances[0],cost)
  const msg=kit.getCompiledTransactionMessageDecoder().decode(wire.messageBytes)
  assert.deepEqual(readBudget(msg),{limit:350000,price:30000})
  assert.equal(msg.staticAccounts[0],keeper.address)
  assert.equal(msg.header.numSignerAccounts,3)
  assert.equal(msg.instructions.length,3)
  const keys=Array.from(msg.instructions[2].accountIndices,i=>msg.staticAccounts[i])
  assert.equal(keys[0],pool)
  assert.equal(keys[2],context.config)
  // 当前 DBC 只把迁移元数据 PDA 作为只读地址传入，不单独创建账户。
  const [metadata]=await kit.getProgramDerivedAddress({programAddress:defaults.dbcProgram,
    seeds:['damm_v2',kit.getAddressEncoder().encode(pool)]})
  assert.equal(keys[1],metadata)
  assert.equal(await vm.get(metadata),null)
  t.mock.timers.tick(3200)
  for(let i=0;i<100 && !f.receipts.length;i++) await wait(10)
  assert.deepEqual(f.sent,[f.sent[0],f.sent[0]])
  const receipt=await confirmed(f)
  assert.equal(await vm.get(metadata),null)
  assert.equal(model().venue,'DAMM v2')
  assert.equal(model().pair,keys[4])
  assert.deepEqual(model().positions,[keys[7],keys[10]])
  const amm=await f.account(model().pair,a.getPoolDecoder)
  const positions=await Promise.all(model().positions.map(address=>f.account(address,a.getPositionDecoder)))
  assert.equal(amm.tokenBAmount,80588500000n)
  assert.equal((await f.account(pool,d.getVirtualPoolDecoder)).poolState.protocolMigrationQuoteFeeAmount,161500000n)
  assert.deepEqual(positions.map(lp=>lp.permanentLockedLiquidity),[amm.liquidity*62n/100n,amm.liquidity*38n/100n])
  assert.ok(positions.every(lp=>!lp.unlockedLiquidity && !lp.vestedLiquidity))
  assert.equal(positions[0].permanentLockedLiquidity+positions[1].permanentLockedLiquidity,amm.liquidity)
  assert.equal(model().stale,false)
  const price=Number(model().priceSol),before=app.desk.candles(mint,'1m').items
  assert.ok(price>0)
  assert.equal(before.length,1)
  for(let i=0;i<30;i++) await vm.tick()
  const bought=await f.trade(buy,2000000000n)
  assert.equal(bought.venue,'damm-v2')
  await app.desk.refresh(true)
  assert.ok(Number(model().priceSol)>price)
  const sold=await f.trade(sell,bought.amountOut/2n)
  assert.equal(sold.venue,'damm-v2')
  const tape=app.desk.trades(mint,10).items, bars=app.desk.candles(mint,'1m').items
  assert.deepEqual(tape.map(x=>x.side),['sell','buy','buy','buy'])
  assert.equal(bars.length,2)
  assert.deepEqual(before[0],bars[0])
  assert.ok(Math.abs(bars[1][4]/Number(tape[0].priceUsd)-1)<1e-10)
  const prepay=defaults.fee.prepay.lamportsPerGbDay
  assert.equal(ledger().budget.lamports,String(prepay))
  const claim=await claimPlatform(mint,{...context,positions:model().positions})
  assert.equal(claim.migration.quote,4250000000n)
  const payout=await f.submit('claim',claim.transactions[0],platform)
  assert.equal(payout.fee-payout.debit,Number(claim.quote))
  await app.index.ingest(signature(payout.x))
  await app.index.settle()
  assert.equal((await platformFees(mint,context)).quote,0n)
  assert.equal(ledger().budget.lamports,String(prepay+4250000000))
  assert.deepEqual(ledger().items.filter(x=>x.kind==='migration').map(x=>x.lamports),['4250000000'])
  t.diagnostic(JSON.stringify({bytes:receipt.bytes,cu:receipt.cu,fee:receipt.fee,rent:receipt.debit-receipt.fee,
    cost:receipt.debit,bars:bars.length,claim:String(claim.quote),budget:ledger().budget.lamports}))
})

test('LiteSVM 首次投递未落地即重启，复用原字节，落地后重启不重复支付',opt,async t=>{
  const f=await graduate(t,{drop:1})
  await f.tick()
  assert.equal(f.sent.length,1)
  assert.equal(f.receipts.length,0)
  await f.boot()
  await f.tick()
  assert.deepEqual(f.sent,[f.sent[0],f.sent[0]])
  await f.boot()
  await confirmed(f)
  assert.equal(f.sent.length,2)
})

test('LiteSVM 代付余额不足，报告含免租额的精确缺口，补足后继续迁移',opt,async t=>{
  const f=await graduate(t,{funded:false})
  await f.tick()
  const report=await f.app.keeper.report(), row=await f.report()
  const needed=cost+Number(await f.vm.rpc('getMinimumBalanceForRentExemption',[0]))
  assert.equal(row.status,'insufficient')
  assert.equal(Number(report.balanceLamports),0)
  assert.equal(Number(row.shortfallLamports),needed)
  assert.equal(Number(report.shortfallLamports),needed)
  assert.equal(f.sent.length,0)
  assert.deepEqual(row.expenses,[])
  await f.vm.fund([keeper])
  await f.tick(120000)
  await confirmed(f)
  assert.equal(Number((await f.app.keeper.report()).shortfallLamports),0)
  t.diagnostic(JSON.stringify({shortfall:needed}))
})

test('LiteSVM 模拟失败不广播，已发送交易过期才改签，按签名分别记账',opt,async t=>{
  const f=await graduate(t,{drop:1,failSimulation:true})
  await assert.rejects(f.tick(),{code:'EXPIRED'})
  assert.equal(f.simulations.length,1)
  assert.equal(f.sent.length,0)
  assert.equal((await f.report()).status,'retrying')
  await f.tick(120000)
  assert.equal(f.sent.length,1)
  for(let i=0;i<51;i++) await f.vm.tick()
  for(let i=0;i<4;i++) await f.tick(120000)
  assert.equal(f.receipts.length,1)
  assert.equal(f.sent.length,2)
  assert.notEqual(f.sent[0],f.sent[1])
  const row=await f.report()
  assert.equal(row.status,'migrated')
  assert.equal(row.expenses.length,2)
  for(const [i,wire] of f.sent.entries()) {
    const tx=decode(wire),expense=row.expenses.find(e=>e.signature===kit.getSignatureFromTransaction(tx))
    assert.equal(expense.status,i?'confirmed':'expired')
    assert.equal(Number(expense.costLamports),i?cost:0)
    assert.deepEqual(f.simulations[i+1].tx.messageBytes,tx.messageBytes)
  }
})

test('LiteSVM 首次广播后第三方抢先迁移，停播并核对原签名到过期',opt,async t=>{
  const f=await graduate(t,{drop:1}), {mint}=f.context
  t.mock.timers.enable({apis:['setTimeout','Date']})
  await f.tick()
  const job=await migrate(mint,{...f.context,payer:trader.address})
  const paid=await f.vm.send('rival',job.transactions[0],trader)
  await f.tick()
  assert.equal(f.model().curve.migrationTx,signature(paid.x))
  assert.deepEqual(f.model().positions,job.positions)
  t.mock.timers.tick(3200)
  await wait(20)
  assert.equal(f.sent.length,1)
  assert.equal((await f.report()).expenses[0].status,'pending')
  for(let i=0;i<51;i++) await f.vm.tick()
  await f.tick(120000)
  const row=await f.report()
  assert.equal(row.status,'migrated')
  assert.equal(row.expenses.length,1)
  assert.equal(row.expenses[0].status,'expired')
  assert.equal(row.expenses[0].costLamports,0)
})

test('LiteSVM 模拟之后余额被占用，实际失败只扣网络费，补款后重新签发并分笔记账',opt,async t=>{
  const f=await graduate(t,{drain:true})
  await f.tick()
  assert.equal(f.failures.length,1)
  const [failed]=f.failures
  t.diagnostic(JSON.stringify(failed.meta))
  assert.deepEqual(failed.meta.err,{InstructionError:[2,{Custom:1}]})
  assert.equal(failed.meta.fee,25500)
  await f.tick()
  const first=(await f.report()).expenses[0]
  assert.equal(first.status,'failed')
  assert.equal(first.signature,signature(failed))
  assert.equal(first.costLamports,failed.meta.fee)
  assert.equal(first.feeLamports,failed.meta.fee)
  assert.equal(f.model().graduated,false)
  await f.vm.tick()
  await f.vm.fund([keeper])
  await f.tick(120000)
  await f.tick()
  const row=await f.report()
  assert.equal(f.receipts.length,1)
  assert.equal(row.status,'migrated')
  assert.equal(row.expenses.length,2)
  const second=row.expenses.find(e=>e.status==='confirmed')
  assert.notEqual(first.signature,second.signature)
  assert.equal(second.costLamports,cost)
})

test('LiteSVM 已定根明细迟到不占用其他池的代付额度，重启后补账一次',opt,async t=>{
  const lag={},f=await graduate(t,{lag,legacy:true})
  await Promise.all([f.tick(),f.tick(),f.tick()])
  assert.equal(f.sent.length,1)
  lag.id=signature(f.receipts[0].x)
  const next=await f.another()
  await f.tick()
  assert.equal(f.receipts.length,2)
  await f.tick()
  assert.ok(f.app.desk.one(next).graduated)
  assert.equal((await f.report()).expenses[0].costLamports,null)
  await f.boot()
  lag.id=null
  await f.tick()
  assert.equal(f.sent.length,2)
  const {items}=await f.app.keeper.report()
  assert.equal(items.length,2)
  for(const row of items) {
    assert.equal(row.status,'migrated')
    assert.deepEqual(row.expenses.map(e=>e.costLamports),[cost])
  }
  assert.equal(f.app.db.prepare('SELECT count(*) n FROM migration_expenses WHERE wire IS NOT NULL').get().n,0)
})

test('LiteSVM 无人浏览、末单事件漏扫时，后台定时任务从池快照发现毕业并自动迁移',opt,async t=>{
  const f=await graduate(t)
  const {mint,settings}=f.context
  projection(f.app.db,settings).rollback(signature(f.vm.history.at(-1)),Number(await f.vm.rpc('getBlockTime')))
  assert.equal(f.model().curve.migrationPending,false)
  t.mock.timers.enable({apis:['setInterval']})
  await f.boot(true)
  const until=async ok=>{
    for(let i=0;i<200 && !ok();i++) await wait(10)
    assert.ok(ok())
  }
  await until(()=>f.model().curve.migrationPending)
  assert.equal(f.sent.length,0)
  t.mock.timers.tick(3200)
  await until(()=>f.receipts.length===1)
  await wait(20)
  t.mock.timers.tick(3200)
  await until(()=>f.model().graduated && !f.model().stale)
  assert.equal(f.sent.length,1)
  assert.equal(f.model().venue,'DAMM v2')
  assert.equal(f.app.db.prepare("SELECT count(*) n FROM events WHERE mint=? AND kind='graduation'").get(mint).n,0)
})

test('代付公钥不符或误配为平台钱包均拒绝，后台告警需要授权且不暴露交易字节',async t=>{
  const dir=temp()
  t.after(()=>dir.remove())
  for(const user of [trader,platform,keeper]) {
    const app=await http(0,dir.path,{migrationSigner:user===platform?platform:keeper,rpc:async(method,[n])=>{
      if(method==='getBalance') return {value:10000000}
      if(method==='getRecentPrioritizationFees') return []
      if(method==='getMinimumBalanceForRentExemption') return (128+n)*2575
      throw Error(method)
    }},{MIGRATION_PAYER:user.address,PLATFORM_WALLET:platform.address})
    try {
      await app.call('admin/migrations',null,403)
      await app.call('migrations/prepare',{mint:creator.address,payer:user.address},409)
      assert.deepEqual((await app.call('migrations')).items,[])
      const c=await app.call('admin/challenge')
      const sig=await kit.signBytes(platform.keyPair.privateKey,Buffer.from(c.message))
      const headers={Authorization:'Selora '+c.nonce+'.'+Buffer.from(sig).toString('base64')}
      const res=await app.get('/api/admin/migrations',{headers})
      assert.equal(res.status,200)
      const report=await res.json()
      assert.doesNotMatch(JSON.stringify(report),/wire|secret|private|keyPair|transactions/i)
      if(user===keeper) {
        assert.equal(report.error,null)
        assert.equal(report.shortfallLamports,2376850)
      } else {
        assert.equal(report.error,'PAYER_UNAVAILABLE')
        await assert.rejects(app.keeper.tick(),{code:'PAYER_UNAVAILABLE'})
      }
    } finally {await app.close()}
  }
})
