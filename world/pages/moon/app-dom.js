import { COPY } from './copy.js'

const query = new URLSearchParams(location.search)
// 正式站从根目录出；草稿区放在很深的子目录里，路径都从这里起
export const ROOT = new URL(document.baseURI).pathname
export const SNAP = document.documentElement.hasAttribute('data-snapshot')
export const ORIGIN = document.documentElement.dataset.origin || location.origin
export const reduce = matchMedia('(prefers-reduced-motion: reduce)')
export let lang, t
export function language(value) {
  lang = value === 'zh' ? 'zh' : 'en'
  t = COPY[lang]
  document.documentElement.lang = lang
  document.title = t.title
}
let saved
try { saved = localStorage.getItem('selora-lang') } catch {}
language(query.get('lang') || saved || (/^zh/.test(navigator.language) ? 'zh' : 'en'))
export const brand = COPY.en.title
export const local = x => x?.[lang] ?? x?.en ?? x ?? ''
export const short = s => s ? s.slice(0, 7) + '…' + s.slice(-5) : '—'
export const number = n => n == null ? '—' : Number(n).toLocaleString(lang)
export const stamp = v => new Date(v).toLocaleString(lang, { hour12: false })
export function age(time) {
  const s = Math.max(0, (Date.now() - Date.parse(time)) / 1000)
  const [unit, div] = s >= 86400 ? ['day',86400] : s >= 3600 ? ['hour',3600] : s >= 60 ? ['minute',60] : ['second',1]
  return new Intl.RelativeTimeFormat(lang, { style: 'narrow' }).format(-Math.floor(s / div), unit)
}
export function el(tag, cls, ...nodes) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  for (const x of nodes) if (x != null) n.append(x)
  return n
}
export function btn(label, fn, cls = 'btn') {
  const b = el('button', cls, label)
  b.type = 'button'
  b.onclick = fn
  return b
}
export const link = (path, label, cls = 'text') => {
  const a = el('a', cls, label)
  a.href = path
  return a
}
export function field(label, value, cls, placeholder = '') {
  const input = el('input', cls)
  input.value = value
  input.spellcheck = false
  input.autocomplete = 'off'
  input.placeholder = placeholder
  const wrap = el('label', '', el('span', '', label), input)
  return { input, wrap }
}
export function copied(b, value, ok, done) {
  let id
  b.setAttribute('aria-live','polite')
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(value())
      b.textContent = ok
      clearTimeout(id)
      id = setTimeout(() => { b.textContent = done() }, 1400)
    } catch { b.focus() }
  }
  return b
}
export const copy = (label, value, cls) => copied(btn(label, null, cls), value, t.connect.copied, () => label)
export const liveBox = cls => {
  const box = el('div', cls)
  box.setAttribute('aria-live','polite')
  return box
}
export function notice(state, msg) {
  const busy = state === 'loading', empty = state === 'empty'
  const text = msg || (busy ? t.sheet.loading : empty ? t.receipts.empty : state === 'limit' ? t.sheet.limit || String(429) : state === '404' ? t.sheet.notFound : t.sheet.offline)
  const n = el('p', busy ? 'busy' : empty ? 'quiet' : 'error', text)
  n.setAttribute('role', busy || empty ? 'status' : 'alert')
  return n
}
export function showResult(node) {
  if (!node.isConnected || node.closest('[inert]')) return
  const panel = node.closest('.panel')
  if (panel && !node.matches('.matches') && node.offsetHeight < panel.clientHeight) panel.scrollTop = panel.scrollHeight
  else node.scrollIntoView({block:'nearest'})
}
export const failure = e => e.code === 429 ? 'limit' : e.code === 404 ? '404' : 'error'
export function table(head, rows) {
  const tab = el('table'), body = el('tbody')
  const columns = head.map(h => { const cell = el('th', '', h); cell.scope = 'col'; return cell })
  tab.append(el('thead','',el('tr','',...columns)), body)
  const add = cells => body.append(el('tr','',...cells.map((v, i) => {
    const td = el('td', '', v)
    td.dataset.label = head[i]
    return td
  })))
  rows.forEach(add)
  return { tab, add, body }
}
