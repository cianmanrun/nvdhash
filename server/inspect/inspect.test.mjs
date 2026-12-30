import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { getAddressCodec } from '@solana/addresses'
import { inspect, localServer } from '../inspect.mjs'
import { SPL, ZERO, derive } from './chain.mjs'
import { owners, ranking } from './holders.mjs'
import { network } from './net.mjs'
import seeds from '../seeds.json' with { type: 'json' }

const keys = seeds.map(x => x.a), [mint, creator, venue, locker, vault, tagged] = keys
const codec = getAddressCodec()
const info = { decimals: 6, supply: '1000000000', isInitialized: true, mintAuthority: null, freezeAuthority: creator }
const mintAccount = { owner: SPL, data: { parsed: { type: 'mint', info } } }
const holding = (owner, amount) => ({ owner: SPL, data: { parsed: { type: 'account', info: { owner, mint, tokenAmount: { amount } } } } })
const slot = 955
const snapshot = value => ({ context: { slot }, value })
function stub() {
  const calls = []
  async function json(u) {
    const { hostname, pathname } = new URL(u)
    calls.push(hostname)
    if (hostname === 'api.rugcheck.xyz') return { mint, knownAccounts: { [locker]: { type: 'LOCKER' } } }
    if (hostname === 'api.dexscreener.com') return [{ chainId: 'solana', baseToken: { address: mint }, quoteToken: {}, pairAddress: venue }]
    if (pathname.includes('assets/search')) return [{ id: mint, dev: creator, createdAt: '2026-03-17T12:13:14Z', holderCount: 55 }]
    if (pathname.includes('/holders/')) {
      const [, curve] = await derive(mint)
      const list = [curve, venue, locker, vault, tagged, ZERO, ...keys.slice(6)]
      return { holders: list.map((address, i) => ({ address, amount: 40 - i, tags: address === tagged ? [{ id: 'Pool' }] : [] })) }
    }
    throw Error('Unavailable')
  }
  async function rpc(method, [ids, config]) {
    calls.push(method)
    if (method === 'getMultipleAccounts') {
      if (config.dataSlice) return snapshot(ids.map(a => a !== vault ? null :
        { owner: SPL, data: [Buffer.concat([codec.encode(mint), codec.encode(a)]).toString('base64'), 'base64'] }))
      return snapshot([mintAccount, null, null])
    }
    if (method === 'getTokenAccountsByOwner') return snapshot(['1000000', '200'].map(n => ({ account: holding(creator, n) })))
    if (method === 'getSignaturesForAddress') return []
    throw Error('Unexpected RPC method')
  }
  return { calls, json, rpc }
}
test('concurrent requests coalesce, exclusions precede ranking, multiple creator accounts aggregate exactly', async () => {
  const deps = stub(), service = inspect({}, deps)
  const reads = await Promise.all(Array.from({ length: 12 }, () => service.one(mint)))
  assert.equal(new Set(reads).size, 1)
  const x = reads[0], n = deps.calls.length
  assert.deepEqual(await service.one(mint), x)
  assert.equal(deps.calls.length, n)
  assert.equal(deps.calls.filter(k => k === 'getMultipleAccounts').length, 2)
  assert.equal(x.holders.creatorBalance.value, '1.0002')
  assert.equal(x.holders.count.value, 55)
  assert.deepEqual(x.holders.top20.value.map(v => v.owner), keys.slice(6, 26))
  assert.equal(x.holders.top10Pct.value, 29.5)
  assert.equal(x.issuance.mintAuthorityEnabled.value, false)
  assert.equal(x.issuance.freezeAuthorityEnabled.value, true)
  assert.equal(x.holders.creatorSold.value, null)
  assert.equal(x.liquidity.buyImpactPct.value, null)
  for (const group of [x.issuance, x.holders, x.liquidity, x.launch, x.history]) {
    assert.ok(Object.values(group).every(v => v.at && v.source && v.value !== undefined))
  }
  service.stop()
  await assert.rejects(service.one(mint), { code: 'UNAVAILABLE' })
})

test('RPC fallback merges token accounts and reports insufficient coverage instead of a top ten percentage', async () => {
  const book = await owners({ mint, cache: (k, ms, fn) => fn(), json: async () => null, rpc: async method => {
    if (method === 'getTokenLargestAccounts') return snapshot(keys.slice(3, 6).map(address => ({ address })))
    return snapshot([holding(creator, '1'), holding(creator, '4'), holding(venue, '20')])
  } })
  const h = ranking({ book, m: info, exclude: [venue] })
  assert.equal(h.top10Pct.value, null)
  assert.equal(h.coverage.value.partial, true)
  assert.equal(h.top20.value[0].amount, '0.000005')
})

test('invalid, absent and unavailable mints are distinct HTTP failures without upstream details', async t => {
  const service = inspect({}, { json: async () => { throw Error('private') },
    rpc: async (method, [ids]) => {
      if (method === 'getMultipleAccounts' && ids[0] === mint) return snapshot([null, null, null])
      throw Error('private')
    } })
  const server = localServer(service)
  server.listen(41196, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); service.stop() })
  const url = 'http://127.0.0.1:41196/api/inspect/'
  for (const [key, status, code, method] of [['x', 400, 'INVALID_INPUT'], ['1'.repeat(44), 400, 'INVALID_INPUT'],
    [mint, 404, 'NOT_FOUND'], [venue, 503, 'UNAVAILABLE'], [mint, 405, 'METHOD', 'POST']]) {
    const r = await fetch(url + key, { method }), j = await r.json()
    assert.equal(r.status, status)
    assert.equal(j.error.code, code)
    assert.ok(!j.error.message.includes('private'))
    assert.equal(r.headers.get('cache-control'), 'no-store')
  }
})

test('RPC transport accepts only reads and public HTTPS hosts', async () => {
  let sent = 0
  const net = network({}, { fetch: () => { sent++ } }, new AbortController().signal)
  await assert.rejects(net.rpc('sendTransaction', []))
  await assert.rejects(net.json('https://datapi.jup.ag.invalid/'))
  await assert.rejects(net.json('http://datapi.jup.ag/'))
  assert.equal(sent, 0)
})
