import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { meter } from '../../sol/client/order.mjs'
import { base58 } from '../../app/pool/wire.mjs'
import { token } from './meter.mjs'
import { fakeKeys } from './seal-fake.mjs'
import { ai } from './index.mjs'
import { Fault } from '../common.mjs'

export async function listen(port, fn, trace = []) {
  const server = createServer((req, res) => {
    const row = { port, path: req.url, headers: req.headers, body: '', reply: '' }
    trace.push(row)
    req.on('data', b => { row.body += b.toString() })
    for (const name of ['write', 'end']) {
      const original = res[name]
      res[name] = function (chunk, ...args) {
        if (chunk) row.reply += chunk.toString()
        return original.call(this, chunk, ...args)
      }
    }
    res.on('finish', () => { row.responseHeaders = res.getHeaders() })
    const u = new URL(req.url, 'http://localhost')
    fn(req, res, u.pathname, u.searchParams).catch(e => {
      if (res.headersSent) return res.destroy()
      const f = e instanceof Fault ? e : new Fault('UNAVAILABLE', 'The request could not be completed.', 502)
      res.writeHead(f.status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { code: f.code, message: f.message } }))
    })
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
}

export async function lab({ dir = ':memory:', knownRoot, files } = {}) {
  const keys = await fakeKeys(), trace = [], chain = new Map(), paid = []
  const env = { AI_PAYEE: base58(Buffer.from(token(), 'hex')), AI_DATA_DIR: dir, AI_SOL_USD: 100, AI_UNIT_LAMPORTS: 100,
    AI_FREE_TIERS: JSON.stringify([{ tier: '100', allowance: 20 }, { tier: '300', allowance: 40 }]),
    AI_DAILY_BUDGET: 45, AI_ASSET_ID: 2, AI_RPM: 5000, NEAR_AI_BASE_URL: 'http://127.0.0.1:41171/v1', NEAR_AI_API_KEY: token() }
  const model = 'z-ai/glm-5.3-flash', origin = 'http://127.0.0.1:41170'
  let busy = 0, peak = 0, generated = 0, overcharge = false
  const te = await listen(41171, async (req, res, path) => {
    if (path !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer ' + env.NEAR_AI_API_KEY) throw Error()
    let raw = ''
    for await (const c of req) raw += c
    const box = await keys.receive(JSON.parse(raw), req.headers)
    const { messages, stream_options } = box.inner
    if (!stream_options.include_usage || !stream_options.continuous_usage_stats) throw Error()
    const prompt = messages.at(-1).content, slow = prompt.startsWith('slow')
    const id = 'chatcmpl-' + token().slice(0, 12)
    const parts = [
      [2, { reasoning_content: 'reason' }],
      [12, { content: 'Answer ' }],
      [35, { content: prompt.slice(-8) }],
      [56, { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'inspect_token', arguments: '{"mint":' } }] }],
      [90, { tool_calls: [{ index: 0, function: { arguments: '"token"}' } }] }]
    ]
    if (prompt.startsWith('short')) parts.splice(1)
    peak = Math.max(peak, ++busy)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    try {
      for (const [n, delta] of parts) {
        if (res.destroyed) return
        const usage = { prompt_tokens: 80, completion_tokens: n, total_tokens: 80 + n, prompt_tokens_details: { cached_tokens: 10 } }
        const frame = await box.event({ id, choices: [{ index: 0, delta }], usage })
        if (prompt.startsWith('inflate')) frame.usage.completion_tokens += 100, frame.usage.total_tokens += 100
        const wire = 'data: ' + JSON.stringify(frame) + '\r\n\r\n'
        generated++
        res.write(wire.slice(0, 13))
        res.write(wire.slice(13))
        if (prompt.startsWith('abort')) {
          res.end('data: ' + JSON.stringify(await box.abort()) + '\n\ndata: [DONE]\n\n')
          return
        }
        await sleep(slow ? 160 : 3)
      }
      res.end('data: ' + JSON.stringify(await box.end()) + '\n\ndata: [DONE]\n\n')
    } finally { busy-- }
  }, trace)
  const gateway = ai(env, { knownRoot, getMeter: root => chain.get(root),
    closeMeter: async x => {
      const m = chain.get(x.root)
      if (m.status !== 'open' || m.reveal(x.k).slice(-64) !== x.preimage) throw Error()
      paid.push(x)
      m.status = 'closed'
      return { confirmed: true }
    } })
  const stop = await listen(41170, async (req, res, path, q) => {
    if (files && !path.startsWith('/api/')) return files(req, res, path, keys.report)
    if (overcharge && path === '/api/ai/chat') {
      const send = res.write.bind(res)
      res.write = data => send(data.replace(/"need":(\d+)/, (_, n) => '"need":' + (+n + 1)))
    }
    if (!await gateway.route(req, res, path, q)) throw Error()
  }, trace)
  const wallet = { openMeter: ({ lamports, unitLamports, expiresAt, payee }) => {
    const units = lamports / unitLamports, m = { ...meter(units), units, unitLamports, payee, expiresAt, status: 'open', confirmed: true }
    chain.set(m.root.slice(-64), m)
    return m
  } }
  const hooks = { wallet: async () => wallet, request: (path, opts) => fetch(origin + path, opts),
    verifyHardware: async () => ({ key: keys.report, ok: true, checks: [] }) }
  return { origin, model, trace, paid, chain, env, wallet, hooks, report: keys.report,
    stats: () => ({ peak, generated }), inflate(v) { overcharge = v },
    async stop() { await stop(); await gateway.stop(); await te() } }
}
