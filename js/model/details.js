import { S, t, esc, short, price, ago, marketValue, solValue, big } from '../ui.js'
import { count } from '../pages/home.js'
import { copyButton, meter, migrationPending } from './common.js'
import { migrationTitle } from './migrate.js'

const M = (k) => t('model.' + k)
const tokenPrice = (m) => m.priceUsd > 0 ? price(m.priceUsd) : !(m.priceSol > 0) ? '—' :
  m.priceSol < 1e-4 ? price(m.priceSol).slice(1) + ' SOL' : solValue(m.priceSol)
const scan = (a, type = 'account') => `https://solscan.io/${type}/${encodeURIComponent(a)}`
const addr = (a) => esc(String(a).length > 12 ? short(String(a)) : a)
const stamp = (v) => new Date(typeof v === 'number' ? v * 1000 : v).toLocaleString(S.lang === 'zh' ? 'zh-CN' : 'en-US')
const external = (url, html, name = '') => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer nofollow"${name ? ` aria-label="${esc(name)}" title="${esc(name)}"` : ''}>${html}</a>`
const address = (a, type) => a ? `<span class="key-link">${external(scan(a, type), addr(a))}${copyButton(a, t('wallet.copy'))}</span>` : '—'
function brand(url, name, img) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.username || u.password) return ''
    return external(u.href, img ? `<img src="img/brands/${img}.png" alt="">` : esc(name), name)
  } catch { return '' }
}
function socials(m) {
  const links = m.links || {}
  return brand(links.huggingface, t('launch.hf'), 'hf-logo') + brand(links.github, t('launch.gh'), 'github-mark') +
    brand(links.x, t('launch.x'), 'x') + brand(links.website, t('launch.site'))
}

export function head(m) {
  const mint = encodeURIComponent(m.mint), pool = encodeURIComponent(m.curve.pool || m.mint)
  return `<div class="identity">${m.image ? `<img class="coin" src="${esc(m.image)}" alt="">` : '<span class="coin"></span>'}
    <div><h1><span>${esc(m.name)}</span></h1><div class="identity-meta"><b>$${esc(m.symbol)}</b>
    <span>${migrationPending(m) ? migrationTitle() : M(m.curve.graduated ? 'graduated' : 'bonding')}</span><span class="key-link">${addr(m.mint)}${copyButton(m.mint)}</span></div></div></div>
    <div class="model-links">${brand(scan(m.mint, 'token'), M('ext.solscan'), 'solscan')}${brand('https://dexscreener.com/solana/' + mint, M('ext.dex'), 'dexscreener')}${brand('https://www.geckoterminal.com/solana/pools/' + pool, M('ext.gecko'), 'geckoterminal')}${socials(m)}</div>`
}
export function stats(m) {
  const val = (k, v) => `<div><dt>${M(k)}</dt><dd>${v}</dd></div>`
  return val('price', tokenPrice(m)) + val('mcap', marketValue(m.marketCapUsd, m.marketCapSol)) +
    val('vol', marketValue(m.volume24hUsd, m.volume24hSol, m.volume24hUsdEstimated)) + val('liq', marketValue(m.liquidityUsd, m.liquiditySol)) + val('params', count(m.params))
}
export function progress(m) {
  const c = m.curve
  if (c.graduated) return `<p>${M('gradNote')}</p>${address(c.pool)}`
  const full = migrationPending(m), p = full ? 100 : Math.min(100, Math.max(0, Number(c.progress) * 100))
  const raised = full ? c.graduationSol : c.raisedSol
  const amount = raised == null ? '—' : t('model.raised', { a: esc(raised), b: esc(c.graduationSol) })
  return `<div><b>${M('curve')}</b><span>${amount}</span></div>${meter(p)}<b>${!full && c.progress == null ? '—' : +p.toFixed(2) + '%'}</b>`
}
export function info(m) {
  const line = (k, v) => `<div><dt>${M(k)}</dt><dd>${v}</dd></div>`
  const revoked = m.verified === true && m.mintAuthority === null && m.freezeAuthority === null
  return `<dl class="kv token-info">
    ${line('about', esc(m.about) || t('trade.none'))}
    ${line('links', `<span class="model-links">${socials(m) || t('trade.none')}</span>`)}
    ${line('creator', address(m.creator))}${line('launched', stamp(m.createdAt))}
    ${line('launchTx', address(m.versions?.[0]?.tx || m.launchTx, 'tx'))}${line('mint', address(m.mint, 'token'))}
    ${line('pool', address(m.curve.pool))}${line('supply', count(m.supply))}${line('decimals', esc(m.decimals))}
    ${line('authorities', revoked ? M('revoked') : '—')}</dl>`
}

function table(type, cols, rows) {
  return `<table class="dt ${type}"><thead><tr>${cols.map((v) => `<th scope="col">${v}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((cells) => `<tr>${cells.map((v, i) => `<td data-label="${esc(cols[i])}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
export function top(items, m, partial = false) {
  const notice = partial ? `<p class="note">${M('holdersPartial')}</p>` : ''
  if (!items?.length) return notice || `<p class="empty">${M('noHolders')}</p>`
  return notice + table('holders-table', M('holderCols'), items.map(({ address: a, amount, pct, kind }, i) => {
    const tag = kind === 'curve' ? M('curveAcct') : kind === 'pool' ? M('pool') : ''
    const holder = `<span class="key-link">${addr(a)}${copyButton(a, t('wallet.copy'))}${brand(scan(a), t('wallet.open'), 'solscan')}</span>${tag ? `<small>${tag}</small>` : ''}`
    return [i + 1, holder, `<span title="${esc(amount)}">${big(amount)}</span>`,
      meter(pct) + (+pct < 0.01 && +pct > 0 ? '&lt;0.01' : (+pct).toFixed(2)) + '%',
      marketValue(m.priceUsd > 0 ? amount * m.priceUsd : null, m.priceSol > 0 ? amount * m.priceSol : null)]
  }))
}
export function history(items) {
  if (!items?.length) return `<p class="empty">${t(items ? 'model.noTrades' : 'trade.busyTrades')}</p>`
  return table('trades-table', M('tradeCols'), items.map((x) => {
    const buy = x.side === 'buy'
    return [`<time title="${stamp(x.time)}">${ago(x.time)}</time>`, `<span class="${buy ? 'up' : 'dn'}">${t(buy ? 'ticket.buy' : 'ticket.sell')}</span>`,
      `<span title="${esc(x.sol)}">${Number(Number(x.sol).toPrecision(5))}</span>`, `<span title="${esc(x.amount)}">${big(x.amount)}</span>`,
      tokenPrice(x), external(scan(x.tx, 'tx'), addr(x.trader), M('view'))]
  }))
}
