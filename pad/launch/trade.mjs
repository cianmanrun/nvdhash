import {createAddressWithSeed, createNoopSigner, fetchEncodedAccount, fetchEncodedAccounts} from '@solana/kit'
import {getAllocateWithSeedInstruction, getTransferSolInstruction} from '@solana-program/system'
import {
  TOKEN_PROGRAM_ADDRESS as token, findAssociatedTokenPda, getTokenSize, getCloseAccountInstruction,
  getCreateAssociatedTokenInstruction, getCreateAssociatedTokenIdempotentInstruction,
  getInitializeAccount3Instruction, getSyncNativeInstruction
} from '@solana-program/token'
import {
  NATIVE_MINT as sol, DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS as dbc,
  VIRTUAL_POOL_DISCRIMINATOR, POOL_CONFIG_DISCRIMINATOR, DAMM_V2_MIGRATION_FEE_ADDRESS,
  getPoolConfigDecoder, getVirtualPoolDecoder, getQuoteFromInputAmount,
  deriveDbcEventAuthority, deriveDbcTokenVaultAddress,
  getSwap2Instruction, SwapMode
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {getFeeMode, getSwapResultFromPartialInput, getSwapResultFromExactInput} from '@meteora-ag/dynamic-bonding-curve-sdk/math'
import {
  CP_AMM_PROGRAM_ADDRESS as damm, POOL_DISCRIMINATOR, getPoolDecoder,
  deriveEventAuthority, derivePoolAddress, getSwapInstruction, getCurrentPoint, swapQuoteExactInput
} from '@meteora-ag/cp-amm-sdk'
import {asRpc, locate} from './common.mjs'
import {buildConfig} from './config.mjs'

function validate({side, amount, slippageBps = 50}) {
  if (side !== 'buy' && side !== 'sell') throw new Error('The trade side must be buy or sell.')
  if (typeof amount !== 'bigint' || amount <= 0n || amount >= 1n << 64n)
    throw new Error('The input amount must be a positive unsigned 64-bit integer.')
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10000)
    throw new Error('Slippage must be an integer between 0 and 9,999 basis points.')
  return slippageBps
}

function read(account, program, tag, decoder) {
  if (!account.exists || account.programAddress !== program || !tag.every((b,i) => account.data[i] === b))
    throw new Error('The pool or configuration account is missing or invalid.')
  return decoder().decode(account.data)
}

function result(venue, pool, side, r, bps, vaults) {
  const amountIn = r.includedFeeInputAmount, amountOut = r.outputAmount
  const minOut = amountOut * BigInt(10000 - bps) / 10000n
  if (!minOut) throw new Error('The minimum output must exceed zero.')
  const fee = r.protocolFee + (r.tradingFee ?? r.claimingFee + r.compoundingFee)
  return {quote: {venue, pool, side, amountIn, amountOut, minOut, fee, protocolFee:r.protocolFee}, ...vaults}
}

async function price(args) {
  const bps = validate(args)
  const {mint, side, amount} = args, rpc = asRpc(args.rpc)
  const {pool, config} = await locate(mint, args)
  const [v, c] = await fetchEncodedAccounts(rpc, [pool, config])
  const virtual = read(v, dbc, VIRTUAL_POOL_DISCRIMINATOR, getVirtualPoolDecoder)
  const p = virtual.poolState, cfg = read(c, dbc, POOL_CONFIG_DISCRIMINATOR, getPoolConfigDecoder)
  if (p.config !== config || p.baseMint !== mint || cfg.quoteMint !== sol || cfg.tokenType !== 0 ||
      cfg.collectFeeMode !== 0 || cfg.migrationOption !== 1)
    throw new Error('The mint or pool configuration is incompatible with this market.')
  const sell = side === 'sell'
  if (p.migrationProgress === 3 || p.isMigrated) {
    const target = DAMM_V2_MIGRATION_FEE_ADDRESS[cfg.migrationFeeOption]
    if (!target) throw new Error('The DAMM v2 migration configuration is unavailable.')
    const address = await derivePoolAddress(target, mint, sol)
    const a = read(await fetchEncodedAccount(rpc, address), damm, POOL_DISCRIMINATOR, getPoolDecoder)
    if (a.tokenAMint !== mint || a.tokenBMint !== sol || a.tokenAFlag || a.tokenBFlag || a.collectFeeMode !== 1)
      throw new Error('The migrated pool does not match the expected token pair or fee mode.')
    const point = await getCurrentPoint(rpc, a.activationType)
    const r = swapQuoteExactInput(a, point, amount, bps, sell, false, cfg.tokenDecimal, 9)
    return result('damm-v2', address, side, r, bps, {baseVault:a.tokenAVault, quoteVault:a.tokenBVault})
  }
  if (p.migrationProgress || p.quoteReserve >= cfg.migrationQuoteThreshold)
    throw new Error('Trading is suspended until migration to DAMM v2 is complete.')
  const {baseFee, dynamicFee} = cfg.poolFees
  if (baseFee.baseFeeMode !== 0 || baseFee.firstFactor || dynamicFee.initialized)
    throw new Error('The bonding curve requires a fixed trading fee.')
  // 固定费率无需依赖客户端时钟。毕业前最后一单只包装曲线实际需要的 SOL。
  const direction = sell ? 0 : 1
  const calculate = sell ? getSwapResultFromExactInput : getSwapResultFromPartialInput
  const r = calculate(virtual, cfg, amount, getFeeMode(cfg.collectFeeMode, direction, false),
    direction, p.activationPoint, false)
  if (r.includedFeeInputAmount > amount) throw new Error('The swap exceeds the specified input amount.')
  return result('dbc', pool, side, r, bps, {config, baseVault:p.baseVault, quoteVault:p.quoteVault})
}

