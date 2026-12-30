import { copy } from './copy.js'

export const cfg = window.SELORA
export const $ = (q, r = document) => r.querySelector(q)
export const $$ = (q, r = document) => [...r.querySelectorAll(q)]
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const get = (k) => { try { return localStorage.getItem(k) } catch { return null } }
export const save = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
export const load = get

const q = new URLSearchParams(location.search)
export const S = { lang: 'en', priv: q.has('private'), markets: null, by: new Map() }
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
// The source art stays intact. Clip the black surround along the brim, cheeks and jacket.
const contour = 'M72 1254 Q104 1180 146 1144 Q222 1096 367 1023 C390 968 401 914 443 900 Q429 837 389 797 C318 744 296 721 299 667 Q299 641 329 582 C209 530 146 433 171 367 C188 313 238 306 288 330 C323 348 354 371 391 387 Q400 316 432 273 L483 193 C535 108 582 180 631 177 C691 176 720 114 769 183 Q839 295 852 390 C896 372 956 309 1012 315 C1065 318 1097 379 1073 442 Q1032 545 917 584 C966 664 961 719 858 797 Q811 836 800 900 Q833 914 844 949 Q911 916 961 1057 L934 1048 L945 1065 Q1051 1111 1099 1144 Q1142 1189 1175 1254 Z'
let serial = 0
export const her = (c='', { shades = true } = {}) => {
  const id = 'cowboy'+(++serial)
  const art = '<image width="1254" height="1254" href="img/paramis.webp"/>'
  const lens = 'M320 465 Q326 442 377 441 Q514 428 579 474 Q597 491 577 548 C565 605 527 635 443 628 Q346 623 331 546 Z'
  const shade = (mirror='') => `<g transform="${mirror}">
    <path d="${lens}" fill="url(#${id}-glass)" stroke="#170e0b" stroke-width="18"/>
    <path d="${lens}" fill="none" stroke="#da9346" stroke-width="5"/>
    <path d="M345 480 Q359 453 451 460 L367 543 Q348 533 345 480 M471 461 L492 464 L377 575 L373 565 Z" fill="#fcf5dc" opacity=".13"/>
    <path d="M353 469 Q385 449 478 458" fill="none" stroke="#fff3ce" stroke-width="4" stroke-linecap="round"/>
    <circle cx="336" cy="465" r="5" fill="#ffdf95"/>
  </g>`
  const eye = (mirror='') => `<g transform="${mirror}"><g clip-path="url(#${id}-eye)">
    <g class="lid"><path d="M337 311 H540 V458 Q515 571 394 554 Q348 552 337 504Z" fill="url(#${id}-lid)" stroke="#110e03" stroke-width="9"/></g>
  </g></g>`
  return `<div class="her ${c}"><svg viewBox="0 0 1254 1254" class="cowboy" role="img" aria-label="Paramis cowboy frog" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <clipPath id="${id}-cut"><path d="${contour}"/></clipPath>
    <clipPath id="${id}-eye"><path d="M361 502 C382 477 462 475 511 514 C489 579 350 594 361 502Z"/></clipPath>
    <linearGradient id="${id}-lid" x2="0" y2="1"><stop stop-color="#475614"/><stop offset="1" stop-color="#a2b536"/></linearGradient>
    <linearGradient id="${id}-glass" x2=".21" y2="1"><stop stop-color="#372d34"/><stop offset=".66" stop-color="#0c0c13"/><stop offset="1" stop-color="#231b1f"/></linearGradient>
  </defs>
  <g clip-path="url(#${id}-cut)">${art}
    ${eye()}${eye('translate(1248 0) scale(-1 1)')}
    ${shades ? `<g class="shades">
      <path d="M272 465 L351 474 M539 503 Q624 462 709 503 M897 474 L976 465" stroke="#130e10" stroke-width="26" fill="none"/>
      <path d="M553 498 Q624 465 695 498" stroke="#e4a35a" stroke-width="6" fill="none"/>
      ${shade()}${shade('translate(1248 0) scale(-1 1)')}
    </g>` : ''}
  </g></svg></div>`
}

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
export const href = (p) => cfg.pages || cfg.draft ? '?p=' + p : p
export const link = (p, s, c = '') => `<a href="${href(p)}" data-go="${p}"${c && ` class="${c}"`}>${s}</a>`
