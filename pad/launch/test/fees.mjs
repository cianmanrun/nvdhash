import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as k from '@solana/kit'
import * as dbc from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as amm from '@meteora-ag/cp-amm-sdk'
import * as token from '@solana-program/token'
import {expectedConfig} from '../config.mjs'
import {legacyFee} from './legacy.mjs'
import {creatorFees, platformFees, claimCreator, claimPlatform, migrate} from '../fees.mjs'

const addr = async () => (await k.generateKeyPairSigner()).address
const mint = await addr(), config = await addr(), creator = await addr(), platform = await addr()
const settings = {...JSON.parse(readFileSync(new URL('../../config.json', import.meta.url))),fee:legacyFee,platformWallet:platform}
const cfg = expectedConfig(750_000_000,settings), pool = await dbc.deriveDbcPoolAddress(cfg.quoteMint,mint,config)
const blank = decoder => decoder.decode(new Uint8Array(decoder.fixedSize))
const v = blank(dbc.getVirtualPoolDecoder()), s = v.poolState
Object.assign(s,{config,creator,baseMint:mint,baseVault:await addr(),quoteVault:await addr(),
  creatorQuoteFee:31n,partnerQuoteFee:47n})
const accounts = new Map()
function put(address,owner,encoder,value) {
  const data = [k.getBase64Decoder().decode(encoder.encode(value)),'base64']
  accounts.set(address,{owner,data,lamports:1n,executable:false})
}
const setPool = () => put(pool,dbc.DYNAMIC_BONDING_CURVE_PROGRAM_ID,dbc.getVirtualPoolEncoder(),v)
put(config,dbc.DYNAMIC_BONDING_CURVE_PROGRAM_ID,dbc.getPoolConfigEncoder(),cfg)
setPool()
const send = value => ({send:async () => value})
const rpc = {
  getMultipleAccounts:ids => send({value:ids.map(id => accounts.get(id) ?? null)}),
  getLatestBlockhash:() => send({value:{blockhash:mint,lastValidBlockHeight:200n}}),
  getMinimumBalanceForRentExemption:() => send(2039280n)
}
const opts = {pool,config,rpc,settings,payer:creator}
assert.equal((await creatorFees(mint,opts)).quote,31n)
assert.equal((await platformFees(mint,opts)).quote,47n)
await assert.rejects(migrate(mint,opts),/migration stage/)
Object.assign(s,{migrationProgress:2,quoteReserve:cfg.migrationQuoteThreshold})
setPool()
const {transactions:[migration],dammPool,positions} = await migrate(mint,opts)
const message = tx => k.decompileTransactionMessage(k.getCompiledTransactionMessageDecoder().decode(tx.messageBytes))
const ix = message(migration).instructions[2], keys = ix.accounts.map(a => a.address)
const state = {getPoolWithKind:async () => ({virtualPool:v}),getPoolConfig:async () => cfg}
const sdk = await new dbc.MigrationService({state,rpc}).migrateToDammV2({pool,payer:k.createNoopSigner(creator)})
assert.deepEqual(ix.data,sdk.instructions[0].data)
assert.equal(keys.length,sdk.instructions[0].accounts.length)
for (const [i,account] of sdk.instructions[0].accounts.entries()) {
  if (i<5 || i>10) assert.equal(keys[i],account.address)
  assert.equal(ix.accounts[i].role,account.role)
}
assert.equal(Object.values(migration.signatures).filter(Boolean).length,2)
assert.deepEqual(positions,[keys[7],keys[10]])
Object.assign(s,{migrationProgress:3,isMigrated:1})
setPool()
assert.deepEqual((await migrate(mint,opts)).transactions,[])
const a = blank(amm.getPoolDecoder())
Object.assign(a,{tokenAMint:mint,tokenBMint:cfg.quoteMint,tokenAVault:keys[15],tokenBVault:keys[16]})
put(dammPool,amm.CP_AMM_PROGRAM_ADDRESS,amm.getPoolEncoder(),a)
for (const [i,owner] of [platform,creator].entries()) {
  const lp = blank(amm.getPositionDecoder()), nftMint = keys[5+i*3]
  Object.assign(lp,{pool:dammPool,nftMint,permanentLockedLiquidity:1n,feeBPending:10n+BigInt(i)})
  put(positions[i],amm.CP_AMM_PROGRAM_ADDRESS,amm.getPositionEncoder(),lp)
  const nft = blank(token.getTokenDecoder())
  Object.assign(nft,{mint:nftMint,owner,amount:1n,state:1})
  put(await amm.derivePositionNftAccount(nftMint),dbc.getTokenProgram(1),token.getTokenEncoder(),nft)
}
const signature = 'test'
rpc.getSignaturesForAddress = id => {
  assert.equal(id,keys[1])
  return send([{signature,err:null}])
}
rpc.getTransaction = () => send({meta:{err:null}, transaction:{signatures:[signature],message:{
  header:{numRequiredSignatures:3},accountKeys:[ix.programAddress,...keys],
  instructions:[{programIdIndex:0,accounts:keys.map((_,i)=>i+1),data:k.getBase58Decoder().decode(ix.data)}]
}}})
assert.equal((await creatorFees(mint,opts)).quote,42n)
assert.equal((await platformFees(mint,opts)).quote,57n)
await assert.rejects(platformFees(mint,{...opts,positions:[...positions].reverse()}),/NFT/)
const sizes = [migration], ata = async (owner,mint) =>
  (await token.findAssociatedTokenPda({owner,mint,tokenProgram:token.TOKEN_PROGRAM_ADDRESS}))[0]
