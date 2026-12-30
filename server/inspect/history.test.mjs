import test from 'node:test'
import assert from 'node:assert/strict'
import { getBase58Decoder, getBase58Encoder } from '@solana/codecs-strings'
import { coalesce } from '../common.mjs'
import { AMM, PUMP, SPL } from './chain.mjs'
import { history } from './history.mjs'

const encode = b => getBase58Decoder().decode(b), key = s => getBase58Encoder().encode(s)
const [mint, creator, buyer, funder, account, metadata, other] = Array.from({ length: 7 }, (_, i) => encode(Buffer.alloc(32, i + 2)))
const id = i => encode(Buffer.alloc(64, i)), ts = 1745713919000
const input = { mint, creator, decimals: 6, supply: '1000000000', createdAt: new Date(ts).toISOString(), metadata, creatorAta: account }
const trade = (i, side, raw, who = creator) => ({ txId: id(i), trader: { address: who }, side, baseAmount: { decimals: 6, raw },
  eventIndex: 0, blockTimeMs: ts, blockId: '100', kind: 'swap', pool: null })
function setup({ rpc, trades = [], coins = [], ...args } = {}) {
  const calls = [], once = coalesce(), opts = { ...input, cache: (k, ms, fn) => once(k, fn, ms),
    rpc: async (m, params) => { calls.push([m, ...params]); return rpc?.(m, ...params) },
    json: async u => u.includes('/trades/') ? { trades } : { coins, count: coins.length }, ...args }
  return { calls, run: () => history(opts) }
}
function makeTx(signature, slot, events, owner) {
  const instructions = owner ? [
    { programId: SPL, parsed: { type: 'initializeMint2', info: { mint } } },
    { programId: PUMP, accounts: [mint], data: encode(Buffer.concat([Buffer.from('d6904cec5f8b31b4', 'hex'), Buffer.alloc(12), key(owner)])) }
  ] : []
  return { slot, blockTime: ts / 1000, transaction: { signatures: [signature], message: { instructions, accountKeys: [{ pubkey: account }] } },
    meta: { err: null, preTokenBalances: [{ mint, accountIndex: 0 }], innerInstructions: [{ index: 0, instructions: events }] } }
}
function event(user, raw, buy = true, venue = PUMP, asset = mint) {
  const b = Buffer.alloc(240), amm = venue === AMM
  b.write('e445a52e51cb9a1d' + (amm ? buy ? '67f4521f2cf57777' : '3e2f370aa503dc2a' : 'bddb7fd34ee661ee'), 'hex')
  if (amm) b.set(key(account), 192)
  else { b.set(key(asset), 16); b[64] = Number(buy) }
  b.set(key(user), amm ? 160 : 65)
  b.writeBigUInt64LE(BigInt(raw), amm ? 24 : 56)
  return { programId: venue, data: encode(b) }
}

test('Wallet tape excludes transfers, unrelated traders and duplicates, even without a pool ID', async () => {
  const sell = trade(8, 'sell', '9007199254740993'), prior = { creator, mint: other, created_timestamp: ts - 1, market_cap_usd: 200 }
  const { run } = setup({ coins: [prior, prior, { ...prior, mint }, { ...prior, mint: buyer, created_timestamp: ts + 1 },
    { ...prior, mint: funder, creator: buyer }, { ...prior, mint: account, market_cap_usd: null, fdv_usd: 123 }],
  trades: [sell, sell, trade(2, 'sell', '1'), trade(3, 'sell', '900', buyer), { ...sell, txId: id(4), kind: 'transfer' }] })
  const h = await run()
  assert.equal(h.sold.value, '9007199254.740994')
  assert.equal(h.soldCoverage.value.matched, 2)
  assert.deepEqual(h.history.previous.value.map(t => t.marketCapUsd), ['200', null])
  assert.equal(h.launch.buyers.value, null)
  assert.doesNotThrow(() => JSON.stringify(h))
})

