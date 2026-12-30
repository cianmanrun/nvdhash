import {
  createNoopSigner, fetchEncodedAccounts, generateKeyPairSigner, getAddressEncoder,
  getCompiledTransactionMessageDecoder, getCompiledTransactionMessageEncoder, getProgramDerivedAddress, isAddress, isNone
} from '@solana/kit'
import {findAssociatedTokenPda,getMintDecoder} from '@solana-program/token'
import {
  DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS as DBC, NATIVE_MINT, VIRTUAL_POOL_DISCRIMINATOR,
  deriveDbcEventAuthority, deriveDbcPoolAddress, getCreateConfigInstruction, getQuoteFromInputAmount,
  getInitializeVirtualPoolWithSplTokenInstructionAsync, getInitializeVirtualPoolWithSplTokenInstructionDataDecoder,
  getVirtualPoolDecoder, getPoolConfigDecoder, getPoolConfigSize, getVirtualPoolSize
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import defaults from '../config.json' with {type:'json'}
import {buildConfig,matchConfig} from './config.mjs'
import {checkCard,normalize,memo,compactMemo,parseMemo} from './card.mjs'
import {priorityFee,launchPrice,unitPrice} from './priority.mjs'
import {asRpc,birth,findBirth,prefix,SPL,transaction} from './common.mjs'
import {initialBuy} from './trade.mjs'
import {prepayment,prepayInstructions,paid} from './payment.mjs'

const MPL='metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
const valid = obj=>Object.values(obj).every(Boolean)
const fees=(amount,price)=>{
  const priorityLamports=priorityFee('setup',price)+priorityFee(amount?'initial':'launch',price)
  return {microLamportsPerCu:price,priorityLamports,networkLamports:20000+priorityLamports}
}
const template = opts=>opts.settings??(opts.config?.dbcProgram?opts.config:defaults)
function configured(s) {
  return s.dbcProgram===DBC && s.quote===NATIVE_MINT && s.decimals===6 &&
    !!s.platformWallet && isAddress(s.platformWallet) && s.platformWallet!=='11111111111111111111111111111111'
}
function purchase(value=0) {
  const str=typeof value==='number' && +value.toFixed(9)===value ? value.toFixed(9) : String(value)
  if (!/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(str)) throw RangeError('The initial purchase amount is invalid.')
  const [sol,part='']=str.split('.')
  return BigInt(sol+part.padEnd(9,'0'))
}
async function validate(card,settings,machines) {
  if(!configured(settings)) throw Error('The platform wallet and SOL launch configuration are required.')
  if(!valid(await checkCard(card,machines??settings.machines)))
    throw Error('A valid certificate from a registered machine is required.')
}

export async function prepare(input,options={}) {
  const opts={...input,...options}, settings=template(opts), card=normalize(input.card)
  const {name,symbol,uri,creator,initialBuySol,slippageBps=50}=input
  await validate(card,settings,opts.machines)
  if (creator!==card.owner) throw Error('The creator must match the certificate owner.')
  for(const [value,max] of [[name,32],[symbol,10],[uri,200]]) {
    if(typeof value!=='string'||!value.trim()||/[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(value)||new TextEncoder().encode(value).length>max)
      throw Error('The metadata exceeds the SPL Token metadata limits or contains invalid characters.')
  }
  const rpc=asRpc(opts.rpc), payer=createNoopSigner(creator), amount=purchase(initialBuySol)
  const configParameters=buildConfig(card.params,settings)
  const [configKey,mintKey,eventAuthority]=await Promise.all([generateKeyPairSigner(),options.mintKey??generateKeyPairSigner(),deriveDbcEventAuthority()])
  const config=configKey.address,mint=mintKey.address, pool=await deriveDbcPoolAddress(NATIVE_MINT,mint,config)
  const addr=getAddressEncoder()
  const [mintMetadata]=await getProgramDerivedAddress({programAddress:MPL,seeds:['metadata',addr.encode(MPL),addr.encode(mint)]})
  const shared={payer,eventAuthority,program:DBC,quoteMint:NATIVE_MINT}
  const create=getCreateConfigInstruction({...shared,config:configKey,configParameters,
    feeClaimer:settings.platformWallet,leftoverReceiver:settings.platformWallet})
  const init=await getInitializeVirtualPoolWithSplTokenInstructionAsync({...shared,config,pool,
    creator:payer,baseMint:mintKey,mintMetadata,tokenQuoteProgram:SPL,params:{name,symbol,uri}})
  const first=amount ? await initialBuy({rpc,mint,pool,config,owner:creator,amount,settings,params:card.params,slippageBps}) : null
  const price=await launchPrice(rpc), block=(await rpc.getLatestBlockhash({commitment:'confirmed'}).send()).value
  const build=(ix,kind=first?'initial':'launch')=>transaction(creator,ix,rpc,block,kind,price)
  const prepay=prepayment(settings,card.commitment)
  const payment=prepayInstructions(prepay,payer,settings.platformWallet)
  const open=[init,memo(card),...payment], setup=[create]
  let launch
  try { launch=await build([...open,...(first?.instructions??[])]) }
  catch(e) {
    if(e.code!=='TX_SIZE') throw e
    // 长元数据时只前移创作者自有 WSOL 的备款。建池、出生证与成交必须保持原子性。
    let buy=[]
    if(first) {
      const ix=first.instructions, swap=ix.findIndex(i=>i.programAddress===DBC)
      setup.push(...ix.slice(1,swap))
      buy=[ix[0],...ix.slice(swap)]
      try { launch=await build([...open,...buy]) }
      catch(e) { if(e.code!=='TX_SIZE') throw e }
    }
    if(!launch) launch=await build([init,compactMemo(card,prepay.gb),...payment.slice(0,1),...buy])
  }
  return {mint,config,pool,transactions:[await build(setup,'setup'),launch],initialQuote:first?.quote,prepayLamports:prepay.lamports,
    ...fees(amount,price),
    stagedWsol:setup.length>1,blockhash:block.blockhash,lastValidBlockHeight:block.lastValidBlockHeight}
}

export async function verify(mint,rpc,opts={}) {
  const settings=template(opts), checks={settings:configured(settings),birth:false}
  const fail=()=>({ok:false,checks})
  if (typeof mint!=='string' || !isAddress(mint)) return fail()
  rpc=asRpc(rpc)
  const b=opts.transaction?birth(mint,opts.transaction):await findBirth(mint,rpc,opts.signature)
  if(!b) return fail()
  const {config,pool,creator,signers}=b
  checks.birth=b.quote===NATIVE_MINT && signers.includes(creator) && signers.includes(mint) &&
    pool===await deriveDbcPoolAddress(NATIVE_MINT,mint,config)
  const memos=b.outer.map(parseMemo).filter(Boolean), card=memos[0]?.card
  checks.memo=memos.length===1 && !memos[0].mint && card.owner===creator
  Object.assign(checks,await checkCard(card,opts.machines??settings.machines))
  if(!checks.card || !checks.settings) return fail()
  if(settings.fee.prepay?.enabled) {
    let cost
    try { cost=prepayment(settings,card.commitment) } catch { return fail() }
    checks.prepayment=paid(opts.transaction??await rpc.getTransaction(b.signature,{encoding:'json',commitment:'confirmed',maxSupportedTransactionVersion:1}).send(),
      creator,settings.platformWallet,cost.lamports,cost.memo)
    if(!checks.prepayment) return fail()
  }
  const [m,p,c]=await fetchEncodedAccounts(rpc,[mint,pool,config],{commitment:'confirmed'})
  checks.accounts=m.exists && m.programAddress===SPL && m.data.length===82 && p.exists && p.programAddress===DBC &&
    p.data.length===getVirtualPoolSize() && prefix(p.data,VIRTUAL_POOL_DISCRIMINATOR) &&
    c.exists && c.programAddress===DBC && c.data.length===getPoolConfigSize()
  if(!checks.accounts) return fail()
  const token=getMintDecoder().decode(m.data), state=getVirtualPoolDecoder().decode(p.data).poolState
  checks.pool=state.config===config && state.baseMint===mint && state.creator===creator && state.poolType===0
  checks.supply=token.supply===BigInt(card.params)*1000000n
  checks.decimals=token.isInitialized && token.decimals===settings.decimals
  checks.mintAuthority=isNone(token.mintAuthority)
  checks.freezeAuthority=isNone(token.freezeAuthority)
  const fields=matchConfig(getPoolConfigDecoder().decode(c.data),card.params,settings)
  checks.config=valid(fields)
  const metadata=getInitializeVirtualPoolWithSplTokenInstructionDataDecoder().decode(b.data).params
  return {ok:valid(checks),checks,fields,card,mint,creator,pool,config,...metadata,signature:b.signature}
}

export async function versionMemo(input,options={}) {
  const card=normalize(input), opts=typeof options==='string'?{mint:options}:options
  const {mint,rpc}=opts
  if (!mint || !isAddress(mint)) throw Error('The original mint is required for a model update.')
  await validate(card,template(opts),opts.machines)
  const proof=await verify(mint,rpc,opts)
  if(!proof.ok || proof.creator!==card.owner || proof.card.params!==card.params || proof.card.commitment===card.commitment)
    throw Error('The new certificate must match the original owner and supply and contain a new commitment.')
  // 让 getSignaturesForAddress(mint) 也能发现更新。mint 只出现在只读地址表，不传给 Memo 程序。
  const reader=asRpc(rpc), price=await unitPrice(reader)
  const block=(await reader.getLatestBlockhash({commitment:'confirmed'}).send()).value
  const tx=await transaction(card.owner,[memo(card,mint)],rpc,block,'version',price)
  const message=getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  message.staticAccounts.push(mint)
  message.header.numReadonlyNonSignerAccounts++
  const {blockhash,lastValidBlockHeight}=block
  return {mint,blockhash,lastValidBlockHeight,transactions:[{...tx,messageBytes:getCompiledTransactionMessageEncoder().encode(message)}]}
}

export async function estimate(params,options={}) {
  if(typeof params==='object') { options={...options,...params}; params=options.params??options.card?.params }
  const curve=buildConfig(params,template(options)), initialBuy=purchase(options.initialBuySol)
  if(initialBuy>=curve.migrationQuoteThreshold) throw RangeError('The initial purchase must be below the graduation threshold.')
  const rpc=options.rpc && asRpc(options.rpc)
  const lengths={config:getPoolConfigSize(),pool:getVirtualPoolSize(),mint:82,vault:165,metadata:607}
  const rent={}
  await Promise.all(Object.entries(lengths).map(async ([key,n])=>{
    rent[key]=rpc?Number(await rpc.getMinimumBalanceForRentExemption(BigInt(n)).send()):(128+n)*2575
  }))
  let temporaryRent=initialBuy?rent.vault:0
  const owner=options.creator??options.card?.owner
  if (initialBuy && rpc && owner) {
    const [ata]=await findAssociatedTokenPda({mint:NATIVE_MINT,owner,tokenProgram:SPL})
    if((await rpc.getAccountInfo(ata,{encoding:'base64'}).send()).value) temporaryRent=0
  }
  const first=initialBuy && getQuoteFromInputAmount({config:curve,swapBaseForQuote:false,amountIn:initialBuy,slippageBps:50})
  const firstFee=first?Number(first.tradingFee+first.protocolFee):0
  const baseAccountRent=initialBuy?rent.vault:0
  const rentLamports=rent.config+rent.pool+rent.mint+rent.metadata+2*rent.vault+baseAccountRent
  // 快照实测 Metaplex 额外收 0.01 SOL。两笔各有两个签名，优先费按各自请求的 CU 向上取整。
  const protocolLamports=Number(curve.poolCreationFee), metadataFeeLamports=10000000
  const network=fees(initialBuy,await launchPrice(rpc))
  const prepay=prepayment(template(options),options.commitment??options.card?.commitment,options.fileBytes)
  const totalLamports=rentLamports+protocolLamports+metadataFeeLamports+network.networkLamports+Number(initialBuy)+prepay.lamports
  if(!Number.isSafeInteger(totalLamports+temporaryRent)) throw RangeError('The required balance exceeds the supported limit.')
  return {rent:{...rent,baseAccount:baseAccountRent},rentLamports,protocolLamports,metadataFeeLamports,...network,
    initialBuyLamports:Number(initialBuy),includedTradingFeeLamports:firstFee,includedProtocolLamports:Number(first?.protocolFee??0n),
    prepay,prepayLamports:prepay.lamports,totalLamports,totalSol:totalLamports/1e9,temporaryRent,requiredLamports:totalLamports+temporaryRent,estimated:true}
}
