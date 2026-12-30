// 外壳：页头、路由、换页的过渡、搜索、弹窗。
//   /  同名组          /group/<地址>  一组同名代币     /check/<地址>  合约核对
//   /launch  发币      /connect  接入                  /receipts[/<编号>]  签名记录     /docs[/<章节>]  文档
import * as api from './api.js'
import * as ui from './ui.js'
import { homeView, groupView, checkView, lostView } from './views.js'
import { launchView, connectView, receiptsView, receiptView, docsView, verifier } from './pages.js'

const { SNAP, ENDPOINT, esc, go, short, still, toast, copy, dialog, usd, pic, isAddress } = ui
const root = document.getElementById('view'), $ = (id) => document.getElementById(id)
const state = { sort: 'volume', tokenSort: 'cap', client: 'claude' }      // 访客选过的，页面开着就留着
let active = {}, shown = '', ca = null
const X = 'https://x.com/OnSelora'

const path = () => (SNAP ? new URLSearchParams(location.search).get('p') || '/' : location.pathname)
const parts = (p = path()) => p.replace(/^\/+|\/+$/g, '').split('/').map((s) => { try { return decodeURIComponent(s) } catch { return s } })

function route() {
  const [page, id, more] = parts()
  if (more) return lostView()
  if (!page) return homeView(state)
  if (page === 'group' && id) return groupView(state, id)
  if (page === 'check' && id) return checkView(state, id, verifier)
  if (page === 'receipts') return id ? receiptView(state, id) : receiptsView(state)
  if (page === 'docs') return docsView(state, id) || lostView()
  if (page === 'launch' && !id) return launchView(state)
  if (page === 'connect' && !id) return connectView(state)
  return lostView()
}

function render() {
  active.close?.()
  const [page, id] = parts(), view = route()
  shown = path()
  // 先换页面标记，天空的高度跟着它走
  document.body.dataset.page = page || 'board'
  root.innerHTML = view.html
  document.title = view.title ? `${view.title} | Selora` : 'Selora'
  const mine = {}
  active = mine
  const again = () => { if (active === mine) swap(() => render()) }
  Object.assign(mine, view.mount?.(root, again))
  document.querySelectorAll('.nav a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.page === (page || 'board') || (a.dataset.page === 'board' && /^(group|check)$/.test(page))))
  return id
}

// 换页时整页很快地淡过去，页头和天空不动；被点的那枚代币图从行里飞到下一页的标题旁边
let busy = Promise.resolve()
function swap(change, from) {
  if (!document.startViewTransition || still.matches || document.hidden) return change()
  if (from) from.style.viewTransitionName = 'coin'
  const move = document.startViewTransition(() => {
    if (from) from.style.viewTransitionName = ''
    change()
    const land = from && root.querySelector('.title .pic')
    if (land) land.style.viewTransitionName = 'coin'
  })
  busy = move.finished.catch(() => {}).then(() => { root.querySelectorAll('.title .pic').forEach((x) => { x.style.viewTransitionName = '' }) })
}

const ready = (p) => { const [page, id] = parts(p); return page === 'group' && isAddress(id) ? api.group(id) : page === 'receipts' && id ? api.receipt(id) : null }
let turn = 0
async function visit(to, from) {
  const mine = ++turn, [page, id] = parts(to), here = parts()
  // 同在文档页里换章节，只滚动
  if (page === 'docs' && here[0] === 'docs') {
    if (to !== path()) history.pushState({}, '', ui.to(to))
    const s = id && active.scrollTo?.(id)
    return s ? s.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth' }) : scrollTo({ top: 0, behavior: 'smooth' })
  }
  // 数据多半在鼠标停上去时就开始取了，再等一小会儿能少闪一次骨架
  const job = ready(to)
  if (job) await Promise.race([job.catch(() => {}), new Promise((ok) => setTimeout(ok, 220))])
  if (mine !== turn) return
  if (here[0] === 'group') state.from = here[1]
  history.replaceState({ ...history.state, y: scrollY }, '')
  if (to !== path()) history.pushState({}, '', ui.to(to))
  swap(() => { render(); arrive(); scrollTo(0, 0); land() }, from)
}
// 只有点进新页面时内容才往上落一下，数据到了重画、后退都不动
const arrive = () => { root.classList.add('is-fresh'); setTimeout(() => root.classList.remove('is-fresh'), 600) }
const land = () => { const [page, id] = parts(); if (page === 'docs' && id) active.scrollTo?.(id)?.scrollIntoView() }

history.scrollRestoration = 'manual'
addEventListener('popstate', () => { turn++; swap(() => { render(); scrollTo(0, history.state?.y || 0) }) })
addEventListener('pagehide', () => history.replaceState({ ...history.state, y: scrollY }, ''))
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-go]')
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  visit(a.dataset.go, a.querySelector('.pic'))
})
document.addEventListener('pointerover', (e) => { const a = e.target.closest?.('a[data-go]'); if (a) ready(a.dataset.go)?.catch(() => {}) }, { passive: true })

