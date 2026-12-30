import * as dbc from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as amm from '@meteora-ag/cp-amm-sdk'
import {
  createNoopSigner, fetchEncodedAccounts, generateKeyPairSigner, getAddressEncoder,
  getProgramDerivedAddress
} from '@solana/kit'
import { getCreateAccountInstruction } from '@solana-program/system'
import {
  findAssociatedTokenPda, getCloseAccountInstruction, getCreateAssociatedTokenInstruction,
  getInitializeAccount3Instruction, getTokenDecoder, getTokenSize
} from '@solana-program/token'
import { asRpc, locate, prefix, transaction, txOptions, unpack } from './common.mjs'
import { launchPrice } from './priority.mjs'

const DBC = dbc.DYNAMIC_BONDING_CURVE_PROGRAM_ID, DAMM = amm.CP_AMM_PROGRAM_ADDRESS
const SOL = dbc.NATIVE_MINT, SPL = dbc.getTokenProgram(0), TOKEN22 = dbc.getTokenProgram(1)

function decode(account, program, discriminator, decoder) {
  if (!account.exists || account.programAddress !== program ||
      !discriminator.every((b,i) => account.data[i] === b))
    throw new Error('The requested pool or position account is invalid.')
  return decoder().decode(account.data)
}

async function load(mint, options) {
  const {rpc, settings} = options, {pool, config} = await locate(mint, options)
  const [p,c] = await fetchEncodedAccounts(rpc, [pool, config], {commitment:'confirmed'})
  const {poolState:s} = decode(p, DBC, dbc.VIRTUAL_POOL_DISCRIMINATOR, dbc.getVirtualPoolDecoder)
  const cfg = decode(c, DBC, dbc.POOL_CONFIG_DISCRIMINATOR, dbc.getPoolConfigDecoder)
  const dammConfig = dbc.DAMM_V2_MIGRATION_FEE_ADDRESS[cfg.migrationFeeOption]
  if (s.baseMint !== mint || s.config !== config || cfg.quoteMint !== SOL || cfg.tokenType !== 0 ||
      cfg.migrationOption !== dbc.MigrationOption.MET_DAMM_V2 || !dammConfig ||
      (settings?.platformWallet && cfg.feeClaimer !== settings.platformWallet))
    throw new Error('The specified mint, pool and configuration do not match.')
  const dammPool = await dbc.deriveDammV2PoolAddress(dammConfig, mint, SOL)
  const [migrationMetadata] = await getProgramDerivedAddress({
    programAddress:DBC, seeds:['damm_v2', getAddressEncoder().encode(pool)]
  })
  return {mint, pool, config, s, cfg, dammConfig, dammPool, migrationMetadata}
}

export async function migrate(mint, options) {
  options = {...options,rpc:asRpc(options.rpc)}
  const {rpc,payer} = options
  const {pool, config, s, cfg, dammConfig, dammPool, migrationMetadata} = await load(mint, options)
  if (s.isMigrated || s.migrationProgress === 3) return {mint, pool, config, dammPool, transactions:[]}
  if (s.quoteReserve < cfg.migrationQuoteThreshold || s.migrationProgress !== 2)
    throw Object.assign(new Error('The bonding curve has not reached the migration stage.'),{code:'NOT_READY'})
  const two = cfg.partnerPermanentLockedLiquidityPercentage && cfg.creatorPermanentLockedLiquidityPercentage
  const signers = await Promise.all(Array.from({length:two ? 2 : 1}, () => generateKeyPairSigner()))
  const [first, second] = signers
  const positions = await Promise.all(signers.map(k => amm.derivePositionAddress(k.address)))
  const ix = dbc.getMigrationDammV2Instruction({
    virtualPool:pool, config, migrationMetadata, pool:dammPool, payer:createNoopSigner(payer),
    firstPositionNftMint:first, firstPosition:positions[0],
    firstPositionNftAccount:await amm.derivePositionNftAccount(first.address),
    secondPositionNftMint:second, secondPosition:positions[1],
    secondPositionNftAccount:second && await amm.derivePositionNftAccount(second.address),
    dammPoolAuthority:await amm.derivePoolAuthority(), dammEventAuthority:await amm.deriveEventAuthority(),
    baseMint:mint, quoteMint:SOL, baseVault:s.baseVault, quoteVault:s.quoteVault,
    tokenAVault:await amm.deriveTokenVaultAddress(mint,dammPool),
    tokenBVault:await amm.deriveTokenVaultAddress(SOL,dammPool),
    tokenBaseProgram:dbc.getTokenProgram(cfg.tokenType), tokenQuoteProgram:SPL, token2022Program:TOKEN22
  })
  // DAMM 的费率配置是 DBC 要求的第一个 remaining account。
  const migration = {...ix, accounts:[...ix.accounts, {address:dammConfig,role:0}]}
  const tx = await transaction(payer,[migration],rpc,undefined,'migration',await launchPrice(rpc))
  return {mint, pool, config, dammPool, positions, transactions:[tx]}
}

