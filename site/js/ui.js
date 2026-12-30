// 每个页面都用的小东西：语言、转义、数字和时间的写法、代币图片、月相、提示条、弹窗、复制。
import { COPY } from './copy.js'

const D = document.documentElement
// 草稿区那份没有后端，页面放在很深的子目录里：数据用录下来的，路径写在 ?p= 里
export const SNAP = D.hasAttribute('data-snapshot')
export const ORIGIN = D.dataset.origin || location.origin
export const ENDPOINT = ORIGIN + '/mcp'
export const still = matchMedia('(prefers-reduced-motion: reduce)')

export let lang, t
export function language(value) {
  lang = value === 'zh' ? 'zh' : 'en'
  t = COPY[lang]
  D.lang = lang
  document.querySelector('meta[name=description]').content = t.description
}
const asked = new URLSearchParams(location.search).get('lang')
let saved
try { if (asked) localStorage.setItem('selora-lang', asked); saved = localStorage.getItem('selora-lang') } catch {}
language(asked || saved || (/^zh/.test(navigator.language) ? 'zh' : 'en'))

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const local = (x) => x?.[lang] ?? x?.en ?? x ?? ''
export const isAddress = (s) => /^0x[\da-f]{40}$/i.test(s)
export const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()
export const short = (a) => (a && a.length > 14 ? a.slice(0, 6) + '…' + a.slice(-4) : a || '')

// 站内链接：正式站是干净路径，草稿版写进 ?p=。点击由 app.js 接管，不重新加载页面
export const to = (path) => (SNAP ? 'index.html?p=' + encodeURIComponent(path) : path)
export const go = (path, attrs = '') => `href="${esc(to(path))}" data-go="${esc(path)}" ${attrs}`

const trim = (n, d) => { const s = n.toFixed(d); return s.includes('.') ? s.replace(/\.?0+$/, '') : s }
const blank = (n) => n == null || n === '' || !Number.isFinite(+n)
export const num = (n) => (blank(n) ? '' : (+n).toLocaleString(t.locale))
export const usd = (v) => {
  if (blank(v)) return ''
  const n = +v
  return '$' + (n >= 1e9 ? trim(n / 1e9, 2) + 'B' : n >= 1e6 ? trim(n / 1e6, 2) + 'M' : n >= 1e4 ? trim(n / 1e3, 1) + 'K' : n >= 1e3 ? Math.round(n).toLocaleString('en-US') : trim(n, n >= 10 ? 0 : 2))
}
export const pct = (x) => (x > 0 && x < .001 ? '<0.1%' : x > .999 && x < 1 ? '>99.9%' : trim(x * 100, x > .1 && x < .99 ? 0 : 1) + '%')
export const amount = (v) => { const n = +v; return blank(v) ? '' : n >= 1e12 ? trim(n / 1e12, 2) + 'T' : n >= 1e9 ? trim(n / 1e9, 2) + 'B' : n >= 1e6 ? trim(n / 1e6, 2) + 'M' : num(n) }
export function span(ms) {
  const m = Math.max(0, ms / 60000), u = t.units
  if (m < 1) return u.now
  if (m < 60) return u.m(Math.floor(m))
  if (m < 1440) return u.h(Math.floor(m / 60))
  return u.d(Math.floor(m / 1440))
}
export const ago = (time) => { const v = Date.parse(time); return Number.isFinite(v) ? t.units.ago(span(Date.now() - v)) : '' }
export const stamp = (time) => new Date(time).toLocaleString(t.locale, { hour12: false })
export const when = (time) => (time ? `<time datetime="${esc(time)}" title="${esc(stamp(time))}">${ago(time)}</time>` : '')

