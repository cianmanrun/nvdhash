import { S, t, cfg, link, dialog, shut, toast, usd, sol, big, esc, coin, her, short, $, $$, pct } from './ui.js'
import { A, place, solBal, wallets, connect, disconnect, deposit, withdraw, walletBal, phrase, backedUp, setBackedUp, restore, merge } from './acct.js'
import { quote } from './api.js'

// 池子没配置时说清楚关着，不让人填完表才发现
const shutdown = !cfg.draft && !cfg.pool, closed = () => toast(t('err.CLOSED'))
export const why = (e) => t('err.' + e?.code) || t('err.OTHER')
export async function estimate(o, m) {
  const buy = o.side === 'buy', keep = 1 - cfg.feeBps / 1e4, r = cfg.relaySol, a = buy ? o.amount * keep - r : o.amount
  if (!(a > 0)) return { out: 0, min: 0, impact: null }
  let out, impact = null
  if (o.type === 'market') { const q = await quote(m, o.side, a); out = +q.amountOut; impact = Math.abs(q.priceImpact) } else { const p = +m.priceSol * o.at / +m.marketCapUsd; out = buy ? a / p : a * p }
  if (!buy) out = Math.max(0, out * keep - r)
  return { out, min: out * (1 - (o.slip ?? 1) / 100), impact }
}
export const cond = (o) => o.type === 'market' ? t('review.at') : t('review.when.' + o.op, { v: usd(o.at) })
export const terms = (o, m) => `${t('ticket.' + o.side)} ${o.side === 'buy' ? sol(o.amount) + ' · ' : big(o.amount) + ' '}${esc(m?.symbol || '')}`
export const expiry = (s) => t('ticket.exp')[s]

export function openWallet(then) {
  const L = wallets()
  const d = dialog(`<div class="dl"><header><h2>${t('wallet.h')}</h2><button class="x" data-close aria-label="${t('review.close')}"></button></header><p class="soft">${t('wallet.p')}</p>
  <ul class="wl">${L.map((w, i) => `<li><button data-w="${i}"><img src="${esc(w.icon)}" alt=""><b>${esc(w.name)}</b><span class="${w.found ? 'on' : ''}">${t(w.found ? 'wallet.detected' : 'wallet.install')}</span></button></li>`).join('')}</ul><p class="err" role="alert"></p></div>`, 'narrow')
  $$('[data-w]', d).forEach((b) => b.onclick = async () => {
    if (d.dataset.busy) return
    const w = L[b.dataset.w]; if (!w.found) return void window.open(w.url, '_blank', 'noopener')
    b.classList.add('wait'); d.dataset.busy = 1
    try { await connect(w); delete d.dataset.busy; shut(d); then?.() } catch (e) { delete d.dataset.busy; b.classList.remove('wait'); $('.err', d).textContent = e?.code === 4001 || e?.code === 'REJECTED' ? t('wallet.rejected') : why(e) }
  })
}
export function openAccount() {
  const d = dialog(`<div class="dl"><header><h2>${esc(A.wallet)}</h2><button class="x" data-close aria-label="${t('review.close')}"></button></header><p class="mono big">${esc(short(A.address))}</p>
  <div class="acts"><button class="ghost" data-copy="${esc(A.address)}">${t('wallet.copy')}</button><a class="ghost" target="_blank" rel="noopener" href="https://solscan.io/account/${encodeURIComponent(A.address)}">${t('wallet.open')}</a>
  ${link('/creator', t('nav.creator'), 'ghost')}
  ${A.on && cfg.platform && A.address === cfg.platform ? link('/admin', t('admin.h'), 'ghost') : ''}
  <button class="ghost" data-off>${t('wallet.disconnect')}</button></div></div>`, 'narrow')
  const close = () => shut(d)
  document.addEventListener('account', close, { once: true })
  d.addEventListener('close', () => document.removeEventListener('account', close), { once: true })
  $('[data-off]', d).onclick = disconnect
}