// 只认迁移时生成的仓位，避免将同一钱包后来另加的 LP 计入算力账。
async function recoverPositions(rpc, {migrationMetadata, pool, dammPool}) {
  const history = await rpc.getSignaturesForAddress(migrationMetadata, {limit:8,commitment:'confirmed'}).send()
  for (const {signature,err} of history) {
    if (err) continue
    const tx = unpack(await rpc.getTransaction(signature, txOptions).send())
    if (!tx || tx.signature !== signature) continue
    for (const {program,data,keys:a} of [...tx.outer, ...[...tx.inner.values()].flat()]) {
      if (program === DBC && prefix(data,dbc.MIGRATION_DAMM_V2_DISCRIMINATOR) &&
          a[0] === pool && a[4] === dammPool) return [a[7],a[10]].filter(p => p !== DBC)
    }
  }
  throw new Error('The migration transaction is unavailable. Provide the indexed position addresses.')
}

async function lpFees(state, {rpc,positions}, creator, owner) {
  const {cfg, mint, dammPool} = state
  positions ??= await recoverPositions(rpc,state)
  // DBC 把较大份额放在第一仓位；同一地址兼任两种身份时也要分开算。
  const platformFirst = cfg.partnerPermanentLockedLiquidityPercentage > cfg.creatorPermanentLockedLiquidityPercentage
  if (!(creator ? cfg.creatorPermanentLockedLiquidityPercentage : cfg.partnerPermanentLockedLiquidityPercentage))
    return {positions,damm:{base:0n,quote:0n}}
  const position = positions[Number(creator === platformFirst)]
  if (!position || positions[0] === positions[1]) throw new Error('The migration positions are invalid.')
  const [p,t] = await fetchEncodedAccounts(rpc,[dammPool,position])
  const a = decode(p,DAMM,amm.POOL_DISCRIMINATOR,amm.getPoolDecoder)
  const lp = decode(t,DAMM,amm.POSITION_DISCRIMINATOR,amm.getPositionDecoder)
  if (a.tokenAMint !== mint || a.tokenBMint !== SOL || lp.pool !== dammPool ||
      !lp.permanentLockedLiquidity || lp.unlockedLiquidity || lp.vestedLiquidity ||
      await amm.derivePositionAddress(lp.nftMint) !== position)
    throw new Error('The migrated pool or LP position does not match the mint.')
  const positionNftAccount = await amm.derivePositionNftAccount(lp.nftMint)
  const [nft] = await fetchEncodedAccounts(rpc,[positionNftAccount])
  const token = nft.exists && nft.programAddress === TOKEN22 && getTokenDecoder().decode(nft.data)
  if (!token || token.mint !== lp.nftMint || token.owner !== owner || token.amount !== 1n)
    throw new Error('The position NFT does not belong to the designated fee recipient.')
  const {feeTokenA:base,feeTokenB:quote} = amm.getUnClaimLpFee(a,lp)
  return {positions, damm:{base,quote,position,positionNftAccount,tokenAVault:a.tokenAVault,tokenBVault:a.tokenBVault}}
}

// DBC 先按门槛算毕业费，再按创作者比例向下取整，尾差归平台。可在迁移前领取。
function migrationQuote(s,cfg,creator) {
  const mask = creator ? 0b010 : 0b100
  if (s.quoteReserve < cfg.migrationQuoteThreshold || (s.migrationFeeWithdrawStatus & mask)) return 0n
  const total = cfg.migrationQuoteThreshold * BigInt(cfg.migrationFeePercentage) / 100n
  const share = total * BigInt(cfg.creatorMigrationFeePercentage) / 100n
  return creator ? share : total - share
}

