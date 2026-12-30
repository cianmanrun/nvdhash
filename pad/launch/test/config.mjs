import assert from 'node:assert/strict'
import {generateKeyPairSigner} from '@solana/kit'
import {
  getBaseTokenForSwap, getConfigParametersEncoder, getMigrationBaseToken, getMigrationThresholdPrice,
  getPoolConfigDecoder, getPoolConfigEncoder, getSwapAmountWithBuffer, validateConfigParameters,
  getProtocolMigrationFee, PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS, MIN_SQRT_PRICE, MAX_SQRT_PRICE
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import settings from '../../config.json' with {type:'json'}
import {buildConfig, expectedConfig, matchConfig} from '../config.mjs'

const platformWallet = (await generateKeyPairSigner()).address
const s = {...settings, platformWallet}, max = ((1n << 64n) - 1n) / 1000000n
const cases = [1n, 1000000n, 750000000n, 1700000000n, 8000000000n, 1000000000000n, max]
for (let i = 1n; i <= 100n; i++) cases.push(1000000n + (i * 982451653n) % 999999000000n)
for (const n of cases) {
  const c = buildConfig(String(n), s), e = expectedConfig(n, s)
  validateConfigParameters({...c, leftoverReceiver: platformWallet}, {feeClaimer: platformWallet})
  assert.equal(getConfigParametersEncoder().encode(c).length, 219)
  const u = getMigrationThresholdPrice(c.migrationQuoteThreshold, c.sqrtStartPrice, c.curve)
  const a = getBaseTokenForSwap(c.sqrtStartPrice, u, c.curve)
  assert.equal(e.migrationSqrtPrice, u)
  assert.equal(e.swapBaseAmount, a)
  assert.equal(getSwapAmountWithBuffer(a, c.sqrtStartPrice, c.curve), a)
  const deposit = c.migrationQuoteThreshold - c.migrationQuoteThreshold * BigInt(c.migrationFee.feePercentage) / 100n
  assert.equal(e.migrationBaseThreshold, getMigrationBaseToken(deposit, u, 1, 0))
  const [baseFee, quoteFee] = getProtocolMigrationFee(e.migrationBaseThreshold, deposit, u,
    PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS, 1, 0)
  const fromQuote = ((deposit - quoteFee) << 128n) / (u - MIN_SQRT_PRICE)
  const fromBase = (e.migrationBaseThreshold - baseFee) * u * MAX_SQRT_PRICE / (MAX_SQRT_PRICE - u)
  assert.ok(fromBase >= fromQuote)
  const locked = p => fromQuote * BigInt(p) / 100n
  assert.equal(locked(e.creatorPermanentLockedLiquidityPercentage) + locked(e.partnerPermanentLockedLiquidityPercentage), fromQuote)
  assert.equal(e.preMigrationTokenSupply, n * 1000000n)
  assert.equal(e.postMigrationTokenSupply, e.preMigrationTokenSupply)
  assert.ok(a + e.migrationBaseThreshold <= e.preMigrationTokenSupply)
  assert.equal(e.migrationQuoteThreshold, BigInt(s.curve.graduationSol * 1e9))
  const opening = Number(e.sqrtStartPrice ** 2n * e.preMigrationTokenSupply) / 2 ** 128 / 1e9
  assert.ok(Math.abs(opening - s.curve.startMarketCapSol) < 1e-9)
}
for (const n of ['', '01', '-1', 0, 1.5, '1e6', max + 1n]) assert.throws(() => buildConfig(n, s))
assert.throws(() => buildConfig(1n, {...s, decimals: 9}))
assert.throws(() => buildConfig(1n, {...s, fee: {...s.fee, trading:{enabled:true,creatorPct:39,platformPct:62}}}))

const n = 750000000n, e = expectedConfig(n, s), codec = getPoolConfigDecoder()
const data = getPoolConfigEncoder().encode(e)
const ok = bytes => Object.values(matchConfig(codec.decode(bytes), n, s)).every(Boolean)
assert.ok(ok(data))
// 逐字节覆盖所有保留位、未使用的曲线点、归属地址及费率。
for (let i = 0; i < data.length; i++) {
  const copy = data.slice()
  copy[i] ^= 1
  assert.ok(!ok(copy), `Config byte ${i} was not checked.`)
}
console.log(`DBC config: ${cases.length} SDK cases, ${Object.keys(e).length} fields and ${data.length} byte mutations passed.`)
