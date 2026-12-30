import { S, t, toast, $, esc, coin, her, views, usd, sol, big, short, ago, link, pv, pct } from '../ui.js'
import { A, cancel } from '../acct.js'
import { cond, why } from '../order.js'
import { redraw } from '../app.js'

const ox = 'https://solscan.io/tx/', M = (a) => S.by.get(a), left = (ms) => { const s = (ms - Date.now()) / 1e3; return s < 3600 ? t('ago.m', { n: Math.max(1, s / 60 | 0) }) : s < 86400 ? t('ago.h', { n: s / 3600 | 0 }) : t('ago.d', { n: s / 86400 | 0 }) }
const th = (L) => `<thead><tr>${L.map((c) => `<th>${c}</th>`).join('')}</tr></thead>`
const deal = (o, m) => `<a data-go="/trade/${o.token}" href="?p=/trade/${o.token}" class="ord">${coin(m)}<b>${t('ticket.' + o.side)} ${esc(m?.symbol || '')}</b><span>${o.side === 'buy' ? sol(o.amount ?? o.paid) : big(o.amount ?? o.paid)}</span></a>`

export default async function () {
  const none = !A.on, open = A.open.map((o) => { const m = M(o.token), gap = m ? (o.at / +m.marketCapUsd - 1) * 100 : 0; return `<tr><td>${pv(deal(o, m))}</td><td>${pv(cond(o))}</td><td>${pv(pct(gap))}<small>${t('orders.now', { v: usd(m?.marketCapUsd) })}</small></td><td>${pv(left(o.exp))}</td><td><button class="tx" data-x="${o.id}">${t('orders.cancel')}</button></td></tr>` }).join('')
  const hist = A.done.map((o) => { const m = M(o.token); return `<tr><td>${pv(deal(o, m))}</td><td>${o.side === 'buy' ? `${big(o.got)} ${esc(m?.symbol || '')}` : sol(o.got, 3)}</td><td>${t('orders.settled')}</td><td>${ago(o.time)}</td><td><a href="${ox + o.tx}" target="_blank" rel="noopener">${short(o.tx)}</a></td></tr>` }).join('')
  const seen = A.done.map((o) => { const m = M(o.token); return `<tr><td><a href="${ox + o.tx}" target="_blank" rel="noopener">${short(o.tx)}</a></td><td>${t('trade.selora')}</td><td>${t('ticket.' + o.side)} ${esc(m?.symbol || '')} · ${o.side === 'buy' ? sol(o.paid) : big(o.paid)}</td><td>${short(o.nf)}</td><td>${ago(o.time)}</td></tr>` }).join('')
  const html = `<section class="band"><img src="img/paramis.webp" alt="" width="1254" height="1254"><div><h1>${t('orders.h')}</h1><p>${t('orders.p')}</p>${none ? '' : views()}</div></section>
  <div class="sheet">${none ? `<p class="lead">${t('orders.connect')}</p><button class="buy" data-wallet>${t('nav.connect')}</button>` : `
  <div class="own"><h2>${t('orders.open')}</h2>${open ? `<div class="tb"><table class="ot">${th(t('orders.cols'))}<tbody>${open}</tbody></table></div>` : `<p class="empty">${t('orders.none')}</p>`}
  <h2>${t('orders.done')}</h2>${hist ? `<div class="tb"><table class="ot">${th(t('orders.hist'))}<tbody>${hist}</tbody></table></div>` : `<p class="empty">${t('orders.noneH')}</p>`}</div>
  <div class="chn"><h2>Solana</h2><p class="soft">${t('orders.chainP')}</p>${seen ? `<div class="tb"><table class="ot">${th(t('orders.chainCols'))}<tbody>${seen}</tbody></table></div>` : ''}</div>`}</div>`
  function mount(r) {
    r.onclick = (e) => { const b = e.target.closest('[data-x]'); if (b) { b.classList.add('wait'); Promise.resolve(cancel(b.dataset.x)).catch((x) => { b.classList.remove('wait'); toast(why(x)) }) } }
    const f = () => redraw(); document.addEventListener('account', f); return () => { r.onclick = null; document.removeEventListener('account', f) }
  }
  return { html, mount, title: t('title.orders') }
}
