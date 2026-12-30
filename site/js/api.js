// 数据层：后端接口、实时推送、在浏览器里直接连 X Layer 验签。
import { SNAP } from './ui.js'

const RPC = 'https://rpc.xlayer.tech', PRECOMPILE = '0x786c617965720000000000000000000000000100'
const snap = SNAP ? import(new URL('snapshot.js', document.baseURI)) : null
const fault = (code) => Object.assign(new Error('HTTP ' + code), { code })
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms))

async function request(url, body, signal) {
  if (snap && !url.startsWith('http')) {
    await pause(body ? 600 : 40)
    const data = (await snap).get(url, body)
    if (!data) throw fault(url.startsWith('/api/receipts/') || url.startsWith('/api/group/') ? 404 : 503)
    return structuredClone(data)
  }
  for (let i = 0; ; i++) {
    signal?.throwIfAborted()
    const stop = AbortSignal.timeout(15000)
    try {
      const r = await fetch(url, { signal: signal ? AbortSignal.any([signal, stop]) : stop, ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
      if (!r.ok) throw fault(r.status)
      const data = await r.json()
      if (data.error) throw fault(502)
      return data
    } catch (e) {
      // 4xx 不重复提交，被限流时尤其不能继续占额度
      if (i || signal?.aborted || (e.code >= 400 && e.code < 500)) throw e
      await pause(350)
    }
  }
}

// 读过的先留着：回到上一页立刻有内容，过了期再悄悄换新的
const kept = new Map()
export const peek = (url) => kept.get(url)?.data
function read(url, ttl) {
  const k = kept.get(url)
  if (k && (k.job || Date.now() - k.at < ttl)) return k.job || Promise.resolve(k.data)
  const job = request(url).then((data) => { kept.set(url, { data, at: Date.now() }); return data }, (e) => { if (k?.data) kept.set(url, k); else kept.delete(url); throw e })
  kept.set(url, { ...k, job })
  return job
}
export const urls = { groups: '/api/groups', tools: '/api/tools', status: '/api/status', latest: '/api/receipts?limit=6', group: (a) => '/api/group/' + a.toLowerCase(), receipt: (id) => '/api/receipts/' + id }
export const groups = () => read(urls.groups, 30000)
export const group = (a) => read(urls.group(a), 60000)
export const tools = () => read(urls.tools, 60000).then((r) => r.tools)
export const status = () => read(urls.status, 4000)
export const latest = () => read(urls.latest, 4000)
export const receipt = (id) => read(urls.receipt(id), 1e9)
export const search = (q) => request('/api/search?q=' + encodeURIComponent(q))
export const names = (name, symbol, signal) => request('/api/names', { name, symbol }, signal)
export function receipts(before, tool, signal) {
  const q = new URLSearchParams({ limit: 20, ...(before && { before }), ...(tool && { tool }) })
  return request('/api/receipts?' + q, null, signal)
}
// 每次核对都会留一条签名记录，所以同一个地址五分钟内回来看，不重新核对
const checks = new Map()
export const checked = (a) => { const k = checks.get(a.toLowerCase()); return k && Date.now() - k.at < 300000 ? k.data : null }
export async function check(address, fresh) {
  const had = !fresh && checked(address)
  if (had) return had
  const data = await request('/api/check', { address })
  checks.set(address.toLowerCase(), { data, at: Date.now() })
  return data
}

export async function live(on) {
  if (snap) return
  let source, timer, delay = 3000
  const stop = () => { clearTimeout(timer); source?.close(); source = null }
  function open() {
    stop()
    if (document.hidden) return
    source = new EventSource('/api/live')
    for (const type of ['receipt', 'status']) source.addEventListener(type, (e) => { delay = 3000; try { on(type, JSON.parse(e.data)) } catch {} })
    source.onerror = () => { stop(); timer = setTimeout(open, delay); delay = Math.min(60000, delay * 2) }
  }
  document.addEventListener('visibilitychange', open)
  addEventListener('pagehide', stop)
  addEventListener('pageshow', (e) => { if (e.persisted) open() })
  open()
}

const sha = async (text) => '0x' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, '0')).join('')
const hex = (s, n) => typeof s === 'string' && s.length === n * 2 + 2 && /^0x[\da-f]+$/i.test(s)
// 只验页面上展示的那份正文：先核摘要，再让 X Layer 的预编译判断签名。altered 时改掉区块号的一位，应当验不过
export async function verify({ canonical, digest, publicKey, signature, receipt: body }, altered) {
  const start = performance.now(), done = (ok, value) => ({ ok, value, altered, ms: Math.round(performance.now() - start) })
  if (!hex(publicKey, 1952) || !hex(signature, 3309) || !hex(digest, 32) || typeof canonical !== 'string') return done(false)
  const ordered = Object.fromEntries(['v', 'id', 'time', 'tool', 'input', 'output', 'block', 'prev'].map((k) => [k, body[k]]))
  if (JSON.stringify(ordered) !== canonical || (await sha(canonical)) !== digest.toLowerCase()) return done(false)
  const message = altered ? await sha(canonical.replace(/("block":)(\d)/, (_, k, d) => k + (d === '1' ? '2' : '1'))) : digest
  const { result } = await request(RPC, { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: PRECOMPILE, data: publicKey + signature.slice(2) + message.slice(2), gas: '0x989680' }, 'latest'] })
  if (!/^0x0{63}[01]$/.test(result)) throw fault(502)
  return done(result.endsWith('1'), Number(result))
}
