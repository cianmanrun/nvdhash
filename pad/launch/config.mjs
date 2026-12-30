import {
  getPoolConfigDecoder, getPoolConfigDiscriminatorBytes, getPoolConfigSize,
  MIN_SQRT_PRICE as MIN, MAX_SQRT_PRICE as MAX, PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS,
  MAX_MIGRATION_FEE_PERCENTAGE
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import defaults from '../config.json' with {type:'json'}

const U64 = (1n << 64n) - 1n
const ceil = (n, d) => (n + d - 1n) / d

function lamports(sol) {
  const [whole, fraction = ''] = String(sol).split('.')
  if (!/^\d+(\.\d{1,9})?$/.test(String(sol))) throw new RangeError('The SOL amount must have at most nine decimal places.')
  const amount = BigInt(whole + fraction.padEnd(9, '0'))
  if (amount <= 0n || amount > U64) throw new RangeError('The SOL amount is outside the supported range.')
  return amount
}

function sqrt(n) {
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2))
  for (;;) {
    const y = (x + n / x) >> 1n
    if (y >= x) return x
    x = y
  }
}

// 单段曲线恰好容纳毕业额度，DBC 的 25% 缓冲因此受限于同一段的最大可售量。
function segment(supply, start, quote, creator, migrationPct) {
  const s = sqrt((start << 128n) / supply), q = quote << 128n
  // 交易仍须募满整笔门槛，迁移配币和 LP 才使用扣掉毕业抽成后的 SOL。
  const deposit = quote - quote * BigInt(migrationPct) / 100n
  if (s < MIN || s >= MAX) throw new RangeError('The starting price is outside the DBC price range.')
  function at(u) {
    const liquidity = q / (u - s)
    const swapBaseAmount = ceil(liquidity * (u - s), s * u)
    const migrationBaseThreshold = ceil(((deposit << 128n) / (u - MIN)) * (MAX - u), u * MAX)
    return { liquidity, swapBaseAmount, migrationBaseThreshold }
  }
  // DAMM v2 用 [MIN, MAX] 集中流动性。按链上两次向上取整寻找固定总量能覆盖的最低毕业价。
  let low = s, high = MAX
  while (high - low > 1n) {
    const mid = (low + high) >> 1n
    const { swapBaseAmount, migrationBaseThreshold } = at(mid)
    if (swapBaseAmount + migrationBaseThreshold <= supply) high = mid
    else low = mid
  }
  // DBC 将两份永久锁仓分别向下取整，余数成为创作者可提的 LP。微调终点，保证扣费后的份额整除。
  const net = deposit - deposit * BigInt(PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS) / 10000n
  const limit = high + 4096n
  while (high < limit && high < MAX && (net << 128n) / (high - MIN) * BigInt(creator) % 100n) high++
  const { liquidity, swapBaseAmount, migrationBaseThreshold } = at(high)
  if (high >= MAX || high === limit || liquidity >= 1n << 128n || !swapBaseAmount || !migrationBaseThreshold
      || swapBaseAmount + migrationBaseThreshold > supply)
    throw new RangeError('The supply cannot support the specified curve and migration.')
  return { sqrtStartPrice: s, curve: [{ sqrtPrice: high, liquidity }], swapBaseAmount, migrationBaseThreshold }
}

export function feePolicy(fee) {
  const {trading, migration} = fee
  const switches = [trading, migration, fee.prepay, fee.compute, fee.api]
  if (switches.some(x => x != null && typeof x.enabled !== 'boolean'))
    throw new RangeError('Each fee setting requires a boolean switch.')
  for (const rule of [trading, migration]) {
    if (!rule?.enabled) continue
    if (![rule.creatorPct, rule.platformPct].every(n => Number.isInteger(n) && n >= 0) ||
        rule.creatorPct + rule.platformPct !== 100)
      throw new RangeError('Creator and platform shares must be whole percentages that total 100%.')
  }
  if (migration?.enabled && (!Number.isInteger(migration.feePct) ||
      migration.feePct < 1 || migration.feePct > MAX_MIGRATION_FEE_PERCENTAGE))
    throw new RangeError('The migration fee must be a whole percentage from 1% to 99% when enabled.')
  const creatorPct = trading?.enabled ? trading.creatorPct : 38
  const migrationFee = migration?.enabled ?
    {feePercentage:migration.feePct, creatorFeePercentage:migration.creatorPct} :
    {feePercentage:0, creatorFeePercentage:0}
  return {creatorPct, platformPct:100 - creatorPct, migrationFee, legacy:!switches.some(x => x?.enabled)}
}

