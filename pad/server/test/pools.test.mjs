import test from 'node:test'
import assert from 'node:assert/strict'
import { pools } from '../pools.mjs'
import { quote as trade } from '../../launch/trade.mjs'
import settings from '../../config.json' with { type: 'json' }
import { a, d, blank, acct, dbcAccount, dbcConfigAccount, clockAccount, clockKey } from './pool-fixture.mjs'

const config = { ...settings, curve: { graduationSol: 150 } }
const mint = '11111111111111111111111111111111', sol = config.quote
const dbc = { pool: 'dbc', config: config.dbcProgram, mint, graduated: false }
const damm = { ...dbc, pool: 'damm', graduated: true }
const Q = 1n << 64n, liquidity = 100_000_000_000n * Q, fifty = 50_000_000_000n
function harness() {
  const calls = [], v = blank(d.getVirtualPoolCodec()), c = blank(d.getPoolConfigCodec()), p = blank(a.getPoolCodec())
  Object.assign(v.poolState, { baseMint: mint, config: dbc.config, sqrtPrice: Q, quoteReserve: fifty, baseReserve: 2n * fifty, hasSwap: 1 })
  Object.assign(c, { quoteMint: sol, tokenDecimal: 6, migrationOption: 1, migrationFeeOption: 6,
    migrationQuoteThreshold: fifty * 3n, migrationSqrtPrice: Q * 2n, sqrtStartPrice: Q / 2n })
  c.curve[0] = { sqrtPrice: Q * 2n, liquidity }
  c.poolFees.baseFee.cliffFeeNumerator = 10_000_000n
  Object.assign(p, { tokenAMint: mint, tokenBMint: sol, sqrtPrice: Q, sqrtMinPrice: Q / 2n, sqrtMaxPrice: 2n * Q,
    liquidity, tokenAAmount: fifty, tokenBAmount: fifty, layoutVersion: 1, collectFeeMode: 1, feeVersion: 1 })
  p.poolFees.baseFee.baseFeeInfo.data.writeBigUInt64LE(10_000_000n)
  const accounts = {
    dbc: () => acct(config.dbcProgram, d.getVirtualPoolEncoder().encode(v)),
    damm: () => acct(a.CP_AMM_PROGRAM_ADDRESS, a.getPoolEncoder().encode(p)),
    [dbc.config]: () => acct(config.dbcProgram, d.getPoolConfigEncoder().encode(c)),
    [clockKey]: () => clockAccount(),
  }
  async function rpc(method, [keys, opts]) {
    assert.equal(method, 'getMultipleAccounts')
    assert.deepEqual(opts, { encoding: 'base64', commitment: 'confirmed' })
    calls.push(keys)
    return { value: keys.map(key => accounts[key]?.() ?? null) }
  }
  return { ...pools({ config, rpc }), calls, accounts, p, c, v: v.poolState }
}

test('真实发币模板的初始市值和买单与发币库一致', async () => {
  const pool = await d.deriveDbcPoolAddress(sol, mint, dbc.config)
  for (const params of ['750000000', '1700000000', '8000000000']) {
    const row = { ...dbc, params, pool, creator: mint }
    const data = { [pool]: dbcAccount(row), [dbc.config]: dbcConfigAccount(row), [clockKey]: clockAccount() }
    const rpc = async (_, [keys]) => ({ value: keys.map(k => data[k]) })
    const { snapshots, quote } = pools({ config: settings, rpc })
    const [first] = await snapshots([row])
    assert.ok(Math.abs(first.priceSol * Number(params) - settings.curve.startMarketCapSol) < 1e-10)
    assert.equal(first.progress, 0)
    const q = await quote(row, 'buy', '1')
    const ref = await trade({ ...row, rpc, amount: 1_000_000_000n, side: 'buy' })
    assert.equal(Math.round(+q.amountOut * 1e6), Number(ref.amountOut))
  }
})

test('每百池一次请求，按实有储备估值，不把 DBC 当作常数乘积', async () => {
  const { snapshots, calls, v } = harness()
  const rows = await snapshots([...Array(100).fill(dbc), damm])
  assert.deepEqual(calls.map(x => x.length), [100, 1])
  assert.equal(rows.length, 101)
  assert.deepEqual(rows[0], { mint, pool: 'dbc', priceSol: .001, liquiditySol: 150, progress: 1 / 3 })
  assert.deepEqual(rows[100], { mint, pool: 'damm', priceSol: .001, liquiditySol: 100, progress: 1 })
  v.quoteReserve = 4n * fifty
  assert.equal((await snapshots([dbc]))[0].progress, 1)
})

