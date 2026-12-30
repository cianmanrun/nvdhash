import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {existsSync} from 'node:fs'
import {http,image,key,machine,temp} from './helpers.mjs'
import {start} from '../../launch/test/vm.mjs'
import {transaction,MEMO} from '../../launch/common.mjs'
import {buy,sell} from '../../launch/trade.mjs'
import {claimPlatform,claimCreator,platformFees,creatorFees} from '../../launch/fees.mjs'
import {legacyFee} from '../../launch/test/legacy.mjs'
import {events} from '../../launch/events.mjs'
import {a,d} from './pool-fixture.mjs'
import {verify} from '../../launch/launch.mjs'
import {prepayment} from '../../launch/payment.mjs'
import {projection} from '../store.mjs'
import {manifestBytes} from '../../machine/client/wire.js'
import defaults from '../../config.json' with {type:'json'}

const load=createRequire(new URL('../../launch/package.json',import.meta.url))
const kit=load('@solana/kit')
const decode=s=>kit.getTransactionDecoder().decode(Buffer.from(s,'base64'))
const signature=x=>x.transaction.signatures[0]
const hash=x=>createHash('sha256').update(x).digest('hex')
const sign=async(signer,data)=>Buffer.from(await kit.signBytes(signer.keyPair.privateKey,Buffer.from(data))).toString('base64')
const exe=new URL('../../launch/target/debug/launch-vm'+(process.platform==='win32'?'.exe':''),import.meta.url)
const opt={skip:existsSync(exe)?false:'Build the LiteSVM runner first.'}
const rules={
  trading:{enabled:true,creatorPct:50,platformPct:50},
  migration:{enabled:true,feePct:2,creatorPct:20,platformPct:80},
  prepay:{enabled:true,days:1,lamportsPerGbDay:30000000,fileBytes:1000000001},
  compute:{enabled:true,minLamports:0},
  api:{enabled:true,lamportsPerCall:100000,computePct:70,creatorPct:15,platformPct:10,buybackPct:5}
}