test('Verified creation bounds the launch, deduplicates the creator buy and traces earlier shared funding', async () => {
  const link = (address, fundingAddress, fundingSlot) => ({ address, addressInfo: { fundingAddress, fundingSlot, fundingTx: id(fundingSlot), fundingAmount: 1 } })
  const { run, calls } = setup({ trades: [trade(1, 'buy', '1000000')], jupHolders: [link(creator, funder, 93), link(buyer, other, 95),
    link(other, funder, 92), link(funder, account, 97)], rpc: (m, a) => {
    if (m === 'getBlock') return { signatures: [id(99)] }
    if (m === 'getSignaturesForAddress') return [4, 3, 2, 1].map(i => ({ signature: id(i), slot: 99 + i, err: i === 3 ? {} : null }))
    return a === id(1) ? makeTx(a, 100, [event(creator, 1000000), event(buyer, 1, true, other)], creator) :
      makeTx(a, 101, [event(buyer, 1000000, true, AMM), event(buyer, 500000), event(buyer, 90000, false), event(buyer, 1, true, PUMP, other)])
  } })
  const h = await run(), l = h.launch
  assert.equal(h.creation.value.creator, creator)
  assert.equal(l.buyers.value, 2)
  assert.equal(l.supplyPct.value, 0.25)
  assert.equal(l.evidence.value.length, 3)
  assert.deepEqual(l.funding.value.shared, [{ from: funder, buyers: [creator, buyer] }])
  assert.equal(l.funding.value.paths[1].hops.length, 2)
  assert.equal(calls.find(x => x[0] === 'getBlock')[1], 103)
  assert.equal(calls.find(x => x[0] === 'getSignaturesForAddress')[2].before, id(99))
  await run()
  assert.equal(calls.length, 4)
})

test('Failed RPC does not convert a same-second trade into the creation slot or infer zero sales', async () => {
  const { run } = setup({ trades: [trade(1, 'buy', '1234')], rpc: () => { throw Error('429') } })
  const h = await run()
  assert.equal(h.creation.value, null)
  assert.equal(h.launch.coverage.value.sameSecondCreatorBuy.slot, 100)
  assert.equal(h.launch.coverage.value.startSlot, null)
  assert.equal(h.launch.buyers.value, null)
  assert.equal(h.sold.value, null)
})

test('Verified creator supersedes the indexed wallet in both history and sales', async () => {
  const { run } = setup({ json: async u => {
    const owner = u.includes(buyer) ? buyer : creator
    return u.includes('/trades/') ? { trades: [trade(1, 'buy', '1', owner), trade(2, 'sell', owner === buyer ? '6' : '7', owner)] }
      : { coins: [{ creator: owner, mint: owner === buyer ? funder : other, created_timestamp: ts - 1 }] }
  }, rpc: (m, a) => m === 'getTransaction' ? makeTx(a, 100, [], buyer) : null })
  const h = await run()
  assert.equal(h.history.previous.value[0].mint, funder)
  assert.equal(h.sold.value, '0.000006')
})

test('The creator ATA fallback counts only sell events with a matching mint and owner', async () => {
  const { run } = setup({ rpc: (m, a) => m === 'getSignaturesForAddress' ? a === account ?
    [{ slot: 300, signature: id(1) }, { slot: 299, signature: id(2) }] : [] :
    makeTx(a, 300, a === id(1) ? [event(creator, 7, false, AMM), event(creator, 13, false), event(buyer, 100, false),
      event(creator, 1, false, PUMP, other)] : [{ programId: SPL, parsed: { type: 'transfer' } }]) })
  const h = await run()
  assert.equal(h.sold.value, '0.00002')
  assert.equal(h.soldCoverage.value.matched, 2)
})

