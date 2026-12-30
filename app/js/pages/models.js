import { t, $, $$, cfg, esc, link, marketValue, price, solValue, usd, move, load, save } from '../ui.js'
import { models, live, official } from '../pad.js'
import { board, count } from './home.js?v=paramis3'
import { meter, copyButton, copyClick } from '../model/common.js'

const B = 'pad.board.', pref = 'paramis.market.view'
const byValue = (field) => (a, b) => {
  const usd = field + 'Usd', key = a[usd] != null && b[usd] != null ? usd : field + 'Sol'
  return (b[key] ?? -1) - (a[key] ?? -1)
}
const sorts = {
  mcap: byValue('marketCap'),
  new: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  volume: byValue('volume24h'),
  params: (a, b) => b.params - a.params,
  curve: (a, b) => (b.curve?.graduated ? -1 : b.curve?.progress || 0) - (a.curve?.graduated ? -1 : a.curve?.progress || 0)
}
let sort = 'mcap', show = 'all', q = ''

function officialTile(m, trending) {
  if (!m) return ''
  const cap = m.marketCapUsd == null && m.marketCapSol == null ? (m.mint ? '—' : 'TBA') : marketValue(m.marketCapUsd, m.marketCapSol)
  const content = `<img class="coin" src="img/icon.png?v=paramis2" alt=""><span class="tile-id"><b>$PARAMIS</b><span>Paramis</span></span><small class="official-tag">Official token</small><span class="tile-value"><span><small>Market cap</small><b>${cap}</b></span><span>${m.change24h==null?'':move(m.change24h)}</span></span>${trending ? '' : `<span class="tile-stage">${esc(m.venue)}${m.mint?'':' · CA TBA'}</span>`}`
  const target = m.mint ? `href="https://pump.fun/coin/${encodeURIComponent(m.mint)}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'
  return `<article class="card tile" data-official data-mint="${esc(m.mint||'')}"><a ${target}>${content}</a>${trending || !m.mint ? '' : copyButton(m.mint)}</article>`
}

function tile(m, trending) {
  const icon = m.image ? `<img class="coin" src="${esc(m.image)}" alt="">` : '<span class="coin"></span>'
  const p = m.curve?.progress == null ? null : Math.round(m.curve.progress * 100)
  const stage = m.curve?.graduated ? t(B + 'grad') : p == null ? '—' : meter(p) + p + '%'
  const name = `<span class="tile-id"><b>$${esc(m.symbol)}</b><span title="${esc(m.name)}">${esc(m.name)}</span></span>`
  const metric = `<span class="tile-value"><span><small>${t('model.mcap')}</small><b>${marketValue(m.marketCapUsd, m.marketCapSol)}</b></span><span title="${t(B + 'cols')[3]}">${move(m.change24h)}</span></span>`
  const content = `${icon}${name}<small>${t('lobby.paramsN', { n: count(m.params) })}</small>${metric}${trending ? '' : `<span class="tile-stage">${stage}</span>`}`
  return `<article class="card tile" data-mint="${esc(m.mint)}">${link('/model/' + encodeURIComponent(m.mint), content)}${trending ? '' : copyButton(m.mint)}</article>`
}

// 调整位置时保留已有卡片、图片、焦点和复制按钮。
function patch(host, html) {
  const doc = document.createElement('template')
  doc.innerHTML = html
  const list = $('tbody', host) || host, next = $('tbody', doc.content) || doc.content
  // 空位没有地址可对，凡是新旧任何一边带空位就整块替换，否则空位会越积越多
  if (list.querySelector(':scope > .hot-empty') || next.querySelector('.hot-empty') || (list.tagName === 'TBODY') !== (next.tagName === 'TBODY')) {
    host.replaceChildren(doc.content); return
  }
  const rows = new Map([...list.children].map((el) => [el.dataset.mint, el]))
  for (const [i, el] of [...next.children].entries()) {
    const key = el.dataset.mint, old = rows.get(key)
    if (old && !old.isEqualNode(el) && (old.hasAttribute('data-official') || el.hasAttribute('data-official'))) {
      old.replaceWith(el)
      rows.delete(key)
      if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null)
      continue
    }
    if (old && !old.isEqualNode(el)) {
      const a = old.matches('article') ? old.firstElementChild : old
      const b = el.matches('article') ? el.firstElementChild : el
      if (!key || a.children.length !== b.children.length) old.innerHTML = el.innerHTML
      else [...b.children].forEach((child, j) => { if (!a.children[j].isEqualNode(child)) a.children[j].replaceWith(child) })
    }
    const node = old || el
    if (list.children[i] !== node) list.insertBefore(node, list.children[i] || null)
    rows.delete(key)
  }
  for (const el of rows.values()) el.remove()
}

export default async function () {
  const params = new URLSearchParams(cfg.draft ? location.search : '')
  let view = (params.get('view') || load(pref)) === 'list' ? 'list' : 'grid'
  if (params.has('q')) q = params.get('q')
  const initial = await models(null)
  const index = new Map((initial || []).map((m) => [m.mint, m]))
  const blank = (n) => '<span class="hot-empty" aria-hidden="true"></span>'.repeat(n)
  const trending = () => {
    const o = official(), first = officialTile(o, true), n = first ? 4 : 5
    return first + (index.size ? [...index.values()].filter(m=>m.mint!==o?.mint).sort(sorts.volume).slice(0, n).map((m) => tile(m, true)).join('') : blank(n))
  }
  function rows() {
    const term = q.trim().replace(/^\$/, '').toLowerCase()
    const o = official()
    const items = [...index.values()].filter((m) => m.mint !== o?.mint && (show === 'all' || (show === 'grad') === !!m.curve?.graduated) &&
      [m.name, m.symbol, m.mint].some((s) => s?.toLowerCase().includes(term))).sort(sorts[sort])
    if (view === 'list') return board(items, items.length, o)
    const first = officialTile(o, false)
    return first + (items.length ? items.map(m=>tile(m,false)).join('') : (q || show!=='all' || !first) ? `<p class="empty">${t(B + (index.size ? 'none' : 'empty'))}</p>` : '')
  }
  const tabs = (k, cur) => Object.entries(t(B + k)).map(([v, s]) => `<button data-${k}="${v}" aria-pressed="${v === cur}">${s}</button>`).join('')
  const intro = `<p class="model-rule">${t(B + 'p')}</p>`
  const html = `<div class="markets all lobby"><header><h1>${t(B + 'h')}</h1>${intro}${link('/launch', t('pad.cta.launch'), 'buy')}</header>
  <p class="service-note" data-service>Checking the launch network…</p>
  <section data-hot hidden><h2>${t('lobby.trending')}</h2><div class="tiles hot-models">${trending()}</div></section>
  <section><h2>${t('lobby.all')}</h2>
  <div class="ctl"><label class="market-search"><input class="find" type="search" value="${esc(q)}" placeholder="${t(B + 'find')}" aria-label="${t(B + 'find')}" spellcheck="false"><kbd>Ctrl K</kbd></label>
  <div class="tabs stages" role="group">${tabs('show', show)}</div><div class="tabs sorts" role="group">${tabs('sort', sort)}</div>
  <div class="layout-choice" role="group">${['grid', 'list'].map((k) => `<button data-layout="${k}" aria-pressed="${view === k}" title="${t('lobby.' + k)}" aria-label="${t('lobby.' + k)}"><i></i></button>`).join('')}</div></div>
  <div data-results class="${view === 'grid' ? 'tiles' : 'market-list'}">${rows()}</div></section></div>`
  function mount(root) {
    const r = $('.lobby', root), input = $('.find', r), results = $('[data-results]', r)
    let turn = 0, pending = null
    const refreshPin = () => draw(true)
    const notice=$('[data-service]', r)
    const describe=()=>import('../service.js').then(m => m.describe(notice,undefined,index.size>0))
    if (initial) describe()
    else notice.textContent='Market data unavailable. Reconnecting…'
    $('[data-hot]', r).hidden = !index.size && !official()
    document.addEventListener('official', refreshPin)
    draw(true)
    function draw(all = false) {
      if (all) patch($('.hot-models', r), trending())
      $('[data-hot]', r).hidden = !index.size && !official()
      results.className = view === 'grid' ? 'tiles' : 'market-list'
      patch(results, rows())
    }
    input.oninput = () => { q = input.value; draw() }
    r.onclick = (e) => {
      if (e.target.closest('.mint-copy')) return copyClick(e)
      const row = e.target.closest('tr[data-mint]')
      if (row && !e.target.closest('a')) return $('a[href]', row)?.click()
      const b = e.target.closest('[data-sort],[data-show],[data-layout]')
      if (!b) return
      if (b.dataset.sort) sort = b.dataset.sort
      if (b.dataset.show) show = b.dataset.show
      if (b.dataset.layout) save(pref, view = b.dataset.layout)
      $$('button', b.parentElement).forEach((x) => x.setAttribute('aria-pressed', x === b))
      draw()
    }
    const keydown = (e) => {
      if (e.target.closest('input,textarea,select,[contenteditable]') || $('dialog[open]')) return
      if (e.key === '/' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); input.focus(); input.select()
      }
    }
    document.addEventListener('keydown', keydown)
    function update(batch) {
      for (const m of batch) {
        if (m.removed) index.delete(m.mint)
        else index.set(m.mint, { ...index.get(m.mint), ...m })
      }
    }
    const close = live('', (batch) => { pending?.push(...batch); update(batch); draw(true) }, async () => {
      const id = ++turn
      pending = []
      const items = await models(null)
      if (turn !== id) return
      if (!items) { pending = null; notice.hidden=false; notice.textContent='Market data unavailable. Reconnecting…';return }
      index.clear(); update(items); update(pending); pending = null; draw(true); describe()
    })
    return () => { ++turn; close(); document.removeEventListener('keydown', keydown); document.removeEventListener('official', refreshPin) }
  }
  return { html, mount, title: t('title.models') }
}
