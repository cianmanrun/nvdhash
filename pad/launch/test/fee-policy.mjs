import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as a from '@meteora-ag/cp-amm-sdk'
import {createNoopSigner} from '@solana/kit'
import {findAssociatedTokenPda,getCreateAssociatedTokenInstruction,getSyncNativeInstruction,getTokenDecoder} from '@solana-program/token'
import {getTransferSolInstruction} from '@solana-program/system'
import {createLaunch} from '../index.mjs'
import {buildConfig,feePolicy} from '../config.mjs'
import {SPL,transaction} from '../common.mjs'
import {creator,platform,trader,keeper,certify,settings,machines,details} from './util.mjs'
import {start} from './vm.mjs'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const split=creatorPct=>({enabled:true,creatorPct,platformPct:100-creatorPct})
const charge=(feePct,creatorPct)=>({...split(creatorPct),feePct})
const params='750000000'
for (const rule of [
  {trading:split(-1)},{trading:split(50.5)},{trading:{...split(30),platformPct:69}},
  {migration:charge(0,1)},{migration:charge(100,0)},{migration:charge(1.5,50)},
  {migration:charge(5,101)},{migration:{...charge(2,20),platformPct:81}},
  {curveBps:24},{curveBps:1001},{trading:{enabled:'false'}}
]) assert.throws(()=>buildConfig(params,{...settings,fee:{...settings.fee,...rule}}))
for (const key of ['prepay','compute','api'])
  assert.equal(feePolicy({...settings.fee,[key]:{enabled:true}}).legacy,false)

