import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { ai } from './index.mjs'
import { createAI } from '../../app/js/ai/index.js'
import { Fault } from '../common.mjs'

let now = 21000 * 86400000 - 2000
const api = ai({ AI_DATA_DIR: ':memory:', AI_RPM: '2' }, { now: () => now })
const origin = 'https://selora.invalid'
async function get(path) {
  const u = new URL(path, origin), headers = {}
  let body
  const res = { setHeader(k, v) { headers[k] = v }, writeHead(code, h) { Object.assign(headers, h) }, end(v) { body = v } }
  const req = { method: 'GET', headers: {}, socket: { remoteAddress: '192.0.2.15' } }
  assert(await api.route(req, res, u.pathname, u.searchParams))
  assert(!Object.keys(headers).some(k => /cookie|etag|request-id/i.test(k)))
  return new Response(body, { headers })
}
const real = globalThis.fetch
try {
  const c = createAI({ request: get, wallet: () => assert.fail('Wallet access while unavailable') })
  const info = await c.info()
  assert.equal(info.solUsd, null)
  assert.equal(info.meterAvailable, false)
  await assert.rejects(c.open(1000), { code: 'AI_UNAVAILABLE' })
  await assert.rejects(get('/api/ai/info'), e => e instanceof Fault && e.code === 'RATE_LIMIT' && e.status === 429)
  now += 3000
  assert.equal((await c.info()).models.length, 3)
  const bytes = randomBytes(600)
  let calls = 0
  globalThis.fetch = async (url, opts) => {
    calls++
    assert.equal(url.href, 'https://kdsintf.amd.com/vcek/v1/Turin/0123456789abcdef?blSPL=1&teeSPL=2&snpSPL=3&ucodeSPL=4&fmcSPL=5')
    assert.equal(opts.redirect, 'error')
    return new Response(bytes)
  }
  const base = '/api/ai/kds/Turin/0123456789abcdef?blSPL=1&teeSPL=2&snpSPL=3&ucodeSPL=4&fmcSPL=5'
  assert.deepEqual(Buffer.from(await (await get(base)).arrayBuffer()), bytes)
  now += 61000
  for (const path of [base + '&url=example.org', base.replace('fmcSPL=5', 'fmcSPL=256')])
    await assert.rejects(get(path), { code: 'INVALID_INPUT' })
  assert.equal(calls, 1)
  console.log('disabled billing, rate limit, UTC day reset and KDS byte relay passed')
} finally { globalThis.fetch = real; await api.stop() }


// 真上游命中缓存时首尾帧带缓存数、中间帧不带：费用不能先高后低，客户端和网关要算出同一个数
{
  const { charge, fill, payment } = await import('../../app/js/ai/meter.js'), m = { input: .3, output: 1.2, cache: .006, context: 1e6 }
  const U = [[996, 0, 960], [996, 20], [996, 47, 960]].map(([p, c, k]) => ({ prompt_tokens: p, completion_tokens: c, total_tokens: p + c, ...(k == null ? {} : { prompt_tokens_details: { cached_tokens: k } }) }))
  let prev, top = 0; const seen = []; for (const u of U) { const v = fill(u, prev); top = Math.max(top, charge(m, v, prev)); prev = v; seen.push(top) }
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b)); assert.equal(seen.at(-1), 36 * 300 + 960 * 6 + 47 * 1200)
  const price = { unitLamports: 12500, solUsd: 59 }, bill = payment({ nanos: 0, total: 100, kind: 'free', k: 0 }, price, m, {}); for (const u of U) bill.observe({ usage: u }, { usage: u })
}