import { copy } from './copy.js'

export const cfg = window.SELORA
export const $ = (q, r = document) => r.querySelector(q)
export const $$ = (q, r = document) => [...r.querySelectorAll(q)]
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const get = (k) => { try { return localStorage.getItem(k) } catch { return null } }
export const save = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
export const load = get

const q = new URLSearchParams(location.search)
export const S = { lang: cfg.draft ? q.get('lang') || get('selora.lang') || 'en' : 'en', priv: q.has('private'), markets: null, by: new Map() }
if (!copy[S.lang]) S.lang = 'en'
// 系统关了动画：停换页和滚动视差这类大幅移动，漂浮、眨眼留着。网址带 ?motion 可以强制全开
if (q.has('motion')) save('selora.motion', '1')
S.calm = matchMedia('(prefers-reduced-motion: reduce)').matches && !q.has('motion') && !get('selora.motion')
document.documentElement.classList.toggle('calm', S.calm)
export const t = (path, vars) => {
  let v = path.split('.').reduce((o, k) => o?.[k], copy[S.lang])
  if (typeof v === 'string' && vars) v = v.replace(/\{(\w)\}/g, (_, k) => vars[k] ?? '')
  return v
}

// 数字：中文用万、亿，英文用 K、M、B
const cut = (n, d) => { const s = n.toFixed(d); return d ? s.replace(/\.?0+$/, '') : s }
export function big(n) {
  n = Number(n); if (!Number.isFinite(n)) return '—'
  const L = S.lang === 'zh' ? [[1e8, '亿'], [1e4, '万']] : [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]
  for (const [k, u] of L) if (Math.abs(n) >= k * .9995) { const v = n / k; return cut(v, v < 10 ? 2 : v < 100 ? 1 : 0) + u }
  return cut(n, n < 10 ? 2 : n < 1000 ? 1 : 0)
}
export const usd = (n) => n == null || n === '' || !Number.isFinite(+n) ? '—' : '$' + big(n)
// SOL 单价可能远小于 1 lamport，按有效位数显示，保留真实的零成交额。
export const solValue = (n) => n == null || n === '' || !Number.isFinite(+n) ? '—' : Number((+n).toPrecision(5)) + ' SOL'
export const marketValue = (dollars, amount, estimated) => dollars == null ? solValue(amount) : (estimated ? '≈' : '') + usd(dollars)
export const money = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function price(n) {
  n = Number(n); if (!Number.isFinite(n) || n <= 0) return '—'
  if (n >= 1) return '$' + n.toFixed(n < 100 ? 3 : 2)
  const z = -Math.floor(Math.log10(n)) - 1, d = n.toFixed(z + 4).slice(2 + z).replace(/0+$/, '')
  return z < 4 ? '$0.' + '0'.repeat(z) + d : `$0.0<sub>${z}</sub>${d}`
}
export const sol = (n, d = 2) => { n = Number(n); return (n && Math.abs(n) < 10 ** -d ? n.toPrecision(2) : n.toFixed(d)) + ' SOL' }
export const pct = (n, d = 1) => n == null || !Number.isFinite(+n) ? '—' : (n > 0 ? '+' : '') + (Math.abs(n) >= 1000 ? Math.round(n).toLocaleString('en-US') : (+n).toFixed(d)) + '%'
export const move = (n) => `<span class="${n > 0 ? 'up' : n < 0 ? 'dn' : ''}">${pct(n)}</span>`
export const short = (a) => a ? a.startsWith('0x') ? a.slice(0, 6) + '…' + a.slice(-4) : a.slice(0, 4) + '…' + a.slice(-4) : ''
export function ago(d) {
  const s = Math.max(1, (Date.now() - (typeof d === 'number' && d < 1e11 ? d * 1e3 : new Date(d))) / 1000)
  return s < 60 ? t('ago.s', { n: s | 0 }) : s < 3600 ? t('ago.m', { n: s / 60 | 0 }) : s < 86400 ? t('ago.h', { n: s / 3600 | 0 }) : t('ago.d', { n: s / 86400 | 0 })
}

// 只有本人能读的字段：切到链上视角时盖一条墨
export const pv = (html) => `<span class="pv">${html}<i></i></span>`
export const coin = (m, c = '') => m?.image ? `<img class="coin ${c}" src="${esc(m.image)}" alt="" loading="lazy">` : `<span class="coin ${c}"></span>`
export const her = (c = '') => `<div class="her ${c}"><img class="up" src="img/up.webp" alt="Selora" width="1400" height="1400"><img class="down" src="img/down.webp" alt="" width="1400" height="1400"></div>`
export const views = () => `<div class="sw" role="group">${['owner', 'chain'].map((v, i) => `<button data-view="${v}" aria-pressed="${S.priv === !!i}">${t('view.' + v)}</button>`).join('')}</div>`
export function setView(p) {
  S.priv = p; document.body.classList.toggle('private', p)
  $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.view === 'chain') === p))
  document.dispatchEvent(new CustomEvent('view'))
}

let tm
export function toast(s) { const e = $('#toast'); e.textContent = s; e.classList.add('on'); clearTimeout(tm); tm = setTimeout(() => e.classList.remove('on'), 2600) }
export async function copyText(s, btn) {
  try { await navigator.clipboard.writeText(s) } catch {
    const a = Object.assign(document.createElement('textarea'), { value: s })
    document.body.append(a); a.select()
    try { if (!document.execCommand('copy')) return } catch { return } finally { a.remove() }
  }
  if (!btn) return toast(t('trade.copied'))
  if (btn.textContent === t('trade.copied')) return
  const w = btn.textContent
  btn.style.minWidth = btn.offsetWidth + 'px'; btn.textContent = t('trade.copied')
  setTimeout(() => { btn.textContent = w; btn.style.minWidth = '' }, 1400)
}

// 弹窗：原生 dialog，点空白处关闭
export function dialog(html, cls = '') {
  const d = document.createElement('dialog'); d.className = cls; d.innerHTML = html; $('#layer').append(d)
  d.addEventListener('click', (e) => { if (e.target === d && !d.dataset.busy || e.target.closest('[data-close]')) shut(d) })
  d.addEventListener('cancel', (e) => { e.preventDefault(); if (!d.dataset.busy) shut(d) })
  d.showModal(); return d
}
export function shut(d) { if (d.dataset.out) return; d.dataset.out = 1; const end = () => { d.close(); d.remove() }; d.addEventListener('animationend', end, { once: true }); setTimeout(end, 260) }

export const base = document.baseURI.replace(/[^/]*$/, '')
export const href = (p) => cfg.draft ? '?p=' + p : p
export const link = (p, s, c = '') => `<a href="${href(p)}" data-go="${p}"${c && ` class="${c}"`}>${s}</a>`
