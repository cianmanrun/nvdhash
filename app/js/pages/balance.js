import { S, t, $, $$, esc, coin, her, views, usd, money, sol, big, short, ago, move, pv, cfg, copyText, href } from '../ui.js'
import { A, value, phrase, refresh } from '../acct.js'
import { openRestore, why } from '../order.js'
import { redraw } from '../app.js'
import { alive } from '../her.js'

let open = false
export default async function () {
  const on = A.on, rows = Object.entries(A.bal).filter(([, n]) => n > 0).map(([k, n]) => { const m = k === 'sol' ? null : S.by.get(k), v = k === 'sol' ? n * S.sol : n * +(m?.priceUsd || 0); return { k, n, m, v } }).sort((a, b) => b.v - a.v)
  const [w, c] = money(value()).split('.')
  const html = `<div class="vault"><div class="art">${her()}</div><section>
  <h1>${t('balance.h')}</h1>${on ? views() : ''}
  ${on && A.error ? `<p class="lead">${why(A.error.code ? A.error : { code: A.error })}</p><button class="buy" data-sync>${t('review.retry')}</button>` : on ? `<p class="total">${pv(`${w}<small>.${c}</small>`)}</p>
  <div class="acts"><button class="buy" data-funds="dep">${t('balance.deposit')}</button><button class="ghost" data-funds="wd">${t('balance.withdraw')}</button></div>
  <div class="own">${rows.length ? "" : `<p class="empty">${t("balance.empty")}</p>`}<table class="ot bal"${rows.length ? "" : " hidden"}><thead><tr>${t('balance.cols').map((x) => `<th>${x}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map(({ k, n, m, v }) => `<tr><td><span class="ord">${k === 'sol' ? '<img class="coin" src="img/sol.png" alt="">' : coin(m)}<b>${k === 'sol' ? 'SOL' : esc(m?.symbol || short(k))}</b></span></td><td>${pv(k === 'sol' ? n.toFixed(4) : big(n))}</td><td>${pv(money(v))}</td><td>${k === 'sol' ? '' : move(m?.change24h)}</td><td>${k === 'sol' ? `<button class="tx" data-funds="wd" data-asset="sol">${t('balance.withdraw')}</button>` : `<a class="tx" data-go="/trade/${k}" href="${href('/trade/' + k)}">${t('balance.trade')}</a>`}</td></tr>`).join('')}</tbody></table>
  <h2${A.act.length ? '' : ' hidden'}>${t('balance.act')}</h2><table class="ot"${A.act.length ? '' : ' hidden'}><thead><tr>${t('balance.actCols').map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${A.act.slice(0, 8).map((x) => { const m = x.token && S.by.get(x.token), pub = x.kind === 'deposit' || x.kind === 'withdraw'; return `<tr><td>${t('balance.kinds.' + x.kind)}${m ? ' ' + esc(m.symbol) : ''}</td><td>${x.sol != null ? sol(x.sol) : big(x.amount)}</td><td>${t('balance.vis.' + (pub ? 'public' : 'private'))}</td><td>${ago(x.time)}</td></tr>` }).join('')}</tbody></table>
  ${phrase().length ? `<h2>${t('balance.phrase')}</h2><p class="soft">${t('balance.phraseP')}</p>${open ? `<ol class="words">${phrase().map((x) => `<li>${pv(x)}</li>`).join('')}</ol>` : ''}<div class="acts"><button class="ghost" data-ph>${t(open ? 'balance.hide' : 'balance.reveal')}</button>${open ? `<button class="ghost" data-cp>${t('balance.copyP')}</button>` : ''}<button class="ghost" data-rs>${t('balance.restore')}</button></div>` : ''}</div>
  <div class="chn"><h2>${t('balance.chainH')}</h2><p class="soft">${t('balance.chainP')}</p><table class="ot"><thead><tr><th>${t('balance.leaf')}</th><th>${t('balance.commit')}</th><th>${t('trade.cols')[0]}</th></tr></thead><tbody>${A.leaves.slice(0, 10).map((l) => `<tr><td>${l.i}</td><td class="mono">${l.c.slice(0, 22)}…${l.c.slice(-6)}</td><td>${ago(l.time)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="lead">${t('balance.connect')}</p><div class="acts"><button class="buy" data-wallet>${t('nav.connect')}</button><button class="ghost" data-rs>${t('balance.restore')}</button></div>`}</section></div>`
  function mount(r) {
    const calm = alive($('.vault .her', r), [(t, m) => { const e = $('.vault .her', r); if (e) e.style.transform = `translate3d(${m[0] * -5}px, ${Math.sin(t * .62) * 5}px, 0) rotate(${Math.sin(t * .41) * .3}deg)` }])
    const rs = $('[data-rs]', r), sy = $('[data-sync]', r); if (rs) rs.onclick = openRestore; if (sy) sy.onclick = () => { sy.classList.add('wait'); refresh().catch(() => {}).finally(redraw) }; const p = $('[data-ph]', r), c = $('[data-cp]', r); if (p) p.onclick = () => { open = !open; redraw() }; if (c) c.onclick = () => copyText(phrase().join(' '), c)
    const f = () => redraw(); document.addEventListener('account', f); return () => { calm(); document.removeEventListener('account', f) }
  }
  return { html, mount, title: t('title.balance') }
}
