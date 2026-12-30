import { once } from 'node:events'
import { createHmac } from 'node:crypto'
import { Fault, sha, isMint } from '../common.mjs'
import { clientIp } from '../limit.mjs'
import { ledger, bad, token } from './meter.mjs'
import { events } from '../../app/js/ai/wire.js'
import { charge, fill, count, units } from '../../app/js/ai/meter.js'
import { models } from '../../app/js/ai/prices.js'
import { solana } from './solana.mjs'
export { models }

function settings(env) {
  const field = (name, fallback, min = 1, max = 1e9) => {
    const v = Number(env['AI_' + name] ?? fallback)
    if (!count(v) || v < min || v > max) throw Error('Invalid AI_' + name)
    return v
  }
  const tiers = JSON.parse(env.AI_FREE_TIERS || '[]'), payee = env.AI_PAYEE || null
  if (!Array.isArray(tiers) || tiers.some(t => !/^[1-9]\d{0,19}$/.test(t.tier) || BigInt(t.tier) >= 1n << 64n ||
    typeof t.tier === 'number' && !count(t.tier) ||
    !count(t.allowance) || !t.allowance || t.allowance > 1e9)) throw Error('Invalid AI_FREE_TIERS')
  if (payee && !isMint(payee)) throw Error('Invalid AI_PAYEE')
  const ttl = field('TTL', 3600, 60, 86400)
  return { dir: env.AI_DATA_DIR || env.DATA_DIR || './data', payee, tiers, ttl, unitLamports: field('UNIT_LAMPORTS', 1000),
    assetId: field('ASSET_ID', 0, 0, 0xffffffff), budget: field('DAILY_BUDGET', 0, 0),
    margin: field('CLOSE_MARGIN', Math.min(240, Math.floor(ttl / 2)), 5, ttl - 1), idle: field('IDLE', 300), tick: field('TICK', 5, 1, 30),
    rpm: field('RPM', 300), trust: /^(1|true)$/i.test(env.TRUST_PROXY || '') }
}

function throttle(cfg, now) {
  let day, salt
  const clients = new Map()
  return req => {
    const t = now(), d = Math.floor(t / 86400)
    if (day !== d) { salt = token(); day = d; clients.clear() }
    const id = createHmac('sha256', salt).update(clientIp(req, cfg.trust)).digest('hex')
    const b = clients.get(id)
    if (!b || t >= b.end) {
      if (clients.size >= 100000) {
        for (const [k, v] of clients) if (t >= v.end) clients.delete(k)
        if (clients.size >= 100000) throw new Fault('BUSY', 'The service is at capacity.', 503)
      }
      clients.set(id, { end: t + 60, n: 1 })
    } else if (++b.n > cfg.rpm) throw new Fault('RATE_LIMIT', 'The request limit has been reached.', 429)
  }
}
const upstream = () => new Fault('UPSTREAM', 'The encrypted inference service is unavailable.', 502)
const send = (res, body, code = 200) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}
const event = (name, data) => 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n'
async function json(req, limit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw bad()
  let size = 0
  const parts = []
  for await (const b of req) {
    if ((size += b.length) > limit) throw new Fault('SIZE', 'The request exceeds the size limit.', 413)
    parts.push(b)
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString())
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {}
  throw bad()
}

// 芯片证书按芯片号和固件版本唯一，签发后不变；AMD 对单个 IP 限得很紧（实测退避 10 秒以上），缓存后整站只取一次。浏览器照样自己验签
const certs = new Map(), flying = new Map()
async function fetched(url, ttl) {
  const hit = certs.get(url); if (hit && hit.until > Date.now()) return hit.b
  if (flying.has(url)) return flying.get(url)
  const job = (async () => {
    for (let i = 0; ; i++) {
      const r = await fetch(new URL(url), { redirect: 'error', signal: AbortSignal.timeout(12000) }).catch(() => null)
      if (r?.ok) { const b = Buffer.from(await r.arrayBuffer()); if (certs.size > 256) certs.delete(certs.keys().next().value); certs.set(url, { b, until: Date.now() + ttl }); return b }
      if (hit) return hit.b
      if (i > 1) throw upstream()
      await new Promise((ok) => setTimeout(ok, Math.min(12, +r?.headers.get('retry-after') || 4) * 1000))
    }
  })().finally(() => flying.delete(url))
  flying.set(url, job); return job
}
async function kds(res, path, q) {
  const parts = /^\/api\/ai\/kds\/(Milan|Genoa|Turin)\/(cert_chain|crl|[\da-f]+)$/.exec(path)
  if (!parts) throw bad()
  const [, name, id] = parts
  if (id === 'cert_chain' || id === 'crl') {
    if (q.size) throw bad()
  } else {
    const names = ['blSPL', 'teeSPL', 'snpSPL', 'ucodeSPL']
    if (name === 'Turin') names.push('fmcSPL')
    if (id.length !== (name === 'Turin' ? 16 : 128) || q.size !== names.length ||
      names.some(k => !/^\d{1,3}$/.test(q.get(k)) || +q.get(k) > 255)) throw bad()
  }
  const url = new URL('https://kdsintf.amd.com/vcek/v1/' + name + '/' + id)
  url.search = q.toString()
  const b = await fetched(url.href, id === 'crl' ? 36e5 : id === 'cert_chain' ? 864e5 : 2592e6)
  res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
  res.end(b)
}