const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`
const steps = (L) => `<ol class="stages">${L.map((s) => `<li data-s="${s}">${t('review.stage.' + s)}</li>`).join('')}</ol>`
const mark = (d) => (s) => { let hit = false; $$('.stages li', d).forEach((li) => { const me = li.dataset.s === s; if (me) hit = true; li.className = me ? 'now' : hit ? '' : 'ok' }); if (s === 'submit' || s === 'hold') d.classList.add('sealed') }

// 核对窗口：左边链上会记的，右边只有本人能读的
export async function review(o, m) {
  if (!A.on) return openWallet(() => review(o, m))
  if (shutdown) return closed()
  const mk = o.type === 'market', { out, min } = await estimate(o, m)
  const get = (n) => o.side === 'buy' ? `${big(n)} ${esc(m.symbol)}` : sol(n, 3), pay = o.side === 'buy' ? sol(o.amount) : `${big(o.amount)} ${esc(m.symbol)}`
  const left = o.side === 'buy' ? sol(solBal() - o.amount) : sol(solBal() + out)
  const d = dialog(`<div class="rv"><div class="plate">${her()}</div><header><h2>${t('review.h')}</h2><button class="x" data-close aria-label="${t('review.close')}"></button></header>
  <p class="deal">${t('ticket.' + o.side)} ${coin(m)} <b>${esc(m.symbol)}</b></p>
  <div class="two"><section><h3>${t('review.onchain')}</h3><dl>${row(t('review.chain.buyer'), t('trade.selora'))}${row(t('review.chain.' + (o.side === 'buy' ? 'paid' : 'sold')), pay)}${row(t('ticket.expected'), get(out))}${row(t('ticket.min'), get(min))}${row(t('review.cond'), cond(o))}</dl></section>
  <section><h3>${t('review.offchain')}</h3><dl>${row(t('review.own.wallet'), short(A.address))}${row(t('review.own.after'), left)}${row(t('ticket.fee'), (cfg.feeBps / 100).toFixed(2) + '%')}${cfg.relaySol ? row(t('ticket.relay'), sol(cfg.relaySol, 4)) : ''}</dl></section></div>
  <p class="soft note">${t('review.note')}${mk ? '' : ' ' + t('review.hold')}</p><p class="err" role="alert"></p>
  <div class="foot2"><button class="ghost" data-close>${t('review.cancel')}</button><button class="buy" data-ok>${t('review.confirm')}</button></div></div>`, 'wide')
  $('[data-ok]', d).onclick = async () => {
    d.dataset.busy = 1; $('.foot2', d).outerHTML = steps(mk ? ['witness', 'prove', 'submit', 'settle'] : ['witness', 'prove', 'hold']); $('.note', d).hidden = true
    try {
      const r = await place(o, m, mark(d)); delete d.dataset.busy; d.classList.remove('sealed'); d.classList.add('fin'); $('h2', d).textContent = t(r.open ? 'review.placed' : 'review.settled')
      if (!r.open && r.nf) $$('dl', d)[0].lastElementChild.outerHTML = row(t('review.chain.nf'), short(r.nf))
      $('.stages', d).outerHTML = `<div class="foot2"><button class="ghost" data-close>${t('review.close')}</button>${r.open ? `<button class="buy" data-to="/orders">${t('review.orders')}</button>` : `<a class="buy" target="_blank" rel="noopener" href="https://solscan.io/tx/${r.tx}">${t('review.view')}</a>`}</div>`
      const b = $('[data-to]', d); if (b) b.onclick = async () => { shut(d); (await import('./app.js')).go(b.dataset.to) }
    } catch (e) {
      delete d.dataset.busy; d.classList.remove('sealed'); $('.err', d).textContent = why(e)
      const again = e?.code === 'MERGE' && merge
      $('.stages', d).outerHTML = `<div class="foot2"><button class="ghost" data-close>${t('review.close')}</button><button class="buy" data-re>${t(again ? 'review.merge' : 'review.retry')}</button></div>`
      $('[data-re]', d).onclick = async (x) => { if (again) { const b = x.target; b.classList.add('wait'); d.dataset.busy = 1; try { await merge(o.side === 'buy' ? 'sol' : m.address) } catch (y) { delete d.dataset.busy; b.classList.remove('wait'); return void ($('.err', d).textContent = why(y)) } delete d.dataset.busy } shut(d); review(o, m) }
    }
  }
}

const top = (h) => `<header><h2>${h}</h2><button class="x" data-close aria-label="${t('review.close')}"></button></header>`
// 第一次存入之前必须备份：先看 24 个词，再抽三个位置核对
export function backup(then) {
  const W = phrase(), at = [...W.keys()].sort(() => Math.random() - .5).slice(0, 3).sort((a, b) => a - b)
  const d = dialog(`<div class="dl">${top(t('backup.h'))}<p class="soft">${t('backup.p')}</p><ol class="words">${W.map((x) => `<li>${esc(x)}</li>`).join('')}</ol><div class="foot2"><button class="ghost" data-copy="${esc(W.join(' '))}">${t('balance.copyP')}</button><button class="buy" data-ok>${t('backup.next')}</button></div></div>`, 'mid')
  $('[data-ok]', d).onclick = () => {
    $('.dl', d).innerHTML = `${top(t('backup.h2'))}<p class="soft">${t('backup.p2')}</p>${at.map((i) => `<label class="fl"><span>${t('backup.word', { n: i + 1 })}</span><input data-i="${i}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`).join('')}<p class="err" role="alert"></p><button class="buy" data-ok>${t('backup.ok')}</button>`
    const I = $$('input', d), go = async () => { if (I.some((x) => x.value.trim().toLowerCase() !== W[x.dataset.i])) return $('.err', d).textContent = t('backup.bad'); try { await setBackedUp() } catch (e) { return $('.err', d).textContent = why(e) } shut(d); then?.() }
    I[0].focus(); $('[data-ok]', d).onclick = go; d.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
  }
}
export function openRestore() {
  if (!A.on) return openWallet(openRestore)
  if (shutdown) return closed()
  const d = dialog(`<div class="dl">${top(t('balance.restore'))}<p class="soft">${t('balance.restoreP')}</p><textarea class="ph" rows="5" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${t('balance.phrase')}"></textarea><p class="err" role="alert"></p><button class="buy" data-ok>${t('balance.restoreGo')}</button></div>`, 'mid')
  $('[data-ok]', d).onclick = async (e) => {
    const b = e.target; b.classList.add('wait'); d.dataset.busy = 1; $('.err', d).textContent = ''
    try { await restore($('textarea', d).value.trim().toLowerCase().split(/\s+/)); delete d.dataset.busy; shut(d); toast(t('balance.restored')) } catch (e) { delete d.dataset.busy; b.classList.remove('wait'); $('.err', d).textContent = ['PHRASE', 'SEED'].includes(e?.code) ? t('balance.restoreBad') : why(e) }
  }
}