// 代币自己的图只从 Vect 的两个图床取。没有图或者加载失败，用地址算出一张 8×8 的像素图顶上
const made = {}
function drawn(id) {
  if (made[id]) return made[id]
  let h = 2166136261
  for (const ch of id) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0 }
  const rnd = () => { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296 }
  const cv = document.createElement('canvas'), c = cv.getContext('2d'), warm = rnd() > .5
  cv.width = cv.height = 8
  c.fillStyle = '#1b1e3a'; c.fillRect(0, 0, 8, 8)
  for (let y = 1; y < 7; y++) for (let x = 1; x < 4; x++) {
    const v = rnd()
    if (v < .42) continue
    c.fillStyle = v > .84 ? (warm ? '#fdae26' : '#d8dbea') : warm ? '#8c6f86' : '#6d73a6'
    c.fillRect(x, y, 1, 1); c.fillRect(7 - x, y, 1, 1)
  }
  return (made[id] = cv.toDataURL())
}
const hosted = (u) => /^https:\/\/(cdn\.vect\.fun|vect\.fun\/api\/v1\/curve\/images)\//i.test(u || '')
export const pic = (x, size, cls = '') => {
  const id = String(x.address || x.name || '').toLowerCase()
  const photo = hosted(x.image) && !broken.has(x.image)
  return `<img class="pic ${cls}${photo ? ' pic--photo' : ''}" src="${!photo ? drawn(id) : loaded.has(x.image) ? esc(x.image) : BLANK}" ${photo && !loaded.has(x.image) ? `data-photo="${esc(x.image)}"` : ''} data-id="${esc(id)}" width="${size}" height="${size}" alt="" decoding="async" referrerpolicy="no-referrer">`
}
// 原图常常有几百 KB，边下边画会一截一截地出来。快滚到了才开始取，整张解好码再换上去
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const loaded = new Set(), broken = new Set()
const near = new IntersectionObserver((list) => {
  for (const { isIntersecting, target: i } of list) {
    if (!isIntersecting) continue
    near.unobserve(i)
    const url = i.dataset.photo, photo = new Image()
    photo.referrerPolicy = 'no-referrer'
    photo.src = url
    photo.decode().then(() => { loaded.add(url); i.src = url; i.classList.add('is-in') }, () => { broken.add(url); i.classList.remove('pic--photo'); i.src = drawn(i.dataset.id) }).finally(() => i.removeAttribute('data-photo'))
  }
}, { rootMargin: '400px' })
new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) for (const i of n.matches('[data-photo]') ? [n] : n.querySelectorAll('[data-photo]')) near.observe(i) }).observe(document.body, { childList: true, subtree: true })

// 月相：亮的那一块就是旁边写的那个比例。0 是新月，1 是满月
export function moon(f, cls = '') {
  f = Math.max(0, Math.min(1, +f || 0))
  const k = (Math.abs(1 - 2 * f) * 8).toFixed(2)
  const lit = f <= 0 ? '' : f >= 1 ? '<circle cx="8" cy="8" r="8" class="moon__lit"/>' : `<path class="moon__lit" d="M8 0A8 8 0 0 1 8 16A${k} 8 0 0 ${f < .5 ? 0 : 1} 8 0Z"/>`
  return `<svg class="moon ${cls}" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="8" class="moon__dark"/>${lit}</svg>`
}
export const cells = (f, n = 20) => { const on = f <= 0 ? 0 : f >= 1 ? n : Math.min(n - 1, Math.max(1, Math.round(f * n))); return `<span class="cells" aria-hidden="true">${'<i class="on"></i>'.repeat(on)}${'<i></i>'.repeat(n - on)}</span>` }

export const facts = (rows, wide) => `<dl class="facts${wide ? ' facts--wide' : ''}">${rows.filter(Boolean).map(([k, v, id]) => `<div><dt>${k}</dt><dd${id ? ` data-live="${id}"` : ''}>${v === '' || v == null ? '—' : v}</dd></div>`).join('')}</dl>`
export const board = (inner, cls = '') => `<div class="board ${cls}"><div class="board__face">${inner}</div></div>`
export const wait = (w = '60%') => `<i class="wait" style="width:${w}"></i>`

let timer
export function toast(text) {
  const n = document.getElementById('toast')
  n.textContent = text
  n.classList.add('show')
  clearTimeout(timer)
  timer = setTimeout(() => n.classList.remove('show'), 2600)
}
export async function copy(text, said = t.common.copied) {
  try { await navigator.clipboard.writeText(text) } catch {
    // 不是 https 或者被拦时，退回老办法
    const a = document.createElement('textarea')
    a.value = text
    a.style.cssText = 'position:fixed;opacity:0'
    document.body.append(a)
    a.select()
    document.execCommand('copy')
    a.remove()
  }
  toast(said)
}
export function dialog(title, html) {
  const d = document.getElementById('dialog')
  d.querySelector('h2').textContent = title
  d.querySelector('.dialog__body').innerHTML = html
  d.querySelector('[data-close]').textContent = t.common.close
  if (!d.open) d.showModal()
}
export const problem = (e) => `<p class="problem" role="alert">${e?.code === 429 ? t.common.limit : t.common.offline}</p>`