const fixed = { 'x-encryption-version': '4', 'x-key-mode': 'ephemeral', 'x-signing-algo': 'ml-dsa-65', 'x-no-aliasing': 'true' }
function envelope(body, headers) {
  const model = models.find(m => m.id === body.model), ct = body.encrypted_request, pin = headers['x-model-pub-key']
  if (!model || Object.keys(body).length !== 3 || body.stream !== true || typeof ct !== 'string' ||
    ct.length < 2784 || (ct.length - 2272) % 512 || !/^[\da-f]+$/.test(ct) || !/^03[\da-f]{128}$/.test(pin) ||
    Object.keys(fixed).some(k => headers[k] !== fixed[k])) throw bad()
  return { model, pin }
}
function snapshot(m) { return { spent: m.spent, credit: m.total - m.spent, k: m.k } }
function checkOuter(v) {
  const fields = ['encrypted_event', 'encrypted_end', 'encrypted_abort'].filter(k => Object.hasOwn(v, k))
  if (fields.length !== 1 || typeof v[fields[0]] !== 'string' || !/^[\da-f]+$/i.test(v[fields[0]]) ||
    Object.keys(v).some(k => ![fields[0], 'model', 'object', 'created', 'service_tier', 'id', 'usage'].includes(k))) throw upstream()
  return fields[0]
}