async function exercise(t,policy,initialBuySol=1) {
  const current=policy===undefined
  if(current) policy=Object.fromEntries(Object.entries(defaults.fee).filter(([,rule])=>rule.enabled))
  const old=process.cwd(),tmp=temp()
  let vm,app
  process.chdir(fileURLToPath(new URL('../../launch/',import.meta.url)))
  try { vm=await start() } finally {process.chdir(old)}
  t.after(async()=>{await app?.close();vm.close();tmp.remove()})
  const [creator,platform,trader,keeper,signer]=await Promise.all(Array.from({length:5},()=>kit.generateKeyPairSigner()))
  await vm.fund([creator,platform,trader,keeper])
  let now=Number(await vm.rpc('getBlockTime'))*1000, finalized=true
  const pin={...machine().pin,publicKey:signer.address}, params=current?defaults.genesis.params:'750000000'
  const card={v:1,commitment:hash(key()),params,owner:creator.address,machine:pin.publicKey,at:now/1000}
  card.signature=await sign(signer,Buffer.from(hash(JSON.stringify(card)),'hex'))
  const fee=current?defaults.fee:{...legacyFee,...policy}, config={...defaults,fee,platformWallet:platform.address}
  const size=current?1000000000:1000000001
  let uploadProof,creatorPaid
  if(current || policy.prepay && policy.api) {
    if(!current) fee.prepay={...fee.prepay,fileBytes:0}
    const manifest={machine:signer.address,owner:creator.address,client:hash(key()),nonce:hash(key()),
      size,params,previous:'',expires:now/1000+3600}
    const sum=hash('offline upload transcript'),id=hash(manifestBytes(manifest))
    uploadProof={manifest,sum,accepted:await sign(signer,['selora','accepted','v1',id,sum,card.signature].join('/'))}
  }
  const rpc=async(method,args)=>{
    if(method==='getSignatureStatuses') return {value:args[0].map(tx=>{
      const item=vm.history.find(x=>signature(x)===tx)
      return item?{slot:item.slot,err:null,confirmationStatus:'finalized'}:null
    })}
    if(method==='getBlockHeight') return vm.rpc('getSlot')
    if(method==='getTransaction' && args[1].commitment==='finalized' && !finalized) return null
    if(method==='sendTransaction') {
      creatorPaid=await vm.send('claim',decode(args[0]),creator)
      return signature(creatorPaid.x)
    }
    return vm.rpc(method,args)
  }
  const deps={rpc,config,now:()=>now,solUsd:()=>59,machines:[pin],status:async()=>({
    machine:pin.publicKey,models:[card.commitment],calls24h:{[card.commitment]:17}
  })}
  const boot=(port=41247)=>http(port,tmp.path,deps,{MIGRATION_PAYER:keeper.address})
  app=await boot()
  const call=(...args)=>app.call(...args)
  const quoteUrl='launch/estimate?params='+params+'&commitment='+card.commitment+'&fileBytes='+size
  const estimate=await call(quoteUrl+'&initialBuySol='+initialBuySol)
  const {enabled,days,lamportsPerGbDay}=fee.prepay
  const prepay=enabled?Math.ceil(size/1e9)*days*lamportsPerGbDay:0
  assert.equal(estimate.prepayLamports,prepay)
  const data={card,image,name:current?defaults.genesis.name:'Selora',symbol:current?defaults.genesis.symbol:'SEL',initialBuySol,fileBytes:1,uploadProof}
  if(uploadProof) {
    const fake=structuredClone(data)
    fake.uploadProof.manifest.size=1000000
    assert.equal((await call('launch/prepare',fake,422)).error.code,'INVALID_UPLOAD_PROOF')
    assert.equal((await call('launch/prepare',{...data,uploadProof:undefined},422)).error.code,'SIZE_REQUIRED')
  }
  const r=await call('launch/prepare',data)
  const {mint,pool}=r
  const summary={bytes:r.transactions.map(s=>Buffer.from(s,'base64').length)}
  const receipt=({debit,fee,bytes})=>({debit,fee,bytes})
  const account=async (address,decoder)=>decoder().decode(Buffer.from((await vm.get(address)).data[0],'base64'))
  const vault=async address=>(await account(address,load('@solana-program/token').getTokenDecoder)).amount
  const curve=async ()=>(await account(pool,d.getVirtualPoolDecoder)).poolState
  const decodeEvents=tx=>events(tx.x,{settings:config})
  const tradeEvent=tx=>decodeEvents(tx).find(e=>e.kind==='trade')
  const tradeStep=(tx,event)=>({...receipt(tx),amountIn:event.amountIn,amountOut:event.amountOut,tradeFee:event.fee,protocol:event.protocolFee})
  const setup=await vm.send('create',decode(r.transactions[0]),creator)
  const launch=await vm.send('init',decode(r.transactions[1]),creator)
  assert.equal(setup.debit+launch.debit,estimate.totalLamports)
  const ledger=()=>call('ledger/'+mint)
  const args={mint,tx:signature(launch.x)}
  if(!initialBuySol) {
    assert.equal(estimate.totalLamports,18419525+prepay)
    assert.equal(estimate.requiredLamports,estimate.totalLamports)
    assert.equal(tradeEvent(launch),undefined)
    await call('launch/confirm',args)
    await app.index.settle()
    const {items,budget}=await ledger()
    assert.deepEqual(items.map(i=>[i.kind,i.tx,i.lamports]),[['prepay',args.tx,String(prepay)]])
    t.diagnostic(JSON.stringify({setup:receipt(setup),launch:receipt(launch),total:estimate.totalLamports,
      rent:estimate.rentLamports,metadata:estimate.metadataFeeLamports,network:estimate.networkLamports,prepay:budget.lamports}))
    return
  }
  assert.equal(estimate.totalLamports,1019175200+prepay)
  if(current) {
    assert.deepEqual(Object.keys(policy).sort(),['migration','prepay','trading'])
    assert.deepEqual([estimate.prepay.gb,estimate.prepay.days,estimate.prepay.lamportsPerGbDay],[1,days,lamportsPerGbDay])
    assert.equal((await call('launch/estimate?params='+params+'&fileBytes=1000000001')).prepayLamports,2*days*lamportsPerGbDay)
    const first=tradeEvent(launch), initial=await curve()
    assert.equal(BigInt(first.amountIn),initial.quoteReserve+BigInt(first.fee))
    assert.deepEqual([initial.quoteReserve,initial.creatorQuoteFee,initial.partnerQuoteFee,initial.protocolQuoteFee],
      [990000000n,3040000n,4960000n,2000000n])
    Object.assign(summary,{rent:estimate.rentLamports,temporary:estimate.temporaryRent,
      metadata:estimate.metadataFeeLamports,network:estimate.networkLamports,required:estimate.requiredLamports,
      staged:r.stagedWsol,setup:receipt(setup),launch:tradeStep(launch,first)})
  }
  if(policy.prepay) {
    const i=launch.x.transaction.message.accountKeys.indexOf(platform.address)
    assert.equal(launch.x.meta.postBalances[i]-launch.x.meta.preBalances[i],prepay)
    launch.x.meta.postBalances[i]--
    await call('launch/confirm',args,422)
    await call('model/'+mint,null,404)
    launch.x.meta.postBalances[i]++
    const fake=structuredClone(launch.x)
    fake.transaction.message.instructions.splice(4,1)
    const settings={...config,fee:{...fee,prepay:{...fee.prepay,fileBytes:size}}}
    assert.equal((await verify(mint,vm.rpc,{transaction:launch.x,settings,machines:[pin]})).ok,true)
    assert.equal((await verify(mint,vm.rpc,{transaction:fake,settings,machines:[pin]})).ok,false)
  }
  await call('launch/confirm',args)
  assert.equal((await ledger()).budget.lamports,String(prepay))
  if (policy.compute) {
    await app.host.tick()
    assert.equal(app.host.status(mint).endpoint,null)
    assert.equal((await call('payments/prepare',{mint,payer:trader.address,kind:'topup',lamports:'1'},409)).error.code,'PENDING')
  }
  await app.index.settle()
  await app.host.tick()
  const model=()=>call('model/'+mint)
  assert.equal((await model()).calls24h,17)
  const send=async order=>{
    const sent=await vm.send('payment',decode(order.transactions[0]),trader)
    assert.equal(sent.debit,Number(order.lamports)+sent.fee)
    const i=sent.x.transaction.message.accountKeys.indexOf(platform.address)
    assert.equal(sent.x.meta.postBalances[i]-sent.x.meta.preBalances[i],Number(order.lamports))
    return signature(sent.x)
  }
  const payer=trader.address
  let budget=prepay
  if(policy.compute) {
    if(prepay) {
      assert.ok((await model()).endpoint)
      now+=3600000
      await app.host.tick()
      budget-=52203390
      assert.equal((await ledger()).budget.lamports,String(budget))
    }
    assert.equal((await model()).endpoint,null)
    const order=await call('payments/prepare',{mint,payer,kind:'topup',lamports:'60000000'})
    const tx=await send(order)
    finalized=false
    await call('payments/confirm',{mint,tx},409)
    finalized=true
    await Promise.all([1,2].map(()=>call('payments/confirm',{mint,tx})))
    budget+=60000000
    assert.equal((await ledger()).budget.lamports,String(budget))
    assert.ok((await model()).endpoint)
    if(!policy.prepay) {
      const transfer=load('@solana-program/system').getTransferSolInstruction({source:kit.createNoopSigner(payer),
        destination:platform.address,amount:12345n})
      const manual=async target=>{
        const raw=await transaction(payer,[transfer,{programAddress:MEMO,data:Buffer.from('selora:topup:'+target)}],vm.rpc)
        return signature((await vm.send('manual topup',raw,trader)).x)
      }
      await call('payments/confirm',{mint,tx:await manual(key())},422)
      const payment=await manual(mint)
      await call('payments/confirm',{mint,tx:payment})
      budget+=12345
      assert.equal((await ledger()).budget.lamports,String(budget))
    }
  } else await call('payments/prepare',{mint,payer,kind:'topup',lamports:'1'},409)
  if(policy.api) {
    await call('payments/prepare',{mint,payer,kind:'api',quantity:1.1},422)
    const order=await call('payments/prepare',{mint,payer,kind:'api',quantity:2})
    const tx=await send(order)
    const text=['Selora API access v1',mint,tx].join('\n')
    const proof=await sign(trader,text)
    await call('payments/confirm',{mint,tx},403)
    await call('payments/confirm',{mint,tx,proof:await sign(creator,text)},403)
    assert.equal((await ledger()).budget.lamports,String(budget))
    const first=await call('payments/confirm',{mint,tx,proof})
    assert.deepEqual([first.computeLamports,first.creatorLamports,first.platformRevenueLamports,first.buybackLamports],
      ['140000','30000','20000','10000'])
    budget+=140000
    const {token}=first
    assert.ok(token && !(JSON.stringify(await ledger()).includes(token)))
    async function quota(path,data,status=200) {
      const res=await app.get('/api/quota/'+path,{method:'POST',body:JSON.stringify(data),
        headers:{'content-type':'application/json',authorization:'Bearer '+token}})
      assert.equal(res.status,status)
      return res.json()
    }
    await quota('verify',{mint:key()},403)
    assert.equal((await quota('verify',{mint})).remaining,2)
    const debit=async(requestId,who=signer,at=now/1000)=>({mint,requestId,machine:who.address,at,
      signature:await sign(who,['Selora API debit v1',mint,hash(token),requestId,at].join('\n'))})
    await quota('consume',await debit(key(),trader),403)
    await quota('consume',await debit(key(),signer,now/1000-61),403)
    const same=await debit(key())
    const outcomes=await Promise.all([1,2].map(()=>quota('consume',same)))
    assert.equal(outcomes.filter(x=>x.duplicate).length,1)
    assert.equal((await quota('verify',{mint})).remaining,1)
    await app.close()
    app=await boot(41249)
    assert.equal((await call('payments/confirm',{mint,tx,proof})).remaining,1)
    assert.equal((await quota('consume',await debit(key()))).remaining,0)
    await quota('consume',await debit(key()),409)
    assert.equal((await ledger()).budget.lamports,String(budget))
    assert.throws(()=>app.db.exec('DELETE FROM quota_uses'),/append only/)
    assert.throws(()=>app.db.exec('UPDATE payments SET credential=NULL'),/append only/)
  } else await call('payments/prepare',{mint,payer,kind:'api',quantity:1},409)
  if(policy.migration || policy.trading) {
    const context={mint,pool,config:r.config,rpc:vm.rpc,owner:payer,settings:config}
    const submit=async(label,tx,user)=>{
      const receipt=await vm.send(label,tx,user)
      await app.index.ingest(signature(receipt.x))
      return receipt
    }
    async function trade(amount,side=buy) {
      const {instructions,quote}=await side({...context,amount})
      const tx=await submit(quote.side,await transaction(payer,instructions,vm.rpc),trader)
      const event=tradeEvent(tx)
      for(const field of ['amountIn','amountOut','fee','protocolFee']) assert.equal(BigInt(event[field]),quote[field])
      const rent=tx.added.reduce((sum,a)=>sum+a.cost,0)
      assert.equal(BigInt(tx.debit-tx.fee-rent),side===buy?quote.amountIn:-quote.amountOut)
      if(current) summary[quote.venue==='dbc'?'graduate':quote.side]={...tradeStep(tx,event),rent}
      return quote
    }
    await app.keeper.tick()
    assert.equal((await call('migrations')).items.length,0)
    await trade(100000000000n)
    const finalCurve=await curve()
    if(current) {
      const s=finalCurve
      const fees=BigInt(summary.launch.tradeFee)+BigInt(summary.graduate.tradeFee)
      assert.equal(s.quoteReserve,85000000001n)
      assert.equal(BigInt(summary.launch.amountIn)+BigInt(summary.graduate.amountIn),s.quoteReserve+fees)
      assert.equal(s.partnerQuoteFee+s.creatorQuoteFee+s.protocolQuoteFee,fees)
      assert.equal(s.protocolQuoteFee,BigInt(summary.launch.protocol)+BigInt(summary.graduate.protocol))
      assert.equal(s.creatorQuoteFee,(fees-s.protocolQuoteFee)*38n/100n)
      summary.curve={reserve:s.quoteReserve,fees,creator:s.creatorQuoteFee,platform:s.partnerQuoteFee,protocol:s.protocolQuoteFee}
    }
    await app.keeper.tick()
    let [job]=(await call('migrations')).items
    assert.equal(job.payer,keeper.address)
    assert.equal(job.status,'awaiting_signature')
    assert.equal(decode(job.transactions[0]).signatures[keeper.address],null)
    await app.keeper.tick()
    assert.equal((await call('migrations')).items[0].transactions[0],job.transactions[0])
    if (policy.api) {
      for(let i=0;i<51;i++) await vm.tick()
      assert.equal((await call('migrations')).items.length,0)
      await app.keeper.tick()
      const fresh=(await call('migrations')).items[0]
      assert.notEqual(fresh.blockhash,job.blockhash)
      job=fresh
    }
    const migrated=await submit('migrate',decode(job.transactions[0]),keeper)
    assert.equal(migrated.debit,12047250)
    if(current) {
      const s=await curve(), amm=await account(job.dammPool,a.getPoolDecoder)
      const migration=(await platformFees(mint,{...context,positions:job.positions})).migration.quote
      assert.deepEqual([migration,s.protocolMigrationQuoteFeeAmount,amm.tokenBAmount],[4250000000n,161500000n,80588500000n])
      assert.equal(migration+s.protocolMigrationQuoteFeeAmount+amm.tokenBAmount,85000000000n)
      assert.equal(await vault(amm.tokenBVault),amm.tokenBAmount)
      assert.equal(await vault(amm.tokenAVault),amm.tokenAAmount)
      assert.equal(amm.poolFees.protocolFeePercent,20)
      const positions=await Promise.all(job.positions.map(address=>account(address,a.getPositionDecoder)))
      assert.deepEqual(positions.map(lp=>lp.permanentLockedLiquidity),[amm.liquidity*62n/100n,amm.liquidity*38n/100n])
      assert.ok(positions.every(lp=>lp.unlockedLiquidity+lp.vestedLiquidity===0n))
      assert.equal((await ledger()).budget.lamports,String(prepay))
      summary.migrate={...receipt(migrated),migration,protocol:s.protocolMigrationQuoteFeeAmount,deposit:amm.tokenBAmount,
        protocolBase:s.protocolMigrationBaseFeeAmount,depositBase:amm.tokenAAmount}
    }
    await vm.tick()
    await app.keeper.tick()
    assert.equal((await call('migrations')).items.length,0)
    const external=await trade(2000000000n)
    if(current) await trade(external.amountOut/2n,sell)
    const ctx={...context,positions:job.positions}
    const result=await claimPlatform(mint,ctx)
    const paid=await submit('platform',result.transactions[0],platform)
    assert.equal(paid.fee-paid.debit,Number(result.quote))
    const id=signature(paid.x)
    assert.equal(await app.chain.migrationMint(pool,r.config),mint)
    await app.index.ingest(id)
    const creatorClaim=await claimCreator(mint,ctx)
    const signed=await kit.signTransactionWithSigners([creator],creatorClaim.transactions[0])
    const {signature:creatorTx}=await call('send',{tx:kit.getBase64EncodedWireTransaction(signed)})
    await app.index.ingest(creatorTx)
    assert.equal(creatorPaid.fee-creatorPaid.debit,Number(creatorClaim.quote))
    if(current) {
      for(const [role,claim,tx,query] of [['creator',creatorClaim,creatorPaid,creatorFees],['platform',result,paid,platformFees]]) {
        assert.equal((await query(mint,ctx)).quote,0n)
        const transfer=decodeEvents(tx)
        assert.ok(transfer.every(e=>e.role===role && e.recipient===(role==='creator'?creator.address:platform.address)))
        assert.equal(transfer.reduce((sum,e)=>sum+BigInt(e.lamports),0n),claim.quote)
        summary[role]={...receipt(tx),gross:claim.quote,dbc:claim.dbc.quote,damm:claim.damm.quote,migration:claim.migration.quote}
      }
      const net=BigInt(summary.buy.tradeFee)-BigInt(summary.buy.protocol)+BigInt(summary.sell.tradeFee)-BigInt(summary.sell.protocol)
      const residue=net-creatorClaim.damm.quote-result.damm.quote
      assert.equal(residue,1n)
      const s=await curve(), amm=await account(job.dammPool,a.getPoolDecoder)
      const dbcVault=await vault(s.quoteVault), dammVault=await vault(amm.tokenBVault)
      const dbcSurplus=dbcVault-s.protocolQuoteFee-s.protocolMigrationQuoteFeeAmount
      const dammSurplus=dammVault-amm.tokenBAmount-BigInt(summary.buy.protocol)-BigInt(summary.sell.protocol)
      assert.equal(dbcSurplus,1n)
      assert.equal(dammSurplus,residue)
      summary.vaults={dbcVault,dbcSurplus,dammVault,dammSurplus}
    }
    const items=(await ledger()).items
    const receipts=items.filter(r=>r.kind==='trading')
    assert.equal(receipts.length,2)
    assert.ok(receipts.every(r=>r.tx===id && r.lamports==='0'))
    const income=receipts.reduce((a,r)=>a+BigInt(r.details.platformRevenueLamports),0n)
    assert.equal(income,result.dbc.quote+result.damm.quote)
    assert.equal((await call('creator/'+creator.address)).items[0].creatorFees.migration.quote,'0')
    assert.equal(result.migration.quote,current?4250000000n:policy.migration?1360000000n:0n)
    assert.equal(creatorClaim.migration.quote,!current && policy.migration?340000000n:0n)
    assert.equal((await ledger()).budget.lamports,String(budget+Number(result.migration.quote)))
    if(current) {
      assert.deepEqual(items.map(r=>r.tx),[signature(launch.x),id,id,id])
      assert.equal(items.find(r=>r.kind==='migration').lamports,'4250000000')
      summary.postClaim=(await ledger()).budget.lamports
    }
    projection(app.db,config).rollback(id,now/1000)
    assert.equal((await ledger()).budget.lamports,String(budget))
    await app.index.ingest(id)
    await app.index.settle()
    budget+=Number(result.migration.quote)
    Object.assign(summary,{platformTrading:String(income),migrationCredit:String(result.migration.quote),keeper:migrated.debit})
  }
  if(current) {
    const income=budget
    now+=3600000
    await app.host.tick()
    budget-=52203390
    assert.ok((await model()).endpoint)
    const {items,budget:state}=await ledger()
    assert.equal(items.at(-1).tx,null)
    assert.equal(state.incomeLamports,String(income))
    assert.equal(state.spentLamports,'52203390')
    assert.equal(state.advanceLamports,'0')
  }
  const end=await ledger()
  assert.equal(end.budget.lamports,String(budget))
  assert.equal(end.items.reduce((n,i)=>n+BigInt(i.lamports),0n),BigInt(budget))
  t.diagnostic(JSON.stringify({...summary,estimate:estimate.totalLamports,balance:budget,entries:end.items.map(i=>[i.kind,i.lamports])},
    (_,v)=>typeof v==='bigint'?String(v):v))
}

test('LiteSVM configured 1 GB launch without a first purchase',opt,t=>exercise(t,undefined,0))
test('LiteSVM configured launch, prepay, graduation, migration, both DAMM trades, claims and compute',opt,t=>exercise(t))
for(const name of ['prepay','compute','api','trading','migration'])
  test('LiteSVM only '+name,opt,t=>exercise(t,{[name]:rules[name]}))
test('LiteSVM combined fees, receipts, restart and quota settlement',opt,t=>exercise(t,rules))
test('GB billing uses the registered size and rejects invalid rates',()=>{
  const p={...rules.prepay,fileBytes:0,fileBytesByCommitment:{abc:2000000001}}
  const s={fee:{prepay:p}}
  assert.equal(prepayment(s,'abc',1).gb,3)
  assert.equal(prepayment(s,'def',1000000000).gb,1)
  assert.throws(()=>prepayment(s,'def'))
  p.days=0
  assert.throws(()=>prepayment(s,'abc'))
})