async function fees(mint, options, creator) {
  options = {...options,rpc:asRpc(options.rpc)}
  const state = await load(mint, options)
  const {pool,config,s,cfg,dammPool} = state, owner = creator ? s.creator : cfg.feeClaimer
  const curve = creator ? {base:s.creatorBaseFee,quote:s.creatorQuoteFee} :
    {base:s.partnerBaseFee,quote:s.partnerQuoteFee}
  const migrated = s.isMigrated || s.migrationProgress === 3
  const migration = {quote:migrationQuote(s,cfg,creator)}
  const {positions,damm} = migrated ? await lpFees(state,options,creator,owner) :
    {positions:[],damm:{base:0n,quote:0n}}
  return {mint,pool,config,owner,dammPool:migrated ? dammPool : null,positions,
    base:curve.base+damm.base,quote:curve.quote+damm.quote+migration.quote,dbc:curve,damm,migration,
    baseVault:s.baseVault,quoteVault:s.quoteVault}
}

async function claim(mint,options,creator) {
  const rpc = asRpc(options.rpc), result = await fees(mint,options,creator)
  const {owner, pool, config, baseVault, quoteVault, dbc:curve, damm, dammPool, migration} = result
  if (!result.base && !result.quote) return {...result,transactions:[]}
  const payer = createNoopSigner(owner)
  const [[tokenAAccount],[wsol]] = await Promise.all([mint,SOL].map(mint =>
    findAssociatedTokenPda({owner,mint,tokenProgram:SPL})))
  const [base,quote] = await fetchEncodedAccounts(rpc,[tokenAAccount,wsol])
  const ix = []
  // 严格创建，避免账户在读取后被并发创建而误关已有账户。
  const createBase = !base.exists && (result.base || curve.quote || damm.quote)
  if (createBase) ix.push(getCreateAssociatedTokenInstruction({payer,ata:tokenAAccount,owner,mint}))
  let tokenBAccount = wsol
  if (!quote.exists) ix.push(getCreateAssociatedTokenInstruction({payer,ata:wsol,owner,mint:SOL}))
  else {
    const temp = await generateKeyPairSigner(), space = BigInt(getTokenSize())
    const lamports = await rpc.getMinimumBalanceForRentExemption(space).send()
    tokenBAccount = temp.address
    ix.push(getCreateAccountInstruction({payer,newAccount:temp,space,lamports,programAddress:SPL}),
      getInitializeAccount3Instruction({account:tokenBAccount,mint:SOL,owner}))
  }
  if (curve.base || curve.quote) {
    const pair = {pool,tokenAAccount,tokenBAccount,baseVault,quoteVault,baseMint:mint,quoteMint:SOL,
      tokenBaseProgram:SPL,tokenQuoteProgram:SPL,eventAuthority:await dbc.deriveDbcEventAuthority(),program:DBC}
    const max = (1n << 64n) - 1n
    ix.push(creator ? dbc.getClaimCreatorTradingFeeInstruction({...pair,creator:payer,maxBaseAmount:max,maxQuoteAmount:max})
      : dbc.getClaimTradingFeeInstruction({...pair,config,feeClaimer:payer,maxAmountA:max,maxAmountB:max}))
  }
  if (damm.base || damm.quote) ix.push(amm.getClaimPositionFeeInstruction({
    pool:dammPool,position:damm.position,positionNftAccount:damm.positionNftAccount,signer:payer,
    tokenAAccount,tokenBAccount,tokenAVault:damm.tokenAVault,tokenBVault:damm.tokenBVault,
    tokenAMint:mint,tokenBMint:SOL,tokenAProgram:SPL,tokenBProgram:SPL,
    eventAuthority:await amm.deriveEventAuthority(),program:DAMM
  }))
  if (migration.quote) ix.push(dbc.getWithdrawMigrationFeeInstruction({
    config,virtualPool:pool,tokenQuoteAccount:tokenBAccount,quoteVault,quoteMint:SOL,
    sender:payer,tokenQuoteProgram:SPL,eventAuthority:await dbc.deriveDbcEventAuthority(),program:DBC,
    flag:Number(creator)
  }))
  ix.push(getCloseAccountInstruction({account:tokenBAccount,destination:owner,owner:payer}))
  if (createBase && !result.base)
    ix.push(getCloseAccountInstruction({account:tokenAAccount,destination:owner,owner:payer}))
  return {...result, transactions:[await transaction(owner,ix,rpc,undefined,'claim')]}
}

export const creatorFees = (mint,options) => fees(mint,options,true)
export const platformFees = (mint,options) => fees(mint,options,false)
export const claimCreator = (mint,options) => claim(mint,options,true)
export const claimPlatform = (mint,options) => claim(mint,options,false)