// ---- 页头页脚
function frame() {
  const { t } = ui, n = t.nav
  $('nav').innerHTML = [['/', 'board', n.board], ['/launch', 'launch', n.launch], ['/receipts', 'receipts', n.receipts], ['/docs', 'docs', n.docs]].map(([p, id, s]) => `<a ${go(p)} data-page="${id}">${s}</a>`).join('')
  $('nav').setAttribute('aria-label', n.pages)
  $('brand').outerHTML = `<a class="brand" id="brand" ${go('/')}><img src="assets/avatar-176.png" width="36" height="36" alt=""><span>Selora</span></a>`
  $('q').placeholder = t.search.placeholder
  $('q').setAttribute('aria-label', t.search.label)
  $('lang').textContent = n.lang
  $('connect').outerHTML = `<a class="btn-quiet" id="connect" ${go('/connect')}>${n.connect}</a>`
  $('foot').innerHTML = `<button class="link" type="button" data-rules>${t.home.how}</button><a class="link" ${go('/docs')}>${n.docs}</a><a class="link" ${go('/receipts')}>${n.receipts}</a><a class="link" href="${X}" target="_blank" rel="noopener">X</a><p>${t.foot}</p>`
  if (ca) { $('ca').hidden = false; $('ca').textContent = `${t.common.ca} ${short(ca)}` }
}
$('xtop').href = X
$('ca').onclick = () => copy(ca, ui.t.common.caCopied)
$('lang').onclick = () => {
  ui.language(ui.lang === 'zh' ? 'en' : 'zh')
  try { localStorage.setItem('selora-lang', ui.lang) } catch {}
  frame(); render()
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-rules]')) dialog(ui.t.rules.h, ui.t.rules.items.map(([h, p]) => `<h3>${h}</h3><p>${p}</p>`).join('')) })
$('dialog').addEventListener('click', (e) => { if (e.target.id === 'dialog' || e.target.closest('[data-close]')) e.currentTarget.close() })

// ---- 搜索：名称或地址。页面上已有的组立刻列出，后端找到的随后补上
const q = $('q'), found = $('found')
let ask = 0, timer, at = -1
const links = () => [...found.querySelectorAll('a')]
const mark = (i) => { const l = links(); at = l.length ? (i + l.length) % l.length : -1; l.forEach((a, n) => a.classList.toggle('is-at', n === at)); l[at]?.scrollIntoView({ block: 'nearest' }) }
const close = () => { found.hidden = true; q.setAttribute('aria-expanded', 'false'); at = -1 }
function list(text, there, waiting) {
  const c = ui.t.search, low = text.toLowerCase()
  if (isAddress(text)) {
    const x = there?.items.find((y) => ui.same(y.address, text))
    found.innerHTML = `<h3>${c.token[0]}</h3><a ${go('/check/' + text)}>${pic(x || { address: text }, 32)}<span><b>${x ? esc(x.name) : c.check}</b><small>${short(text)}</small></span><span class="num">${x ? usd(x.marketCapUsd) : ''}</span></a>`
  } else {
    const g = (api.peek(api.urls.groups)?.items || []).filter((x) => x.count > 1 && (x.name.toLowerCase().includes(low) || x.symbol.toLowerCase().includes(low))).slice(0, 4)
    const items = there?.items.slice(0, 8) || []
    found.innerHTML = (g.length ? `<h3>${c.group[+(g.length > 1)]}</h3>` + g.map((x) => `<a ${go('/group/' + x.top.address)}>${pic(x.top, 32)}<span><b>${esc(x.name)}</b><small>${c.share(ui.num(x.count))}</small></span><span class="num">${usd(x.marketCapUsd)}</span></a>`).join('') : '')
      + (items.length ? `<h3>${c.token[+(items.length > 1)]}</h3>` + items.map((x) => `<a ${go('/check/' + x.address)}>${pic(x, 32)}<span><b>${esc(x.name)}</b><small>${esc(x.symbol)} ${short(x.address)}</small></span><span class="num">${usd(x.marketCapUsd)}</span></a>`).join('') : '')
      || `<p>${waiting ? c.busy : c.empty}</p>`
  }
  found.hidden = false
  q.setAttribute('aria-expanded', 'true')
}
function look() {
  const text = q.value.trim(), mine = ++ask
  clearTimeout(timer)
  if (!text) return close()
  at = -1
  list(text, null, true)
  timer = setTimeout(() => api.search(text).then((d) => { if (mine === ask) list(text, d) }).catch(() => { if (mine === ask) list(text, null) }), 220)
}
q.addEventListener('input', look)
q.addEventListener('focus', () => { if (q.value.trim() && found.hidden) look() })
q.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!found.hidden) mark(at < 0 ? (e.key === 'ArrowDown' ? 0 : -1) : at + (e.key === 'ArrowDown' ? 1 : -1)) }
  else if (e.key === 'Enter') (links()[at] || links()[0])?.click()
  else if (e.key === 'Escape') { close(); q.blur() }
})
found.addEventListener('click', (e) => { if (e.target.closest('a')) { ask++; clearTimeout(timer); close(); q.value = ''; q.blur() } })
document.addEventListener('click', (e) => { if (!e.target.closest('#find')) close() })

frame()
render()
land()
api.live((type, d) => {
  if (type === 'status' && d.ca && d.ca !== ca) { ca = d.ca; frame(); }
  active.live?.(type, d)
})
api.status().then((s) => { if (s.ca) { ca = s.ca; frame() } }).catch(() => {})
document.documentElement.dataset.ready = '1'
