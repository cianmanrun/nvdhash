import { $, cfg, esc, short, t } from '../ui.js'
import { ledger } from '../pad.js'

const label = k => t('model.' + k)
const integer = n => typeof n === 'string' && /^-?\d{1,20}$/.test(n) ? BigInt(n) : null
function amount(n, signed = false) {
  if (n == null) return '—'
  const digits = String(n < 0n ? -n : n).padStart(10, '0')
  const fraction = digits.slice(-9).replace(/0+$/, '')
  return (n < 0n ? '-' : signed && n ? '+' : '') + digits.slice(0, -9) + (fraction ? '.' + fraction : '') + ' SOL'
}

export function totals(budget) {
  const net = integer(budget?.lamports), spent = integer(budget?.spentLamports)
  // 旧接口只有余额和累计机时，不能用已加载的一页流水代替累计收入。
  const income = integer(budget?.incomeLamports) ?? (net != null && spent != null ? net + spent : null)
  const row = (key, n) => `<div><dt>${label(key)}</dt><dd>${amount(n)}</dd></div>`
  return row('budget', net) + row('budgetIn', income) + row('budgetOut', spent)
}

export function ledgerRows(items) {
  const kinds = label('ledgerKinds'), cols = label('ledgerCols')
  return items.map(({ kind, at, lamports, tx }) => {
    const k = kind === 'hour' ? 'machine' : kind
    const name = Object.hasOwn(kinds, k) ? kinds[k] : ['trading', 'credit'].includes(k) ? label('fee') : esc(kind)
    const time = Number.isInteger(at) && at > 0 && at < 1e11 ? new Date(at * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : '—'
    const link = typeof tx === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(tx)
      ? `<a href="https://solscan.io/tx/${tx}" title="${label('view')}" target="_blank" rel="noopener noreferrer">${short(tx)}</a>` : ''
    return '<tr>' + [time, name, amount(integer(lamports), true), link].map((v, i) =>
      `<td data-label="${esc(cols[i])}">${v}</td>`).join('') + '</tr>'
  }).join('')
}

export function ledgerHTML(m) {
  const open = cfg.draft && new URLSearchParams(location.search).has('ledger')
  return `<dl class="kv" data-budget>${totals(m.budget)}</dl>
    <details class="machine-ledger"${open ? ' open' : ''}><summary>${label('ledger')}</summary>
      <div data-entries><table class="dt ledger-table" hidden>
        <thead><tr>${label('ledgerCols').map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead>
        <tbody></tbody></table><p class="empty" hidden>${label('noLedger')}</p>
        <button type="button" class="ghost" hidden></button></div>
    </details>`
}

export function mountLedger(root, m) {
  const summary = $('[data-budget]', root), details = $('.machine-ledger', root)
  const panel = $('[data-entries]', details), table = $('table', panel), rows = $('tbody', table)
  const empty = $('p', panel), more = $('button', panel)
  let cursor = 0, busy = false, closed = false, revision = 0
  async function read() {
    if (busy || closed) return
    const start = revision
    busy = more.disabled = true
    panel.setAttribute('aria-busy', 'true')
    const page = await ledger(m.mint, cursor, m)
    if (closed) return
    busy = more.disabled = false
    panel.setAttribute('aria-busy', 'false')
    more.hidden = !!page && page.next == null
    more.textContent = t(page ? 'backup.next' : 'review.retry')
    if (!page) return
    if (page.budget && start === revision) summary.innerHTML = totals(page.budget)
    if (page.items.length) {
      rows.insertAdjacentHTML('beforeend', ledgerRows(page.items))
      cursor = page.items.at(-1).id
    }
    table.hidden = !cursor
    empty.hidden = !!cursor
    if (start !== revision && details.open && more.hidden) read()
  }
  more.onclick = read
  details.ontoggle = () => { if (details.open && more.hidden && !cfg.draft) read() }
  read()
  return {
    update(budget) {
      revision++
      if (budget) summary.innerHTML = totals(budget)
      if (details.open && more.hidden) read()
    },
    destroy() { closed = true; details.ontoggle = more.onclick = null }
  }
}