for (const [claim,owner] of [[claimCreator,creator],[claimPlatform,platform]]) {
  const base = await ata(owner,mint), wsol = await ata(owner,cfg.quoteMint)
  const {transactions:[tx],quote} = await claim(mint,{...opts,positions})
  assert.equal(quote,owner === creator ? 42n : 57n)
  const msg = message(tx)
  assert.equal(msg.feePayer.address,owner)
  assert.equal(Object.keys(tx.signatures).length,1)
  assert.equal(msg.instructions.length,8)
  const [createBase,createSol,dbcIx,ammIx,closeSol,closeBase] = msg.instructions.slice(2)
  assert.equal(token.parseCreateAssociatedTokenInstruction(createBase).accounts.ata.address,base)
  assert.equal(token.parseCreateAssociatedTokenInstruction(createSol).accounts.ata.address,wsol)
  assert.equal(dbcIx.programAddress,dbc.DYNAMIC_BONDING_CURVE_PROGRAM_ID)
  assert.equal(ammIx.programAddress,amm.CP_AMM_PROGRAM_ADDRESS)
  const parse = owner===creator ? dbc.parseClaimCreatorTradingFeeInstruction : dbc.parseClaimTradingFeeInstruction
  const fee = parse(dbcIx).accounts, lp = amm.parseClaimPositionFeeInstruction(ammIx).accounts
  assert.equal((fee.creator ?? fee.feeClaimer).address,owner)
  assert.equal(lp.signer.address,owner)
  assert.equal(lp.position.address,positions[Number(owner===creator)])
  for (const info of [fee,lp]) {
    assert.equal(info.tokenAAccount.address,base)
    assert.equal(info.tokenBAccount.address,wsol)
  }
  for (const [close,id] of [[closeSol,wsol],[closeBase,base]]) {
    const {accounts:a} = token.parseCloseAccountInstruction(close)
    assert.equal(a.account.address,id)
    assert.equal(a.destination.address,owner)
  }
  sizes.push(tx)
  for (const [id,m] of [[base,mint],[wsol,cfg.quoteMint]]) {
    const wallet = blank(token.getTokenDecoder())
    put(id,token.TOKEN_PROGRAM_ADDRESS,token.getTokenEncoder(),Object.assign(wallet,{mint:m,owner,amount:3n,state:1}))
  }
  const {transactions:[existing]} = await claim(mint,{...opts,positions})
  const again = message(existing).instructions.slice(2)
  assert.equal(again.length,5)
  assert.equal(again.some(i => i.accounts.some(x => x.address === wsol)),false)
  const temp = token.parseCloseAccountInstruction(again.at(-1)).accounts.account.address
  assert.notEqual(temp,base)
  assert.ok(existing.signatures[temp])
  assert.equal(amm.parseClaimPositionFeeInstruction(again[3]).accounts.tokenBAccount.address,temp)
  sizes.push(existing)
}
Object.assign(s,{migrationProgress:0,isMigrated:0,creatorQuoteFee:0n,partnerQuoteFee:0n})
setPool()
assert.deepEqual((await claimCreator(mint,opts)).transactions,[])
assert.deepEqual((await claimPlatform(mint,opts)).transactions,[])
console.log('fees OK',sizes.map(tx => k.getTransactionEncoder().encode(tx).length))
