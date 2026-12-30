import { S, t, cfg, $, $$, link, href, setView, save, copyText, esc, shut, short } from './ui.js'
import { A, resume } from './acct.js'
import { openWallet, openAccount } from './order.js'
import { watchOfficial } from './pad.js'
import home from './pages/home.js'
import models from './pages/models.js'
import model from './pages/model.js'

// 静态草稿只在用到费率的页面加载发行模块，行情首屏不加载钱包交易库。
const launch = async () => (await import('./pages/launch.js')).default()
const creator = async () => (await import('./pages/creator.js')).default()
const admin = async () => (await import('./pages/admin.js')).default()
const docs = async slug => (await import('./pages/docs.js')).default(slug)

const modelRoute = cfg.draft ? /^\/model\/([1-9A-HJ-NP-Za-km-z]{32,44}|d[1-9]\d?)$/ : /^\/model\/([1-9A-HJ-NP-Za-km-z]{32,44})$/
const routes = [[/^\/$/, home, 'home'], [/^\/(?:market|models)$/, models, 'market'], [/^\/launch$/, launch, 'launch'], [modelRoute, model, 'market'], [/^\/creator$/, creator, 'creator'], [/^\/admin$/, admin, 'admin'], [/^\/docs(?:\/([\w-]+))?$/, docs, 'docs']]
const here = () => cfg.draft ? new URLSearchParams(location.search).get('p') || cfg.start || '/' : location.pathname.replace(/(.)\/$/, '$1')
let page, off, seq = 0, first = true
const caButton = () => cfg.ca ? `<button class="ca" data-copy="${esc(cfg.ca)}" title="${esc(cfg.ca)}">CA ${esc(short(cfg.ca))}</button>` : ''
document.addEventListener('official', () => {
  if (!$('#nav .ca')) $('#nav [data-wallet]')?.insertAdjacentHTML('beforebegin', caButton())
})

function chrome(key) {
  const n = (k, p) => `<a href="${href(p)}" data-go="${p}"${key === k ? ' aria-current="page"' : ''}>${t('nav.' + k)}</a>`
  $('#nav').innerHTML = `${link('/', 'Selora', 'mark')}<nav>${n('market', '/market')}${n('launch', '/launch')}${n('docs', '/docs')}</nav><a class="opt xl" href="${cfg.x}" target="_blank" rel="noopener" aria-label="Selora on X"><img src="img/x.png" alt="" width="18" height="18"></a>
  <div class="r">${link('/market', t('nav.market'), 'pill' + (key === 'market' ? ' on' : ''))}${link('/launch', t('nav.launch'), 'pill hot')}${caButton()}${cfg.draft ? `<button class="opt" data-lang>${t('nav.lang')}</button>` : ''}<button class="go${A.on ? ' at' : ''}" data-wallet>${A.on ? short(A.address) : t('nav.connect')}</button></div>`
  document.body.dataset.page = key; document.documentElement.lang = S.lang === 'zh' ? 'zh-CN' : 'en'
}
function foot() {
  $('#foot').innerHTML = `<div class="row"><span>${t('foot.p')}</span><nav>${link('/market', t('nav.market'))}${link('/launch', t('nav.launch'))}${link('/docs', t('nav.docs'))}<a class="xl" href="${cfg.x}" target="_blank" rel="noopener" aria-label="Selora on X"><img src="img/x.png" alt="" width="16" height="16"></a></nav>${cfg.pool ? `<a target="_blank" rel="noopener" href="https://solscan.io/account/${cfg.pool}">${t('foot.contract')} ${short(cfg.pool)}</a>` : ''}</div><div class="big" aria-hidden="true">SELORA</div>`
}

export async function go(p, { push = true, keep = false } = {}) {
  const my = ++seq, r = routes.map(([re, f, k]) => [p.match(re), f, k]).find((x) => x[0]), mod = r?.[1], key = r?.[2] || 'none'
  const next = mod ? await mod(r[0][1], p) : { html: `<section class="blank"><h1>${t('foot.nf')}</h1>${link('/', t('foot.home'), 'buy')}</section>`, title: 'Selora' }
  if (my !== seq) return
  if (push && here() !== p) history.pushState(null, '', cfg.draft ? '?p=' + p : p)
  const paint = () => {
    off?.(); off = null; page = p; chrome(key); $('#main').innerHTML = next.html; document.title = next.title || 'Selora'; setView(S.priv); lines()
    if (!keep) scrollTo(0, 0); off = next.mount?.($('#main')) || null; stick()
  }
  if (!first && !keep && document.startViewTransition && !S.calm) await document.startViewTransition(paint).updateCallbackDone.catch(() => {}); else paint()
  first = false; reveal()
}
export const redraw = () => go(page, { push: false, keep: true })

// 标题按词切开，逐个从线下升起
function lines() { $$('#main h1, #main h2').forEach((h) => { if (h.dataset.l || h.closest('.sheet, .below, .own, .chn') || h.children.length) return; h.dataset.l = 1; h.innerHTML = h.textContent.split(/(\s+)/).map((w, i) => /^\s*$/.test(w) ? w : `<span class="w"><span style="--w:${i >> 1}">${esc(w)}</span></span>`).join('') }) }

// 往下翻时进入视野的段落只动一次
let io
function reveal() {
  io?.disconnect(); io = new IntersectionObserver((L) => L.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { rootMargin: '0px 0px -12% 0px' })
  $$('[data-in], .cover, .band, .docs article, .vault > section').forEach((e) => io.observe(e))
}
const stick = () => $('#nav').classList.toggle('stuck', scrollY > (document.body.dataset.page === 'home' ? innerHeight * .72 : 8))
addEventListener('scroll', stick, { passive: true })

document.addEventListener('error', (e) => { const i = e.target; if (i.classList?.contains('coin')) i.replaceWith(Object.assign(document.createElement('span'), { className: i.className })) }, true)
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'fonts/zh/zh.css' }))

document.addEventListener('click', (e) => {
  const q = (s) => e.target.closest(s); let b
  if ((b = q('[data-go]')) && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); const f = b.closest('dialog'); if (f) shut(f); return go(b.dataset.go) }
  if (b = q('[data-view]')) return setView(b.dataset.view === 'chain')
  if (b = q('[data-copy]')) return copyText(b.dataset.copy, b.children.length ? null : b)
  if (q('[data-wallet]')) return A.on ? openAccount() : openWallet()
  if (q('[data-lang]')) { S.lang = S.lang === 'zh' ? 'en' : 'zh'; save('selora.lang', S.lang); foot(); redraw() }
})
addEventListener('popstate', () => go(here(), { push: false }))
document.addEventListener('account', () => { const b = $('[data-wallet]'); if (b) { b.textContent = A.on ? short(A.address) : t('nav.connect'); b.classList.toggle('at', !!A.on) } })

watchOfficial(); resume(); foot(); await go(here(), { push: false })
document.documentElement.classList.add('ready')
if (cfg.draft && new URLSearchParams(location.search).get('wallet') === 'platform') openAccount()