export async function quote(args) { return (await price(args)).quote }
export async function buy(args) { return instructions(args, await price({...args, side:'buy'})) }
export async function sell(args) { return instructions(args, await price({...args, side:'sell'})) }

export async function initialBuy(args) {
  const bps = validate({...args, side:'buy'})
  const {mint, amount, params, settings} = args
  const {pool, config} = await locate(mint, args)
  const curve = buildConfig(params, settings)
  if (amount >= curve.migrationQuoteThreshold)
    throw new Error('The initial purchase must be below the graduation threshold.')
  const r = getQuoteFromInputAmount({config:curve, swapBaseForQuote:false, amountIn:amount, slippageBps:bps})
  const [baseVault, quoteVault] = await Promise.all([mint, sol].map(m => deriveDbcTokenVaultAddress(pool, m)))
  return instructions(args, result('dbc', pool, 'buy', r, bps, {config, baseVault, quoteVault}))
}

async function instructions({rpc, mint, owner}, {quote, config, baseVault, quoteVault}) {
  rpc = asRpc(rpc)
  const {venue, pool, side, amountIn, minOut} = quote
  const payer = createNoopSigner(owner), buy = side === 'buy'
  const [[base], [ata]] = await Promise.all([mint, sol].map(mint =>
    findAssociatedTokenPda({mint, owner, tokenProgram:token})))
  const existing = (await fetchEncodedAccount(rpc, ata)).exists
  const ix = []
  if (buy) ix.push(getCreateAssociatedTokenIdempotentInstruction({payer, ata:base, owner, mint}))
  let wsol = ata
  if (!existing || buy) {
    // 严格创建，避免并发建户后误关钱包的已有 WSOL 账户。
    const create = existing ? getCreateAssociatedTokenIdempotentInstruction : getCreateAssociatedTokenInstruction
    ix.push(create({payer, ata, owner, mint:sol}))
  } else {
    const seed = 'selora-wsol', space = getTokenSize()
    wsol = await createAddressWithSeed({baseAddress:owner, programAddress:token, seed})
    const rent = await rpc.getMinimumBalanceForRentExemption(BigInt(space)).send()
    ix.push(getTransferSolInstruction({source:payer, destination:wsol, amount:rent}),
      getAllocateWithSeedInstruction({newAccount:wsol, baseAccount:payer, base:owner, seed, space, programAddress:token}),
      getInitializeAccount3Instruction({account:wsol, mint:sol, owner}))
  }
  if (buy) {
    // SPL SyncNative 可直接读取 Rent，省下建池交易中的一个公钥和索引。
    const sync = getSyncNativeInstruction({account:wsol})
    ix.push(getTransferSolInstruction({source:payer, destination:wsol, amount:amountIn}),
      {...sync, accounts:sync.accounts.slice(0,1)})
  }
  const pair = {payer, pool, inputTokenAccount:buy ? wsol : base, outputTokenAccount:buy ? base : wsol}
  ix.push(venue === 'dbc'
    ? getSwap2Instruction({...pair, config, baseVault, quoteVault, baseMint:mint, quoteMint:sol,
        tokenBaseProgram:token, tokenQuoteProgram:token, eventAuthority:await deriveDbcEventAuthority(), program:dbc,
        params:{amount0:amountIn, amount1:minOut, swapMode:buy ? SwapMode.PartialFill : SwapMode.ExactIn}})
    : getSwapInstruction({...pair, tokenAVault:baseVault, tokenBVault:quoteVault, tokenAMint:mint, tokenBMint:sol,
        tokenAProgram:token, tokenBProgram:token, eventAuthority:await deriveEventAuthority(), program:damm,
        params:{amountIn, minimumAmountOut:minOut}}))
  if (!existing || !buy) ix.push(getCloseAccountInstruction({account:wsol, destination:owner, owner:payer}))
  return {instructions:ix, quote}
}
