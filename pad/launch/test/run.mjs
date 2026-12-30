import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {createNoopSigner} from '@solana/kit'
import {getTransferSolInstruction} from '@solana-program/system'
import {findAssociatedTokenPda,getTokenDecoder,getCreateAssociatedTokenInstruction,getSyncNativeInstruction} from '@solana-program/token'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as cp from '@meteora-ag/cp-amm-sdk'
import {prepare,verify,estimate} from '../launch.mjs'
import {buy,sell} from '../trade.mjs'
import {creatorFees,platformFees,claimCreator,claimPlatform,migrate} from '../fees.mjs'
import {transaction,SPL} from '../common.mjs'
import {events} from '../events.mjs'
import {createLaunch} from '../index.mjs'
import {rejectCases} from './reject.mjs'
import state from '../fixtures/state.json' with {type:'json'}
import {creator,platform,trader,keeper,certify,settings,machines,details} from './util.mjs'
import {start} from './vm.mjs'

const vm=await start(), rpc=vm.rpc
const raw=a=>Buffer.from(a.data[0],'base64')
const get=async (addr,decoder)=>decoder().decode(raw(await vm.get(addr)))
const fmt=x=>JSON.stringify(x,(_,v)=>typeof v==='bigint'?v.toString():v,2)
const report=[],extra=[]
async function exercise(params,mode='full') {
  const initialBuySol=['full','long','edge'].includes(mode)?1:0
  const card=await certify(params,params+mode+'v1')
  const opts={settings,machines,rpc}
  const data=mode==='long'?{...details,name:'X'.repeat(32),symbol:'X'.repeat(10)}:details
  const {transactions,mint,config,pool,initialQuote,stagedWsol}=await prepare({...data,card,initialBuySol},opts)
  if(mode==='long') assert.ok(stagedWsol)
  const ctx={...opts,pool,config}, receipt={params,mint,pool,config,steps:[]}
  const readPool=async()=>get(pool,d.getVirtualPoolDecoder)
  const inventory=async owner=>{
    const [ata]=await findAssociatedTokenPda({mint,owner,tokenProgram:SPL})
    const a=await vm.get(ata)
    return a?getTokenDecoder().decode(raw(a)).amount:0n
  }
  async function submit(label,tx,signer,quote) {
    const before=quote?await inventory(signer.address):0n
    const {x,added,...row}=await vm.send(label,tx,signer)
    const rent=added.reduce((n,a)=>n+(128+a.length)*state.rentLamportsPerByte,0)
    const decoded=events(x,opts)
    assert.ok(decoded.every(e=>e.mint===mint))
    assert.ok(row.bytes<=1232)
    const step={...row,rent,events:decoded}
    if(quote) {
      const delta=(await inventory(signer.address))-before, buy=quote.side==='buy'
      const sol=BigInt(row.debit-row.fee-rent)
      const actualIn=buy?sol:-delta, actualOut=buy?delta:-sol
      Object.assign(step,{quote,actualIn,actualOut})
      assert.equal(actualIn,quote.amountIn,label+' input')
      assert.equal(actualOut,quote.amountOut,label+' output')
    }
    receipt.steps.push(step)
    return x
  }
  await submit('config',transactions[0],creator)
  const init=await submit('launch',transactions[1],creator)
  const proof=await verify(mint,rpc,opts)
  if(!proof.ok) console.log('verify',proof.checks,Object.entries(proof.fields??{}).filter(([,v])=>!v))
  assert.ok(proof.ok)
  receipt.estimate=await estimate(params,{rpc,initialBuySol,settings})
  receipt.launchCost=receipt.steps[0].debit+receipt.steps[1].debit
  assert.equal(receipt.launchCost,receipt.estimate.totalLamports)
  assert.equal(receipt.steps[1].events[0].kind,'launch')
  assert.deepEqual(receipt.steps[1].events[0].card,card)
  if(mode==='full') receipt.negative=await rejectCases(mint,card,init,rpc)
  const cfg=await get(config,d.getPoolConfigDecoder)
  const check=(quote,reference)=>{
    const e=receipt.steps.at(-1).events.filter(x=>x.kind==='trade')
    assert.equal(e.length,1)
    const [trade]=e
    assert.equal(trade.pool,quote.pool)
    assert.equal(trade.side,quote.side)
    for(const key of ['amountIn','amountOut','fee','protocolFee']) assert.equal(BigInt(trade[key]),quote[key],key)
    assert.equal(reference.outputAmount,quote.amountOut)
    assert.equal(reference.minimumAmountOut,quote.minOut)
    assert.equal(reference.protocolFee,quote.protocolFee)
    receipt.steps.at(-1).sdkOut=reference.outputAmount
  }
  if(initialQuote) {
    const actualOut=await inventory(creator.address)
    assert.equal(actualOut,initialQuote.amountOut)
    const v=await readPool()
    Object.assign(v.poolState,{quoteReserve:0n,baseReserve:cfg.preMigrationTokenSupply,sqrtPrice:cfg.sqrtStartPrice,hasSwap:0})
    check(initialQuote,d.swapQuote(v,cfg,false,initialQuote.amountIn,50,false,v.poolState.activationPoint,false))
    Object.assign(receipt.steps[1],{quote:initialQuote,actualOut,actualIn:BigInt(receipt.launchCost-receipt.estimate.rentLamports-receipt.estimate.networkLamports-10000000)})
  }
  if(mode==='long') return extra.push({mode,...receipt})
  async function trade(label,side,amount) {
    const {instructions,quote}=await side({...ctx,mint,owner:trader.address,amount,slippageBps:37})
    const v=await readPool()
    const amm=quote.venue!=='dbc' && await get(quote.pool,cp.getPoolDecoder)
    const ref=!amm?
      d.swapQuote(v,cfg,side===sell,quote.amountIn,37,false,v.poolState.activationPoint,false):
      cp.swapQuoteExactInput(amm,await rpc(amm.activationType?'getBlockTime':'getSlot'),quote.amountIn,37,side===sell,false,6,9)
    await submit(label,await transaction(trader.address,instructions,rpc),trader,quote)
    check(quote,ref)
    return quote
  }
  if(mode==='full'||mode==='edge') {
    const first=await trade('buy',buy,2000000000n)
    await trade('sell',sell,first.amountOut/2n)
  }
  await trade('graduate',buy,100000000000n)
  const {poolState:s}=await readPool()
  receipt.curve={quoteReserve:s.quoteReserve,protocol:s.protocolQuoteFee,creator:s.creatorQuoteFee,partner:s.partnerQuoteFee,
    migrationBase:s.protocolMigrationBaseFeeAmount,migrationSol:s.protocolMigrationQuoteFeeAmount}
  assert.equal(s.migrationProgress,2)
  assert.equal(receipt.steps.at(-1).events.at(-1).kind,'graduation')
  assert.equal(s.creatorQuoteFee+s.partnerQuoteFee+s.protocolQuoteFee,receipt.steps.reduce((n,x)=>n+(x.quote?.fee??0n),0n))
  assert.ok(s.quoteReserve>=cfg.migrationQuoteThreshold)
  if(mode==='pure') return extra.push({mode,...receipt})
  const migration=await migrate(mint,{...ctx,payer:keeper.address})
  await submit('migrate',migration.transactions[0],keeper)
  const moved=receipt.steps.at(-1).events[0]
  assert.equal(moved.pool,migration.dammPool)
  assert.deepEqual(moved.positions,migration.positions)
  const migrated=(await readPool()).poolState
  receipt.curve.migrationBase=migrated.protocolMigrationBaseFeeAmount
  receipt.curve.migrationSol=migrated.protocolMigrationQuoteFeeAmount
  await vm.tick()
  const a=await get(migration.dammPool,cp.getPoolDecoder)
  receipt.liquidity=a.liquidity
  receipt.positions=await Promise.all(migration.positions.map(async address=>{
    const lp=await get(address,cp.getPositionDecoder)
    return {address,locked:lp.permanentLockedLiquidity,unlocked:lp.unlockedLiquidity,vested:lp.vestedLiquidity}
  }))
  assert.equal(a.liquidity,receipt.positions.reduce((n,p)=>n+p.locked,0n))
  assert.ok(receipt.positions.every(p=>!p.unlocked && !p.vested && p.locked>0n))
  assert.equal(a.collectFeeMode,1)
  assert.equal(a.poolFees.protocolFeePercent,20)
  if(process.env.TRACE) console.log('migrated',a.collectFeeMode,a.poolFees.protocolFeePercent,receipt.curve)
  const second=await trade('dammBuy',buy,2000000000n)
  await trade('dammSell',sell,second.amountOut/2n)
  for(const [label,signer,query,claim] of [['platform',platform,platformFees,claimPlatform],['creator',creator,creatorFees,claimCreator]]) {
    const fees=await query(mint,ctx)
    const result=await claim(mint,{...ctx,positions:migration.positions})
    receipt[label]={dbc:fees.dbc.quote,damm:fees.damm.quote,total:fees.quote}
    assert.equal(fees.quote,result.quote)
    await submit(label,result.transactions[0],signer)
    const step=receipt.steps.at(-1)
    assert.equal(step.events.length,2)
    assert.ok(step.events.every(e=>e.kind==='fee' && e.recipient===signer.address && e.role===label))
    assert.equal(step.events.reduce((n,e)=>n+BigInt(e.lamports),0n),fees.quote)
    assert.equal(BigInt(step.rent+step.fee-step.debit),fees.quote)
    assert.equal((await query(mint,ctx)).quote,0n)
  }
  const client=createLaunch({...ctx,mint})
  const version=await client.versionMemo(await certify(params,params+'v2'))
  await submit('version',version.transactions[0],creator)
  assert.equal(receipt.steps.at(-1).events[0].kind,'version')
  assert.equal(receipt.steps.at(-1).events[0].card.params,params)
  assert.ok((await client.verify(mint)).ok)
  assert.equal((await client.creatorFees(mint)).quote,0n)
  console.log(params,'verified',receipt.launchCost,'lamports, 6 SDK matches, both LP positions locked')
  if(mode==='edge') extra.push({mode,...receipt})
  else report.push(receipt)
}

