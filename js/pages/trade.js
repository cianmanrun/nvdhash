import { S, t, $, $$, esc, coin, her, views, usd, price, move, pct, sol, big, short, ago, link, cfg, load, save, pv } from '../ui.js'
import { A, solBal, held } from '../acct.js'
import { market, detail, candles, trades, frames, seconds, focus } from '../api.js'
import { alive } from '../her.js'
import { review, openWallet, funds, estimate } from '../order.js'
import { openSearch, go } from '../app.js'
import { parse } from '../parse.js'
import { toOrder } from './home.js'

// 图表库只在进交易页时加载
const lib = () => import('../chart.js')
let mine = load('selora.tf')
const num = (s) => +String(s).replace(/[,$\s]/g, '').replace(/([\d.]+)([kKmMbB万亿])/, (_, n, u) => n * { k: 1e3, m: 1e6, b: 1e9, 万: 1e4, 亿: 1e8 }[u.toLowerCase()]) || 0

export default async function (addr) {
  await 0; const a = addr || load('selora.last') || (S.markets?.find((x) => x.hero === 0) || S.markets?.[0])?.address, m = a && await market(a)
  if (!m) return { html: `<section class="blank"><h1>${t('trade.missing')}</h1>${link('/', t('trade.back'), 'buy')}</section>`, title: 'Paramis' }
  save('selora.last', m.address); lib()
  // 没选过周期时按币的年龄给：新币看分钟，老币看小时，图上才有足够的K线
  const age = (Date.now() - Date.parse(m.createdAt || 0)) / 36e5; let tf = frames.includes(mine) ? mine : age < 8 ? '1m' : age < 30 ? '5m' : age < 120 ? '15m' : age < 900 ? '1h' : '4h'
  const stat = (k, v) => `<div><dt>${t('trade.' + k)}</dt><dd>${v}</dd></div>`, url = (u) => /^https?:\/\//.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 32))}</a>` : u === undefined ? '—' : t('trade.none')
  const o = { side: 'buy', type: 'market', slip: 1, exp: 604800, at: null }
  const info = (m) => `<div><dt>${t('trade.ca')}</dt><dd><button class="tx" data-copy="${m.address}">${short(m.address)}</button></dd></div><div><dt>${t('trade.pool')}</dt><dd>${m.pair ? `<a href="https://solscan.io/account/${esc(m.pair)}" target="_blank" rel="noopener">${short(m.pair)}</a>` : '—'}</dd></div><div><dt>${t('trade.site')}</dt><dd>${url(m.website)}</dd></div><div><dt>${t('trade.x')}</dt><dd>${url(m.twitter)}</dd></div>`
  const html = `<div class="desk"><section class="mainc">
  <header class="tok"><button class="who" data-pick>${coin(m)}<b>${esc(m.symbol)}</b>${m.name === m.symbol ? '' : `<span>${esc(m.name)}</span>`}<i class="car"></i></button>
    <div class="cap"><span class="n" data-cap>${usd(m.marketCapUsd)}</span><span class="d"><span>${t('trade.mcap')}</span><b data-ch>${move(m.change24h)}</b></span></div>
    <dl>${stat('price', `<span data-px>${price(m.priceUsd)}</span>`)}${stat('vol', usd(m.volume24hUsd))}${stat('liq', usd(m.liquidityUsd))}${stat('venue', esc(m.venue || ''))}${stat('age', ago(m.createdAt))}</dl></header>
  <div class="cbar"><span>${t('trade.chart')}</span><div class="tabs" role="group">${frames.map((x) => `<button data-tf="${x}" aria-pressed="${x === tf}">${x}</button>`).join('')}</div></div>
  <div class="chart"></div>
  <div class="below"><section><h2>${t('trade.recent')}</h2><div data-trades><p class="empty">${t('trade.loading')}</p></div></section>
  <section class="info"><h2>${t('trade.about')}</h2><dl><div class="in" data-info>${info(m)}</div></dl></section></div>
</section>
<aside class="ticket"><div class="plate">${her()}</div>${views()}
  <form autocomplete="off"><div class="one"><input name="line" placeholder="${t('ticket.sentence')}" aria-label="${t('ticket.sentence')}" maxlength="300" spellcheck="false"><p class="err" data-lerr></p></div>
  <div class="bs" role="group"><button type="button" data-side="buy">${t('ticket.buy')}</button><button type="button" data-side="sell">${t('ticket.sell')}</button></div>
  <div class="tabs ty" role="group">${['market', 'limit', 'stop'].map((k) => `<button type="button" data-type="${k}">${t('ticket.type.' + k)}</button>`).join('')}</div>
  <label class="fl amt"><span>${t('ticket.amount')}</span><input name="amount" inputmode="decimal" placeholder="0.00"><em data-unit></em></label>
  <div class="q">${[25, 50, 75, 100].map((x) => `<button type="button" data-pc="${x}">${x === 100 ? t('ticket.max') : x + '%'}</button>`).join('')}<span>${t('ticket.avail')} <b data-av></b></span></div>
  <div class="cx" hidden><label class="fl"><span>${t('ticket.trigger')}</span><input name="at" inputmode="decimal"></label><label class="fl"><span>${t('ticket.expiry')}</span><select name="exp">${Object.entries(t('ticket.exp')).map(([k, v]) => `<option value="${k}"${k == o.exp ? ' selected' : ''}>${v}</option>`).join('')}</select></label><p class="soft">${t('ticket.drag')}</p></div>
  <dl class="qt"><div><dt>${t('ticket.expected')}</dt><dd data-out>—</dd></div><div><dt>${t('ticket.min')}</dt><dd data-min>—</dd></div><div><dt>${t('ticket.impact')}</dt><dd data-imp>—</dd></div><div><dt>${t('ticket.slip')}</dt><dd class="sl">${[.5, 1, 3].map((x) => `<button type="button" data-slip="${x}">${x}%</button>`).join('')}</dd></div><div><dt>${t('ticket.fee')}</dt><dd>${(cfg.feeBps / 100).toFixed(2)}%</dd></div>${cfg.relaySol ? `<div><dt>${t('ticket.relay')}</dt><dd>${sol(cfg.relaySol, 4)}</dd></div>` : ''}</dl>
  <p class="err" data-err role="alert"></p><button class="buy" data-go2></button></form></aside></div>`

  function mount(r) {
    const f = $('form', r), F = f.elements, box = $('.chart', r), now = () => S.by.get(m.address) || m; let my = 0, touched = false, ch = null, again = 0, turn = 0
    const face = alive($('.plate .her', r), [])
    const drawK = async (keep) => {
      clearTimeout(again); const id = ++turn, [{ chart }, d] = await Promise.all([lib(), candles(m.address, tf)]); if (!r.isConnected || id !== turn) return
      ch ||= chart(box, { onTrigger: (v) => { o.at = v; F.at.value = big(v); check() } }); const x = now(), L = d?.items
      box.classList.toggle('none', !L?.length); box.dataset.none = t(d ? 'trade.noChart' : 'trade.busyChart'); if (L?.length) { ch.set(L, +x.marketCapUsd / +x.priceUsd, seconds(tf), keep); mark() }
      if (!cfg.draft && (!d || d.stale)) again = setTimeout(() => r.isConnected && drawK(!!L?.length), 8000)
    }
    const mark = () => ch?.trigger(o.type === 'market' ? null : o.at, t('trade.trig'))
    drawK()
    const avail = () => o.side === 'buy' ? solBal() : held(m.address), amount = () => +F.amount.value || 0
    const bad = () => { const n = amount(); if (!n) return 'amount'; if (A.on && n > avail() * 1.0000001) return 'low'; if (o.type !== 'market') { if (!o.at) return 'trigger'; const under = o.at < +now().marketCapUsd, want = (o.type === 'limit') === (o.side === 'buy'); if (under !== want) return o.type + (o.side === 'buy' ? 'Buy' : 'Sell') } return '' }
    async function check() {
      const e = bad(), n = amount(), id = ++my; $('[data-err]', r).textContent = e && (e !== 'amount' || touched) && (n || touched) ? t('ticket.err.' + e) : ''
      mark()
      const set = (a, b, c) => { $('[data-out]', r).innerHTML = a; $('[data-min]', r).innerHTML = b; $('[data-imp]', r).innerHTML = c }
      if (!n) return set('—', '—', '—')
      if (o.type !== 'market' && !o.at) return set('—', '—', '—')
      const u = (x) => x > 0 ? o.side === 'buy' ? big(x) + ' ' + esc(m.symbol) : sol(x, 3) : '—'
      try { const q = await estimate({ ...o, amount: n }, m); if (id === my) set(u(q.out), u(q.min), q.impact == null ? '—' : (q.impact * 100).toFixed(2) + '%') } catch { if (id === my) set('—', '—', '—') }
    }
    function sync() {
      $$('[data-side]', r).forEach((b) => b.setAttribute('aria-pressed', b.dataset.side === o.side)); $$('[data-type]', r).forEach((b) => b.setAttribute('aria-pressed', b.dataset.type === o.type)); $$('[data-slip]', r).forEach((b) => b.setAttribute('aria-pressed', +b.dataset.slip === o.slip))
      $('.cx', r).hidden = o.type === 'market'; $('[data-unit]', r).textContent = o.side === 'buy' ? 'SOL' : m.symbol
      $('[data-av]', r).innerHTML = A.on ? pv(o.side === 'buy' ? sol(solBal()) : big(held(m.address)) + ' ' + esc(m.symbol)) : '—'
      const b = $('[data-go2]', r); b.textContent = !A.on ? t('ticket.connect') : o.side === 'buy' && solBal() <= 0 ? t('ticket.deposit') : t('ticket.review'); check()
    }
    const guess = () => { if (o.type === 'market') return; const lower = (o.type === 'limit') === (o.side === 'buy'); if (!o.at || (o.at < +now().marketCapUsd) !== lower) { o.at = +now().marketCapUsd * (lower ? .8 : 1.25); F.at.value = big(o.at) } }
    f.addEventListener('click', (e) => {
      const q = (k) => e.target.closest(`[data-${k}]`)?.dataset[k]; let v
      if (v = q('side')) { if (v !== o.side) { o.side = v; F.amount.value = '' } guess(); sync() } else if (v = q('type')) { o.type = v; guess(); sync() } else if (v = q('slip')) { o.slip = +v; sync() } else if (v = q('pc')) { const x = avail() * v / 100; if (x) F.amount.value = v === '100' ? avail() : o.side === 'buy' ? +x.toFixed(4) : Math.floor(x); check() }
    })
    F.amount.oninput = check; F.at.oninput = () => { o.at = num(F.at.value); check() }; F.at.onblur = () => { if (o.at) F.at.value = big(o.at) }; F.exp.onchange = () => o.exp = +F.exp.value
    F.line.onkeydown = (e) => {
      if (e.key !== 'Enter') return; e.preventDefault(); const s = F.line.value.trim(), E = $('[data-lerr]', r); if (!s) return
      const M0 = { markets: [m, ...(S.markets || []).filter((x) => x.address !== m.address)], lang: S.lang }; let p = parse(s, M0); if (!p.order.token && !p.problems.some((x) => x.candidates)) p = parse(m.address + ' ' + s, M0)
      const w = p.problems[0]; E.textContent = w ? (w.candidates ? t('line.bad.ambiguous', { n: w.candidates.length }) : t('line.bad.' + w.code) || t('line.bad.other')) : p.missing[0] ? t('line.miss.' + p.missing[0]) : ''; if (E.textContent) return
      const x = toOrder(p.order); if (!x) { E.textContent = t('line.bad.other'); return } const M = S.by.get(x.token); if (M.address !== m.address) return review(x, M)
      Object.assign(o, { side: x.side, type: x.type, at: x.at || null }); F.amount.value = +(+x.amount).toPrecision(8); if (o.at) F.at.value = big(o.at); sync()
    }
    f.onsubmit = (e) => { e.preventDefault(); if (!A.on) return openWallet(); if (o.side === 'buy' && solBal() <= 0) return funds('dep'); touched = true; if (bad()) { check(); return F.amount.focus() } review({ side: o.side, token: m.address, amount: amount(), unit: o.side === 'buy' ? 'sol' : 'token', type: o.type, slip: o.slip, at: o.at, op: (o.type === 'limit') === (o.side === 'buy') ? 'lte' : 'gte', exp: Date.now() + o.exp * 1e3 }, m) }
    $$('[data-tf]', r).forEach((b) => b.onclick = () => { tf = mine = b.dataset.tf; save('selora.tf', tf); $$('[data-tf]', r).forEach((x) => x.setAttribute('aria-pressed', x === b)); drawK() })
    $('[data-pick]', r).onclick = () => openSearch()
    if (!cfg.draft && m.website === undefined) detail(m.address).then((x) => { if (r.isConnected) $('[data-info]', r).innerHTML = info(x) }).catch(() => {})
    const list = () => trades(m.address).then((L) => {
      if (!r.isConnected) return; const C = t('trade.cols')
      $('[data-trades]', r).innerHTML = L?.length ? `<table class="tr"><thead><tr>${C.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${L.slice(0, 14).map((x) => `<tr${x.trader === cfg.pool ? ' class="us"' : ''}><td>${ago(x.time)}</td><td class="${x.side === 'buy' ? 'up' : 'dn'}">${t('ticket.' + x.side)}</td><td>${(+x.sol).toFixed(2)}</td><td>${big(x.amount)}</td><td>${price(x.priceUsd)}</td><td>${x.trader === cfg.pool ? t('trade.selora') : x.tx ? `<a href="https://solscan.io/tx/${esc(x.tx)}" target="_blank" rel="noopener">${short(x.trader)}</a>` : short(x.trader)}</td></tr>`).join('')}</tbody></table>` : `<p class="empty">${t(L ? 'trade.noTrades' : 'trade.busyTrades')}</p>`
    })
    let soon = 0, every = cfg.draft ? 0 : setInterval(() => list(), 20000)
    list(); focus(m.address); if (!cfg.draft) soon = setTimeout(() => { soon = 0; r.isConnected && list() }, 3500) // 先给上次的记录，几秒后换成刚读到的
    const tick = (e) => { const g = e.detail.find((x) => x.address === m.address); if (g) { const x = now(); if (g.add != null) { ch?.tick(+x.marketCapUsd, g.add); if (!soon) soon = setTimeout(() => { soon = 0; r.isConnected && list() }, 1600) } $('[data-cap]', r).textContent = usd(x.marketCapUsd); $('[data-px]', r).innerHTML = price(x.priceUsd); $('[data-ch]', r).innerHTML = move(x.change24h) } }
    document.addEventListener('ticks', tick); document.addEventListener('account', sync); sync()
    return () => { turn++; clearTimeout(again); clearTimeout(soon); clearInterval(every); face?.(); focus(''); ch?.free(); document.removeEventListener('ticks', tick); document.removeEventListener('account', sync) }
  }
  return { html, mount, title: t('title.trade', { s: m.symbol }) }
}
