import { emit } from './bus.js'
import { ROOT, SNAP } from './app-dom.js'

const q = new URLSearchParams(location.search), rpc = 'https://rpc.xlayer.tech'
const precompile = '0x786c617965720000000000000000000000000100'
// 开发入口由截图台原样提供，构建时不把模拟数据编进浏览器模块。
const load = path => import(path)
export const preview = q.get('mock') === '1' ? load('/dev/mock.js') : null
// 草稿区没有后端，用录下来的真实返回；没录过的地址按服务不可用处理
const snap = SNAP ? load(ROOT + 'snapshot.js') : null
export const addressOK = a => /^0x[\da-f]{40}$/i.test(a)
export const receiptOK = id => /^r_\d{6,}$/.test(id)
const error = (code, retry) => Object.assign(new Error(), { code, retry })
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function request(url, body, signal) {
  const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}
  if (preview) return (await preview).request(url, body, signal)
  if (snap && !url.startsWith('http')) {
    await pause(body ? 700 : 60)
    const data = (await snap).DATA[url + (body ? ' ' + JSON.stringify(body).toLowerCase() : '')]
    if (!data) throw error(503)
    return data
  }
  for (let i = 0; ; i++) {
    signal?.throwIfAborted()
    const timer = AbortSignal.timeout(12000)
    opt.signal = signal ? AbortSignal.any([signal, timer]) : timer
    try {
      const r = await fetch(url, opt)
      if (!r.ok) throw error(r.status, r.headers.get('Retry-After'))
      const data = await r.json()
      if (data.error) throw error(502)
      return data
    } catch (e) {
      // 4xx 不重复提交，尤其不能在限流时继续占用额度。
      if (i || signal?.aborted || (e.code >= 400 && e.code < 500 && e.code !== 408)) throw e
      await pause(350)
    }
  }
}

let catalog
export const tools = () => catalog ||= request('/api/tools').then(r => r.tools).catch(e => { catalog = null; throw e })
export const check = (address, signal) => request('/api/check', { address }, signal)
export const busiest = () => request('/api/top').then(r => r.items)
export const names = (name, symbol, signal) => request('/api/names', { name, symbol }, signal)
export const receipt = (id, signal) => request('/api/receipts/' + encodeURIComponent(id), null, signal)
export function receipts(limit, before, tool, signal) {
  const params = new URLSearchParams({ limit })
  if (before) params.set('before', before)
  if (tool) params.set('tool', tool)
  return request('/api/receipts?' + params, null, signal)
}

export async function live() {
  let source, timer, delay = 3000, seen = false
  const mock = preview && await preview
  if (snap) { emit('status', await request('/api/status')); for (const r of (await request('/api/receipts?limit=6')).items.reverse()) emit('receipt', r); return }
  const stop = () => { clearTimeout(timer); source?.close(); source = null }
  function connect() {
    stop()
    if (document.hidden) return
    source = mock ? mock.stream() : new EventSource('/api/live')
    for (const type of ['receipt', 'status']) source.addEventListener(type, e => {
      try {
        const data = JSON.parse(e.data)
        if (type === 'status') seen = true
        delay = 3000
        emit(type, data)
      } catch {}
    })
    source.onerror = () => {
      stop()
      timer = setTimeout(connect, delay)
      delay = Math.min(60000, delay * 2)
    }
  }
  request('/api/status').then(s => { if (!seen) emit('status', s) }).catch(() => {})
  document.addEventListener('visibilitychange', connect)
  addEventListener('pagehide', stop)
  addEventListener('pageshow', e => { if (e.persisted) connect() })
  connect()
}

const sha = async text => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return '0x' + Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')
}
const hex = (s, n) => typeof s === 'string' && s.length === n * 2 + 2 && /^0x[\da-f]+$/i.test(s)
export async function verify(record, altered, signal) {
  const start = performance.now(), { canonical, digest, publicKey, signature, receipt: body } = record
  const finish = (ok, value) => ({ ok, value, ms: Math.round(performance.now() - start), altered })
  // 只验证页面展示的那份正文。先验证原文摘要，再让预编译判断改过一个字节的副本。
  if (!hex(publicKey, 1952) || !hex(signature, 3309) || !hex(digest, 32) || typeof canonical !== 'string') return finish(false)
  const ordered = {}
  for (const k of ['v','id','time','tool','input','output','block','prev']) ordered[k] = body[k]
  if (JSON.stringify(ordered) !== canonical || await sha(canonical) !== digest.toLowerCase()) return finish(false)
  let message = digest
  if (altered) {
    const changed = canonical.replace(/("block":)(\d)/, (_, k, d) => k + (d === '1' ? '2' : '1'))
    if (changed === canonical) return finish(false)
    message = await sha(changed)
  }
  const call = { to: precompile, data: publicKey + signature.slice(2) + message.slice(2), gas: '0x989680' }
  const { result } = await request(rpc, { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [call, 'latest'] }, signal)
  if (!/^0x0{63}[01]$/.test(result)) throw error(502)
  return finish(result.endsWith('1'), result)
}

export async function docs(lang) {
  const mod = await load(preview && q.get('state') === 'docs-structure' ? '/dev/docs-content.js' : ROOT + 'docs-content.js')
  const data = mod.DOCS || mod.default || mod
  const sections = (data[lang] || data).sections
  if (!Array.isArray(sections)) throw error(404)
  return data[lang] || data
}
