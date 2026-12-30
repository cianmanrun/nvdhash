import assert from 'node:assert/strict'
import {generateKeyPairSigner} from '@solana/kit'
import {findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS as token} from '@solana-program/token'
import * as dbc from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as amm from '@meteora-ag/cp-amm-sdk'
import template from '../../config.json' with {type:'json'}
import {expectedConfig} from '../config.mjs'
import {buy, sell, initialBuy, quote} from '../trade.mjs'

const [owner,mint,config] = await Promise.all([0,1,2].map(async () => (await generateKeyPairSigner()).address))
const settings = {...template, platformWallet:owner}, sol = settings.quote
const pool = await dbc.deriveDbcPoolAddress(sol, mint, config)
const [wsol] = await findAssociatedTokenPda({owner,mint:sol,tokenProgram:token})
const accounts = new Map()
const fetch = key => accounts.get(key) ?? null
const send = value => ({send:async () => value})
const rpc = {
  getAccountInfo:key => send({value:fetch(key)}),
  getMultipleAccounts:keys => send({value:keys.map(fetch)}),
  getMinimumBalanceForRentExemption:() => send(2039280n),
  getSlot:() => send(200n)
}
const account = (owner,bytes) => ({owner, executable:false, lamports:1n, space:BigInt(bytes.length),
  data:[Buffer.from(bytes).toString('base64'), 'base64']})
const args = {owner,mint,pool,config,rpc,settings,amount:1000000000n,slippageBps:37}
const close = ix => ix.programAddress === token && ix.data[0] === 9

for (const params of ['750000000','1700000000','8000000000']) {
  const cfg = expectedConfig(params, settings)
  const v = dbc.getVirtualPoolDecoder().decode(new Uint8Array(dbc.getVirtualPoolSize()))
  v.discriminator = dbc.VIRTUAL_POOL_DISCRIMINATOR
  const p = Object.assign(v.poolState, {baseMint:mint,config,sqrtPrice:cfg.sqrtStartPrice,
    baseVault:await dbc.deriveDbcTokenVaultAddress(pool,mint),quoteVault:await dbc.deriveDbcTokenVaultAddress(pool,sol)})
  const save = () => accounts.set(pool,account(settings.dbcProgram,dbc.getVirtualPoolEncoder().encode(v)))
  accounts.set(config,account(settings.dbcProgram,dbc.getPoolConfigEncoder().encode(cfg)))
  save()
  const first = await initialBuy({...args,params})
  const entry = await buy(args)
  assert.deepEqual(entry.quote, first.quote)
  assert.deepEqual(entry.instructions.map(i=>i.data),first.instructions.map(i=>i.data))
  assert.equal(entry.instructions.filter(close).length,1)
  const check = ({quote:q,instructions:ix}) => {
    const ref = dbc.swapQuote(v,cfg,q.side === 'sell',q.amountIn,args.slippageBps,false,p.activationPoint,false)
    assert.equal(q.amountOut,ref.outputAmount)
    assert.equal(q.minOut,ref.minimumAmountOut)
    assert.equal(q.fee,ref.tradingFee + ref.protocolFee)
    const swap = dbc.parseSwap2Instruction(ix.find(i=>i.programAddress===settings.dbcProgram))
    assert.equal(swap.data.params.amount0,q.amountIn)
    assert.equal(swap.data.params.amount1,q.minOut)
    return ref
  }
  const initial = check(entry)
  p.sqrtPrice = initial.nextSqrtPrice
  p.quoteReserve = initial.actualInputAmount
  save()
  check(await sell({...args, amount:initial.outputAmount/2n}))
  const last = await buy({...args,amount:cfg.migrationQuoteThreshold*2n})
  const graduated = check(last)
  assert.ok(last.quote.amountIn < cfg.migrationQuoteThreshold*2n)
  assert.ok(p.quoteReserve + graduated.actualInputAmount >= cfg.migrationQuoteThreshold)
  await assert.rejects(initialBuy({...args,params,amount:cfg.migrationQuoteThreshold}),/graduation/)
  await assert.rejects(quote({...args,side:'buy',slippageBps:10000}),/Slippage/)
  p.migrationProgress = 2
  save()
  await assert.rejects(buy(args),/migration/)
  p.migrationProgress = 3
  save()
  const address = await amm.derivePoolAddress(dbc.DAMM_V2_MIGRATION_FEE_ADDRESS[cfg.migrationFeeOption],mint,sol)
  const a = amm.getPoolDecoder().decode(new Uint8Array(amm.getPoolSize()))
  Object.assign(a,{discriminator:amm.POOL_DISCRIMINATOR,tokenAMint:mint,tokenBMint:sol,collectFeeMode:1,
    tokenAVault:await amm.deriveTokenVaultAddress(mint,address),tokenBVault:await amm.deriveTokenVaultAddress(sol,address),
    sqrtMinPrice:4295048016n,sqrtMaxPrice:79226673521066979257578248091n,sqrtPrice:cfg.migrationSqrtPrice,
    liquidity:(cfg.migrationQuoteThreshold<<128n)/(cfg.migrationSqrtPrice-4295048016n)})
  a.poolFees.protocolFeePercent = 20
  a.poolFees.baseFee.baseFeeInfo.data = amm.getPodAlignedFeeTimeSchedulerEncoder().encode({
    cliffFeeNumerator:cfg.poolFees.baseFee.cliffFeeNumerator,baseFeeMode:0,padding:new Uint8Array(5),
    numberOfPeriod:0,periodFrequency:0n,reductionFactor:0n})
  accounts.set(address,account(amm.CP_AMM_PROGRAM_ADDRESS,amm.getPoolEncoder().encode(a)))
  accounts.set(wsol,account(token,new Uint8Array(165)))
  for (const trade of [buy,sell]) {
    const {quote:q,instructions:ix} = await trade(args)
    const ref = amm.swapQuoteExactInput(a,200n,args.amount,args.slippageBps,trade===sell,false,6,9)
    assert.equal(q.pool,address)
    assert.equal(q.venue,'damm-v2')
    assert.equal(q.amountOut,ref.outputAmount)
    assert.equal(q.minOut,ref.minimumAmountOut)
    assert.equal(ix.filter(close).length,trade === sell ? 1 : 0)
    assert.ok(!ix.some(i=>close(i) && i.accounts[0].address===wsol))
    const swap = amm.parseSwapInstruction(ix.find(i=>i.programAddress===amm.CP_AMM_PROGRAM_ADDRESS))
    assert.equal(swap.data.params.amountIn,args.amount)
    assert.equal(swap.data.params.minimumAmountOut,q.minOut)
  }
  accounts.delete(wsol)
  console.log(params,'DBC / DAMM v2 OK')
}