const vm=await start(), rpc=vm.rpc
const read=async (address,decoder)=>decoder().decode(Buffer.from((await vm.get(address)).data[0],'base64'))
async function exercise(name,rules,early=false,supply=params) {
  const fee={...settings.fee,...rules}
  const opts={rpc,machines,settings:{...settings,fee}}
  const client=createLaunch(opts), card=await certify(supply,name)
  const {mint,config,pool,transactions}=await client.prepare({...details,card})
  const ctx={mint,config,pool}
  const submit=async (label,tx,signer)=>{
    const r=await vm.send(label,tx,signer)
    assert.ok(r.bytes<=1232)
    return {...r,events:client.events(r.x)}
  }
  const poolState=async ()=>(await read(pool,d.getVirtualPoolDecoder)).poolState
  await submit('config',transactions[0],creator)
  await submit('launch',transactions[1],creator)
  const proof=await client.verify(mint)
  assert.ok(proof.ok,JSON.stringify(proof.fields))
  const cfg=await read(config,d.getPoolConfigDecoder)
  const creatorPct=rules.trading?.creatorPct??38
  const migrationPct=rules.migration?.feePct??0
  const creatorMigrationPct=rules.migration?.creatorPct??0
  assert.equal(cfg.creatorTradingFeePercentage,creatorPct)
  assert.equal(cfg.creatorPermanentLockedLiquidityPercentage,creatorPct)
  assert.equal(cfg.partnerPermanentLockedLiquidityPercentage,100-creatorPct)
  assert.equal(cfg.migrationFeePercentage,migrationPct)
  assert.equal(cfg.creatorMigrationFeePercentage,creatorMigrationPct)
  for (const query of [client.creatorFees,client.platformFees])
    assert.equal((await query(mint,ctx)).migration.quote,0n)

  const trade=async amount=>{
    const order=await client.buy({...ctx,owner:trader.address,amount,slippageBps:50})
    const {events}=await submit('buy',order.transactions[0],trader)
    assert.equal(BigInt(events[0].protocolFee),BigInt(events[0].fee)/5n)
    return events
  }
  const [curve,graduated]=await trade(100000000000n)
  assert.equal(graduated.kind,'graduation')
  const s=await poolState(), net=BigInt(curve.fee)-BigInt(curve.protocolFee)
  assert.equal(s.creatorQuoteFee,net*BigInt(creatorPct)/100n)
  assert.equal(s.partnerQuoteFee,net-s.creatorQuoteFee)
  const withheld=cfg.migrationQuoteThreshold*BigInt(migrationPct)/100n
  const creatorAmount=withheld*BigInt(creatorMigrationPct)/100n
  const report={name,creatorPct,curveFee:curve.fee,protocol:curve.protocolFee,creator:s.creatorQuoteFee,
    platform:s.partnerQuoteFee,withheld,creatorMigration:creatorAmount,platformMigration:withheld-creatorAmount}
  async function claim(role,expected) {
    const [signer,query,withdraw]=role==='creator' ? [creator,client.creatorFees,client.claimCreator] :
      [platform,client.platformFees,client.claimPlatform]
    const fees=await query(mint,ctx), result=await withdraw(mint,ctx)
    assert.equal(fees.migration.quote,expected)
    assert.equal(result.quote,fees.dbc.quote+fees.damm.quote+expected)
    assert.equal(result.transactions.length,result.quote ? 1 : 0)
    if (!result.quote) return
    const {events,fee:network,debit,bytes,x}=await submit(role,result.transactions[0],signer)
    assert.equal(BigInt(network-debit),result.quote)
    assert.equal(events.reduce((n,e)=>n+BigInt(e.lamports),0n),result.quote)
    assert.ok(events.every(e=>e.recipient===signer.address && e.role===role))
    for (const e of events.filter(e=>e.kind==='fee' && role==='platform'))
      assert.equal(e.computeLamports,name==='legacy' ? String(BigInt(e.lamports)*4n/5n) : '0')
    const paid=events.filter(e=>e.kind==='migrationFee')
    assert.equal(paid.length,expected ? 1 : 0)
    if (expected) {
      const [event]=paid
      assert.deepEqual([event.config,event.pool,event.quoteVault,event.lamports],[config,pool,s.quoteVault,String(expected)])
      assert.ok((await poolState()).migrationFeeWithdrawStatus & (role==='creator'?2:4))
      const invalid=structuredClone(x), {accountKeys:keys,instructions}=invalid.transaction.message
      const close=instructions.findLast(i=>keys[i.programIdIndex]===SPL && keys[i.accounts[0]]===event.tokenQuoteAccount)
      close.accounts[1]=keys.indexOf(pool)
      assert.ok(!client.events(invalid).some(e=>e.kind==='migrationFee'))
      if(role==='platform') assert.ok(!client.events(invalid).some(e=>e.kind==='fee'))
      const failed=structuredClone(x)
      failed.meta.err={InstructionError:[1,1]}
      assert.deepEqual(client.events(failed),[])
    }
    assert.equal((await query(mint,ctx)).quote,0n)
    assert.deepEqual((await withdraw(mint,ctx)).transactions,[])
    report[role+'Claims']??=[]
    report[role+'Claims'].push({bytes,total:result.quote,dbc:fees.dbc.quote,damm:fees.damm.quote,migration:expected})
  }
  if (early) await claim('platform',withheld-creatorAmount)
  const migrated=await client.migrate(mint,{...ctx,payer:keeper.address})
  const receipt=await submit('migrate',migrated.transactions[0],keeper)
  const {dammPool,positions}=migrated
  assert.deepEqual(receipt.events[0].positions,positions)
  assert.equal(positions.length,creatorPct===100 || !creatorPct ? 1 : 2)
  const p=await poolState(), amm=await read(dammPool,a.getPoolDecoder)
  const protocol=(cfg.migrationQuoteThreshold-withheld)*20n/10000n
  assert.equal(p.protocolMigrationQuoteFeeAmount,protocol)
  assert.equal(amm.poolFees.protocolFeePercent,20)
  assert.equal(amm.tokenBAmount,cfg.migrationQuoteThreshold-withheld-protocol)
  let locked=0n
  for (const position of positions) {
    const lp=await read(position,a.getPositionDecoder)
    assert.equal(lp.unlockedLiquidity+lp.vestedLiquidity,0n)
    assert.ok(lp.permanentLockedLiquidity>0n)
    locked+=lp.permanentLockedLiquidity
  }
  assert.equal(locked,amm.liquidity)
  await vm.tick()
  const [external]=await trade(2000000000n)
  const left=BigInt(external.fee)-BigInt(external.protocolFee)
  const lpCreator=(await client.creatorFees(mint,ctx)).damm.quote
  const lpPlatform=(await client.platformFees(mint,ctx)).damm.quote
  for (const [amount,pct] of [[lpCreator,creatorPct],[lpPlatform,100-creatorPct]]) {
    const tail=left*BigInt(pct)/100n-amount
    assert.ok(tail===0n || tail===1n)
  }
  Object.assign(report,{protocolMigration:protocol,deposit:amm.tokenBAmount,positions:positions.length,
    migrationCost:receipt.debit,external:external.fee,externalProtocol:external.protocolFee})
  await claim('platform',early ? 0n : withheld-creatorAmount)
  await claim('creator',creatorAmount)
  console.log(JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v))
}
async function existingWsol(signer) {
  const owner=signer.address,payer=createNoopSigner(owner),mint=settings.quote
  const [ata]=await findAssociatedTokenPda({owner,mint,tokenProgram:SPL})
  const ix=[getCreateAssociatedTokenInstruction({payer,ata,owner,mint}),
    getTransferSolInstruction({source:payer,destination:ata,amount:20000000n}),getSyncNativeInstruction({account:ata})]
  await vm.send('WSOL',await transaction(owner,ix,rpc),signer)
  return ata
}
// 官方指令允许签名人指定任意 WSOL 账户。在同一个池中分别实测本人和第三方收款。
async function checkRecipients(target) {
  const fee={...settings.fee,migration:charge(2,20)}
  const client=createLaunch({rpc,machines,settings:{...settings,fee}})
  const {mint,config,pool,transactions}=await client.prepare({...details,card:await certify(params,'recipients')})
  for (const tx of transactions) await vm.send('prepare',tx,creator)
  const buy=await client.buy({mint,config,pool,owner:trader.address,amount:100000000000n,slippageBps:50})
  await vm.send('graduate',buy.transactions[0],trader)
  const {poolState:{quoteVault}}=await read(pool,d.getVirtualPoolDecoder)
  for (const [flag,signer,amount] of [[0,platform,1360000000n],[1,creator,340000000n]]) {
    const ix=d.getWithdrawMigrationFeeInstruction({config,virtualPool:pool,tokenQuoteAccount:target,quoteVault,
      quoteMint:settings.quote,sender:createNoopSigner(signer.address),tokenQuoteProgram:SPL,
      eventAuthority:await d.deriveDbcEventAuthority(),program:settings.dbcProgram,flag})
    const before=await read(target,getTokenDecoder)
    const {x}=await vm.send('withdraw',await transaction(signer.address,[ix],rpc),signer)
    const after=await read(target,getTokenDecoder)
    assert.equal(after.amount-before.amount,amount)
    assert.equal(after.owner,platform.address)
    assert.deepEqual(client.events(x),[])
    // LiteSVM 桥未输出 RPC postTokenBalances，用执行后真实读取的 token 账户补齐。
    x.meta.postTokenBalances=[{accountIndex:x.transaction.message.accountKeys.indexOf(target),
      owner:after.owner,mint:after.mint,uiTokenAmount:{amount:String(after.amount)}}]
    const decoded=client.events(x)
    assert.equal(decoded.length,flag===0 ? 1 : 0)
    if (!flag) assert.equal(decoded[0].lamports,String(amount))
  }
  console.log('WSOL recipient verified. Third-party destination excluded.')
}
try {
  await vm.fund([creator,platform,trader,keeper])
  await exercise('legacy',{})
  await exercise('equal',{trading:split(50)})
  await exercise('migration',{migration:charge(2,20)})
  await vm.tick()
  await vm.fund([trader])
  await exercise('combined',{trading:split(35),migration:charge(3,25)},true)
  await exercise('creator-only',{trading:split(100),migration:charge(1,0)})
  await exercise('platform-only',{trading:split(0),migration:charge(99,100)})
  await vm.tick()
  await vm.fund([trader])
  const wallets=[await existingWsol(creator),await existingWsol(platform)]
  await exercise('existing-wsol',{trading:split(60),migration:charge(2,0)},false,settings.genesis.params)
  for (const ata of wallets) assert.equal((await read(ata,getTokenDecoder)).amount,20000000n)
  await checkRecipients(wallets[1])
} finally {vm.close()}