export function funds(kind, asset = 'sol') {
  if (!A.on) return openWallet(() => funds(kind, asset))
  if (shutdown) return closed()
  if (kind === 'dep' && !backedUp()) return backup(() => funds(kind, asset))
  const dep = kind === 'dep', has = Object.keys(A.bal).filter((k) => A.bal[k] > 0), nm = (k) => k === 'sol' ? 'SOL' : S.by.get(k)?.symbol || short(k)
  const d = dialog(`<div class="dl"><header><h2>${t('move.' + kind)}</h2><button class="x" data-close aria-label="${t('review.close')}"></button></header>
  ${dep ? '' : `<label class="fl"><span>${t('move.asset')}</span><select name="a">${has.map((k) => `<option value="${k}"${k === asset ? ' selected' : ''}>${esc(nm(k))}</option>`).join('')}</select></label>`}
  <label class="fl amt"><span>${t('move.amount')}</span><input name="n" inputmode="decimal" autocomplete="off" placeholder="0.00"><button type="button" class="tx" data-max>${t('ticket.max')}</button></label>
  <p class="soft hint"></p>${dep ? '' : `<label class="fl"><span>${t('move.to')}</span><input name="to" autocomplete="off" spellcheck="false" placeholder="${t('move.toPh')}"></label><dl class="recv"></dl>`}
  <p class="soft note">${t(dep ? 'move.warnDep' : 'move.warnWd')}${dep ? '' : ' ' + t('move.suggest')}</p><p class="err" role="alert"></p><button class="buy" data-ok>${t('move.go.' + kind)}</button></div>`, 'narrow')
  const f = (n) => $(`[name=${n}]`, d), cur = () => dep ? 'sol' : f('a').value, top = () => dep ? Math.min(walletBal(), cfg.cap) : A.bal[cur()], E = (k, v) => { $('.err', d).textContent = k ? t('move.err.' + k, v) : ''; return !k }
  const hint = () => $('.hint', d).innerHTML = dep ? `${t('move.wallet')} ${sol(walletBal())}<br>${t('move.cap')} ${sol(cfg.cap)}` : `${t('move.avail')} ${cur() === 'sol' ? sol(top()) : big(top()) + ' ' + esc(nm(cur()))}`
  const fee = () => cur() === 'sol' ? cfg.relaySol : cfg.relaySol / +(S.by.get(cur())?.priceSol || 1), recv = () => { const n = +f('n').value - fee(), e = $('.recv', d); if (e) e.innerHTML = !cfg.relaySol ? '' : `<div><dt>${t('ticket.relay')}</dt><dd>${cur() === 'sol' ? sol(fee(), 4) : big(fee()) + ' ' + esc(nm(cur()))}</dd></div><div><dt>${t('move.recv')}</dt><dd>${n > 0 ? cur() === 'sol' ? sol(n, 4) : big(n) + ' ' + esc(nm(cur())) : '—'}</dd></div>` }
  hint(); recv(); f('n').oninput = recv; if (!dep) f('a').onchange = () => { hint(); recv(); E(cur() !== 'sol' && !S.by.get(cur())?.graduated && 'curve') }
  $('[data-max]', d).onclick = () => { f('n').value = dep ? +(+top()).toFixed(6) : top(); recv(); E() }
  $('[data-ok]', d).onclick = async (e) => {
    const n = +f('n').value
    if (!(n > 0)) return E('amount'); if (dep && n > cfg.cap) return E('cap', { v: cfg.cap }); if (n > (dep ? walletBal() : top()) * 1.0000001) return E('low')
    if (!dep && cur() !== 'sol' && !S.by.get(cur())?.graduated) return E('curve'); if (!dep && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(f('to').value.trim())) return E('to')
    E(); const b = e.target; b.disabled = true; b.classList.add('wait'); d.dataset.busy = 1; const say = () => {}
    try { dep ? await deposit(n, say) : await withdraw(cur(), n, f('to').value.trim(), say); delete d.dataset.busy; $('.dl', d).innerHTML = `<header><h2>${t('move.done.' + kind)}</h2><button class="x" data-close aria-label="${t('review.close')}"></button></header><p class="mono big">${dep ? sol(n) : cur() === 'sol' || !S.by.get(cur()) ? sol(n) : big(n) + ' ' + esc(nm(cur()))}</p><button class="buy" data-close>${t('review.close')}</button>` }
    catch (x) { delete d.dataset.busy; b.disabled = false; b.classList.remove('wait'); $('.err', d).textContent = why(x) }
  }
}