test('反向币序、旧版 DAMM 区间储备和失效池', async () => {
  const { snapshots, p, v, accounts } = harness()
  p.tokenAMint = sol; p.tokenBMint = mint; p.sqrtPrice = 2n * Q
  assert.deepEqual(await snapshots([damm]), [{ mint, pool: 'damm', priceSol: .00025, liquiditySol: 62.5, progress: 1 }])
  p.layoutVersion = 0; p.tokenAAmount = p.tokenBAmount = 0n
  assert.equal((await snapshots([damm]))[0].liquiditySol, 37.5)
  p.tokenBMint = sol; v.isMigrated = 1
  assert.deepEqual(await snapshots([dbc, damm, { ...dbc, pool: 'missing' }]), [])
  accounts.dbc = () => acct(config.dbcProgram, Buffer.alloc(d.getVirtualPoolSize()))
  accounts.damm = () => acct(config.dbcProgram, a.getPoolEncoder().encode(p))
  assert.deepEqual(await snapshots([dbc, damm]), [])
})

test('DBC 和 DAMM v2 精确输入报价，按同一时刻的池和链上时钟扣费', async () => {
  const { quote, calls } = harness()
  for (const row of [dbc, damm]) {
    assert.deepEqual(await quote(row, 'buy', '1'), { amountIn: '1', amountOut: '980.295078', priceImpact: '0.019704922' })
    assert.deepEqual(await quote(row, 'sell', '1000.000000'), { amountIn: '1000', amountOut: '0.980198018', priceImpact: '0.019801982' })
  }
  assert.deepEqual(calls.map(x => x.length), [3, 3, 2, 2])
})

test('越界、未激活、暂停、毕业和错误账户不返回估算报价', async () => {
  const { quote, calls, p, v, c } = harness()
  const reject = (row, side = 'buy', amount = '1') => assert.rejects(quote(row, side, amount), { code: 'QUOTE', status: 422 })
  for (const x of ['0', 'abc', '1e-8', '0.0000000001', '18446744074']) await reject(dbc, 'buy', x)
  await reject(dbc, 'sell', '1.0000001')
  await reject(dbc, 'bid')
  assert.equal(calls.length, 0)
  await reject(dbc, 'sell', '100001')
  await reject({ ...dbc, config: mint })
  await reject({ ...damm, mint: sol })
  p.poolStatus = 1; await reject(damm)
  v.activationPoint = 1001n; await reject(dbc)
  c.activationType = 1
  assert.equal((await quote(dbc, 'buy', '1')).amountOut, '980.295078')
  v.quoteReserve = c.migrationQuoteThreshold; await reject(dbc)
})

test('与发币库对拍两个池的买卖和曲线末笔部分成交', async () => {
  const { quote, accounts, v } = harness()
  const pool = await d.deriveDbcPoolAddress(sol, mint, dbc.config)
  const migrated = await a.derivePoolAddress(d.DAMM_V2_MIGRATION_FEE_ADDRESS[6], mint, sol)
  async function rpc(method, [keys]) {
    if (method === 'getSlot') return 1000n
    if (method === 'getAccountInfo') {
      assert.equal(keys, migrated)
      return { value: accounts.damm() }
    }
    assert.equal(method, 'getMultipleAccounts')
    assert.deepEqual(keys, [pool, dbc.config])
    return { value: [accounts.dbc(), accounts[dbc.config]()] }
  }
  for (const row of [dbc, damm]) {
    v.isMigrated = Number(row.graduated)
    for (const [side, amount] of [['buy', '1'], ['sell', '1000'], ['buy', '102']]) {
      const input = BigInt(amount) * (side === 'buy' ? 1_000_000_000n : 1_000_000n)
      const args = { mint, config: dbc.config, pool, rpc, side, amount: input }
      if (row === damm && amount === '102') {
        await assert.rejects(trade(args), /price range/i)
        await assert.rejects(quote(row, side, amount), { code: 'QUOTE' })
        continue
      }
      const ref = await trade(args)
      const q = await quote(row, side, amount)
      assert.equal(BigInt(Math.round(+q.amountIn * (side === 'buy' ? 1e9 : 1e6))), ref.amountIn)
      assert.equal(BigInt(Math.round(+q.amountOut * (side === 'buy' ? 1e6 : 1e9))), ref.amountOut)
      if (row === dbc && amount === '102') assert.equal(q.amountIn, '101.010101011')
    }
  }
})