export function ai(env = {}, deps = {}) {
  deps = solana(env, deps)
  const cfg = settings(env)
  const available = !!env.NEAR_AI_API_KEY
  const meterAvailable = !!(available && cfg.payee && deps.getMeter && (deps.tx || deps.closeMeter))
  const freeAvailable = !!(available && cfg.assetId && cfg.tiers.length && cfg.budget && deps.knownRoot)
  const base = env.NEAR_AI_BASE_URL || 'https://cloud-api.near.ai/v1'
  if (base !== 'https://cloud-api.near.ai/v1' && !/^http:\/\/127\.0\.0\.1:4117\d\/v1$/.test(base)) throw Error('Invalid NEAR_AI_BASE_URL')
  const book = ledger(cfg, deps), limit = throttle(cfg, book.now)
  const topups = new Map(), shutdown = new AbortController()
  const tick = setInterval(() => book.sweep().catch(() => {}), cfg.tick * 1000)
  tick.unref()
  book.sweep().catch(() => {})
  async function price() {
    const v = Number(deps.solUsd ? await deps.solUsd() : env.AI_SOL_USD)
    if (!Number.isFinite(v) || v < .000001 || v > 1e6) throw new Fault('PRICE', 'The SOL price is unavailable.', 503)
    return Math.round(v * 1e6) / 1e6
  }
  async function requestPay(res, m, need, signal) {
    signal.throwIfAborted()
    const ticket = token(), { promise, resolve, reject } = Promise.withResolvers()
    const abort = () => reject(upstream())
    const timer = setTimeout(abort, 15000)
    topups.set(ticket, { m, need, resolve })
    signal.addEventListener('abort', abort, { once: true })
    try {
      res.write(event('selora-pay', { ticket, need }))
      await promise
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      topups.delete(ticket)
    }
  }

  async function chat(req, res, body, m) {
    const { model, pin } = envelope(body, req.headers)
    const left = m.expires - book.now() - (m.kind === 'meter' ? Math.ceil(cfg.margin / 2) : 0)
    if (left <= 0 || res.destroyed || shutdown.signal.aborted) throw new Fault('SESSION', 'The session has expired.', 401)
    const pay = req.headers['x-selora-pay'], start = m.nanos
    if (!env.NEAR_AI_API_KEY) throw upstream()
    if (pay) book.pay(m, pay)
    if (m.spent >= m.total || units(start, m) > m.spent || m.kind === 'meter' && m.spent >= m.k)
      return send(res, { need: Math.max(m.spent + 1, units(start, m)), error: { code: 'CREDIT', message: 'Additional credit is required.' } }, 402)
    const ac = new AbortController()
    res.once('close', () => ac.abort())
    const signal = AbortSignal.any([ac.signal, shutdown.signal, AbortSignal.timeout(Math.min(180, left) * 1000)])
    try {
      const r = await fetch(base + '/chat/completions', { method: 'POST', signal, redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.NEAR_AI_API_KEY,
          ...fixed, 'x-model-pub-key': pin }, body: JSON.stringify(body) })
      if (!r.ok || r.headers.get('content-type')?.split(';')[0] !== 'text/event-stream') throw upstream()
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
      let usage, terminal, done = false, missing = 0, top = 0
      for await (const { type, data, raw } of events(r.body)) {
        signal.throwIfAborted()
        if (type !== 'message' || done) throw upstream()
        if (data === '[DONE]') {
          if (!terminal) throw upstream()
          done = true
        } else {
          if (terminal) throw upstream()
          const field = checkOuter(data)
          if (field !== 'encrypted_event') terminal = field
          if (field === 'encrypted_event' && !data.usage && ++missing > 8) throw upstream()
          if (data.usage) {
            missing = 0
            const u = fill(data.usage, usage)
            top = Math.max(top, charge(model, u, usage))
            const value = top
            usage = u
            const need = book.record(m, start + value)
            if (need > m.total) {
              res.write(raw)
              res.end(event('selora-error', { code: 'CREDIT', need, ...snapshot(m) }))
              return
            }
            if (m.kind === 'meter' && need > m.k) {
              // 先给客户端认证密文以便独立核费，等待补款时暂停读取后续帧。
              res.write(raw)
              await requestPay(res, m, need, signal)
              continue
            }
          }
        }
        if (!res.write(raw)) await once(res, 'drain', { signal })
      }
      if (!done || !usage && terminal !== 'encrypted_abort') throw upstream()
      res.end(event('selora', snapshot(m)))
    } catch (e) { if (globalThis.AI_DEBUG) console.log('网关错误', e.code, e.message, e.stack.split('\n').slice(1, 5).join(' ⏎ ')); throw e } finally { ac.abort() }
  }

  async function route(req, res, path, query = new URLSearchParams()) {
    if (!path.startsWith('/api/ai/')) return false
    res.setHeader('Cache-Control', 'no-store, no-transform')
    res.setHeader('Referrer-Policy', 'no-referrer')
    limit(req)
    try {
      if (req.method === 'GET' && path.startsWith('/api/ai/kds/')) {
        await kds(res, path, query)
        return true
      }
      if (query.size) throw bad()
      if (req.method === 'GET' && path === '/api/ai/info') {
        const { unitLamports, payee, ttl, tiers } = cfg
        const solUsd = await price().catch(() => null)
        send(res, { models, solUsd, unitLamports, payee, maxUnits: 4096, ttl, tiers,
          available, meterAvailable: !!solUsd && meterAvailable, freeAvailable: !!solUsd && freeAvailable,
          day: Math.floor(book.now() / 86400) })
        return true
      }
      if (req.method !== 'POST') throw new Fault('METHOD', 'This method is not supported.', 405)
      const op = path.slice(8)
      const body = await json(req, op === 'chat' ? 16777216 : op === 'claim' ? 1050000 : 512)
      if (op === 'session' && !meterAvailable || op === 'claim' && !freeAvailable) throw upstream()
      if (op === 'session' && Object.keys(body).length === 1) send(res, await book.session(body.root, await price()))
      else if (op === 'claim' && Object.keys(body).length === 2) send(res, await book.claim(body, await price()))
      else {
        const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization)
        if (!bearer) throw new Fault('SESSION', 'An active AI session is required.', 401)
        const auth = sha(bearer[1])
        if (op === 'pay') {
          const p = topups.get(body.ticket)
          if (!p || p.m.auth !== auth || Object.keys(body).length !== 1) throw bad()
          book.pay(p.m, req.headers['x-selora-pay'], p.need)
          topups.delete(body.ticket)
          p.resolve()
          send(res, { k: p.m.k })
        } else if (op === 'chat') await book.withSession(auth, m => chat(req, res, body, m))
        else if (op === 'close' && !Object.keys(body).length) await book.withSession(auth, async m => {
          await book.settle(m, req.headers['x-selora-pay'])
          send(res, snapshot(m))
        })
        else throw bad()
      }
      return true
    } catch (e) {
      if (e instanceof Fault) throw e
      throw upstream()
    }
  }
  return { route, async stop() { clearInterval(tick); shutdown.abort(); await book.stop() } }
}