function template(params, { decimals, curve, fee }) {
  if (decimals !== 6 || !['string', 'bigint', 'number'].includes(typeof params) || !/^[1-9]\d{0,13}$/.test(String(params)))
    throw new RangeError('The token supply must be a positive integer with six token decimals.')
  const supply = BigInt(params) * 10n ** BigInt(decimals)
  if (supply > U64) throw new RangeError('The token supply exceeds the SPL Token limit.')
  const { curveBps } = fee
  if (!Number.isInteger(curveBps) || curveBps < 25 || curveBps > 1000)
    throw new RangeError('The trading fee must be between 25 and 1,000 basis points.')
  const {creatorPct:creator, migrationFee} = feePolicy(fee)
  const migrationQuoteThreshold = lamports(curve.graduationSol)
  const { sqrtStartPrice, curve: points, swapBaseAmount, migrationBaseThreshold } =
    segment(supply, lamports(curve.startMarketCapSol), migrationQuoteThreshold, creator, migrationFee.feePercentage)
  const vesting = { vestingPercentage: 0, bpsPerPeriod: 0, numberOfPeriods: 0, cliffDurationFromMigrationTime: 0, frequency: 0 }
  const config = {
    poolFees: {
      baseFee: { cliffFeeNumerator: BigInt(curveBps) * 100000n, firstFactor: 0, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 },
      dynamicFee: null,
    },
    collectFeeMode: 0, migrationOption: 1, activationType: 0, tokenType: 0, tokenDecimal: decimals,
    partnerLiquidityPercentage: 0, partnerPermanentLockedLiquidityPercentage: 100 - creator,
    creatorLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: creator,
    migrationQuoteThreshold, sqrtStartPrice,
    lockedVesting: { amountPerPeriod: 0n, cliffDurationFromMigrationTime: 0n, frequency: 0n, numberOfPeriod: 0n, cliffUnlockAmount: 0n },
    migrationFeeOption: 6,
    tokenSupply: { preMigrationTokenSupply: supply, postMigrationTokenSupply: supply },
    creatorTradingFeePercentage: creator, tokenUpdateAuthority: 1,
    migrationFee,
    migratedPoolFee: { collectFeeMode: 0, dynamicFee: 0, poolFeeBps: curveBps },
    poolCreationFee: 0n, partnerLiquidityVestingInfo: { ...vesting }, creatorLiquidityVestingInfo: { ...vesting },
    migratedPoolBaseFeeMode: 0,
    migratedPoolMarketCapFeeSchedulerParams: { numberOfPeriod: 0, sqrtPriceStepBps: 0, schedulerExpirationDuration: 0, reductionFactor: 0n },
    enableFirstSwapWithMinFee: false, compoundingFeeBps: 0, padding: new Uint8Array(2), curve: points,
  }
  return { config, swapBaseAmount, migrationBaseThreshold }
}

export function buildConfig(params, settings=defaults) {
  return template(params, settings).config
}

export function expectedConfig(params, settings=defaults) {
  const { config: c, swapBaseAmount, migrationBaseThreshold } = template(params, settings)
  const account = getPoolConfigDecoder().decode(new Uint8Array(getPoolConfigSize()))
  for (const key of Object.keys(account)) if (typeof c[key] === 'number' || typeof c[key] === 'bigint') account[key] = c[key]
  Object.assign(account.poolFees.baseFee, c.poolFees.baseFee)
  account.curve[0] = c.curve[0]
  return Object.assign(account, c.tokenSupply, {
    discriminator: getPoolConfigDiscriminatorBytes(), version: 1, fixedTokenSupplyFlag: 1,
    quoteMint: settings.quote, feeClaimer: settings.platformWallet, leftoverReceiver: settings.platformWallet,
    swapBaseAmount, migrationBaseThreshold, migrationSqrtPrice: c.curve[0].sqrtPrice,
    migrationFeePercentage:c.migrationFee.feePercentage, creatorMigrationFeePercentage:c.migrationFee.creatorFeePercentage,
    migratedPoolFeeBps: c.migratedPoolFee.poolFeeBps,
  })
}

function equal(actual, expected) {
  if (actual === expected) return true
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object') return false
  const keys = Object.keys(expected)
  return Object.keys(actual).length === keys.length && keys.every(k => equal(actual[k], expected[k]))
}

export function matchConfig(account, params, settings=defaults) {
  const expected = expectedConfig(params, settings)
  return Object.fromEntries(Object.entries(expected).map(([key, value]) => [key, equal(account?.[key], value)]))
}