test('A skipped boundary slot allows a bounded fallback with partial RPC coverage', async () => {
  const { run, calls } = setup({ creationSlot: 100, metadata: null, creatorAta: null, rpc: (m, a) => {
    if (m === 'getBlock') throw Error('skipped')
    if (m === 'getSignaturesForAddress') return Array.from({ length: 30 }, (_, i) => ({ slot: 101, signature: id(i + 1) }))
    return a === id(30) ? makeTx(a, 101, [event(buyer, 10000)]) : null
  } })
  const h = await run()
  assert.equal(h.launch.coverage.value.foundTx, 30)
  assert.equal(h.launch.coverage.value.sampledTx, 1)
  assert.equal(h.launch.buyers.value, 1)
  assert.equal(calls.length, 6)
})

test('Unavailable sources retain null fields and provenance, distinct from an empty page', async () => {
  const fail = async () => { throw Error('unavailable') }
  const h = await setup({ json: fail, rpc: fail }).run()
  for (const f of [h.creation, h.history.previous, h.sold, h.launch.funding, h.launch.buyers, h.launch.supplyPct, h.launch.evidence]) {
    assert.equal(f.value, null)
    assert.ok(f.source && Number.isFinite(Date.parse(f.at)))
  }
  assert.equal(h.soldCoverage.value.scanned, null)
  assert.equal(h.soldCoverage.value.matched, null)
  assert.deepEqual((await setup().run()).history.previous.value, [])
})

test('Evidence is capped independently of aggregate amounts and cache hits preserve observation times', async () => {
  const trades = Array.from({ length: 30 }, (_, i) => trade(i + 1, 'buy', '1000000'))
  const { run } = setup({ trades, creationSlot: 100 })
  const h = await run(), again = await run()
  assert.equal(h.launch.evidence.value.length, 20)
  assert.equal(h.launch.coverage.value.observedBuys, 30)
  assert.equal(h.launch.supplyPct.value, 3)
  assert.equal(h.launch.evidence.value[0].at, 100)
  assert.equal(h.launch.evidence.value[0].source, 'Pump.fun trades')
  assert.equal(h.sold.at, again.sold.at)
  assert.equal(h.history.previous.at, again.history.previous.at)
})

test('A nearby public timestamp provides a cursor, never an inferred creation slot', async () => {
  for (const verified of [false, true]) {
    const { run, calls } = setup({ metadata: null, creatorAta: null,
      jupHolders: [{ address: buyer, addressInfo: { fundingSlot: 200, fundingBlockTime: new Date(ts + 40000).toISOString() } }],
      rpc: (method, key, cfg) => {
        if (method === 'getBlock') return { signatures: [id(77)], blockTime: ts / 1000 + 4 }
        if (method === 'getSignaturesForAddress' && cfg.before === id(77)) return [{ signature: id(1), slot: 99, blockTime: ts / 1000 }]
        if (method === 'getTransaction') return makeTx(key, 99, [event(buyer, 500000)], verified ? creator : null)
      } })
    const h = await run()
    assert.equal(calls[0][1], 108)
    assert.equal(h.launch.coverage.value.startSlot, verified ? 99 : null)
    assert.equal(h.launch.buyers.value, verified ? 1 : null)
  }
})

test('Missing market caps use the deepest priced pair and never FDV', async () => {
  const { run } = setup({ json: async u => {
    if (u.includes('/trades/')) return { trades: [] }
    if (u.includes('/coins-v2/')) return { coins: [other, buyer].map(mint => ({ creator, mint, created_timestamp: ts - 1000 })) }
    const pair = { chainId: 'solana', baseToken: { address: other }, liquidity: { usd: 77 } }
    return [{ ...pair, marketCap: 501 }, { ...pair, liquidity: { usd: 100 }, marketCap: 550 },
      { ...pair, baseToken: { address: buyer }, fdv: 900 }]
  } })
  const h = await run()
  assert.equal(h.history.previous.value.find(x => x.mint === other).marketCapUsd, '550')
  assert.equal(h.history.previous.value.find(x => x.mint === buyer).marketCapUsd, null)
})