try {
  await vm.fund([creator,trader,platform,keeper])
  for(const params of ['750000000','1700000000','8000000000']) await exercise(params)
  await vm.tick()
  await vm.fund([trader])
  for(const row of report) await exercise(row.params,'pure')
  await vm.tick()
  await vm.fund([trader])
  for(const params of ['1000000','1000000000000']) await exercise(params,'edge')
  await vm.tick()
  await vm.fund([trader])
  // 已有 WSOL 的买卖和领费也必须保持原有余额。
  const existing=[]
  for (const signer of [trader,platform]) {
    const payer=createNoopSigner(signer.address), mint=settings.quote, owner=signer.address
    const [ata]=await findAssociatedTokenPda({mint,owner,tokenProgram:SPL})
    const ix=[getCreateAssociatedTokenInstruction({payer,ata,owner,mint}),
      getTransferSolInstruction({source:payer,destination:ata,amount:20000000n}),getSyncNativeInstruction({account:ata})]
    await vm.send('WSOL',await transaction(owner,ix,rpc),signer)
    existing.push(ata)
  }
  for(const params of ['1','18446744073709']) await exercise(params,'edge')
  for(const ata of existing) assert.equal((await get(ata,getTokenDecoder)).amount,20000000n)
  await exercise('1000000000000','long')
  if(!process.argv.includes('--check')) {
    writeFileSync('test/results.json',fmt(report)+'\n')
    writeFileSync('test/extra.json',fmt(extra)+'\n')
    writeFileSync('test/history.json',fmt(vm.history)+'\n')
  }
} finally {vm.close()}
