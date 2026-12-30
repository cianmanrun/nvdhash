import { $, S, cfg, esc, link, short, t } from '../ui.js'
import { A } from '../acct.js'

const label = k => t('admin.' + k)
const valid = n => typeof n === 'string' && /^-?\d{1,40}$/.test(n)
const messages = {
  automatic: ['Automatic migrations', '自动迁移'],
  payer: ['Migration payer', '迁移代付钱包'],
  balance: ['Available balance', '可用余额'],
  shortfall: ['Migration payer balance is insufficient. Additional amount required', '迁移代付余额不足，还需补充'],
  poolShortfall: ['Shortfall for this pool', '本池缺口'],
  cost: ['Transaction cost', '交易花费'],
  pending: ['Pending', '等待处理'],
  sending: ['Submitted', '已提交'],
  retrying: ['Automatic retry scheduled', '等待自动重试'],
  insufficient: ['Paused for funding', '余额不足，迁移暂停'],
  migrated: ['Migrated to DAMM v2', '已迁入 DAMM v2'],
  confirmed: ['Confirmed', '已确认'],
  failed: ['Failed', '失败'],
  expired: ['Expired', '已过期'],
  DISABLED: ['Automatic migration is disabled.', '自动迁移未启用。'],
  PAYER_UNAVAILABLE: ['The migration payer is unavailable.', '迁移代付钱包不可用。'],
  RPC_UNAVAILABLE: ['Migration data is unavailable.', '暂时无法读取迁移数据。'],
  SESSION_EXPIRED: ['The admin session expired. Sign in again to refresh migration data.', '后台会话已过期，请重新登录以更新迁移数据。']
}
const migration = key => Object.hasOwn(messages, key) ? t('admin.migration.' + key) ?? messages[key][S.lang === 'zh' ? 1 : 0] : '—'
const pending = r => r.signature && r.credit == null
function amount(n) {
  if (!valid(n)) return '—'
  const s = n.replace(/^-/, '').padStart(10, '0')
  return (n.startsWith('-') ? '-' : '') + s.slice(0, -9) + ('.' + s.slice(-9)).replace(/\.?0+$/, '')
}
const ticker = m => '$' + esc(m.symbol) + (m.hidden ? ` <span data-admin-hidden>· ${esc(label('hidden') || 'HIDDEN')}</span>` : '')
function model(m) {
  const { mint, name } = m
  const address = typeof mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
  const text = `<b>${ticker(m)}</b><small>${esc(name)}${address ? ' · ' + short(mint) : ''}</small>`
  return address || cfg.draft && /^d[1-9]\d?$/.test(mint) ? link('/model/' + mint, text, 'admin-model') : text
}
function transaction(signature) {
  return typeof signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)
    ? `<a href="https://solscan.io/tx/${signature}" target="_blank" rel="noopener noreferrer">${short(signature)}</a>` : ''
}
function table(data, kind) {
  const rows = data[kind], ledger = kind === 'ledger'
  if (!rows.length) return !ledger && data.errors?.length ? '' : `<p class="soft">${ledger ? t('model.noLedger') : label('noRevenue')}</p>`
  const [name, income, spent, balance, advance] = label('ledgerCols')
  const cols = ledger ? [name, t('model.ledgerKinds.prepay'), label('gradFee'), income, spent, balance, advance]
    : [name, label('curveFees'), label('poolFees'), label('gradFee'), label('total')]
  const keys = ledger ? ['prepay', 'graduation', 'income', 'spent', 'balance', 'advance'] : ['curve', 'pool', 'graduation', 'total']
  const row = (m, title) => `<tr><th scope="row">${title}</th>${keys.map((k, i) =>
    `<td data-label="${esc(cols[i + 1])}">${amount(m[k])}</td>`).join('')}</tr>`
  return `<table class="dt"><thead><tr>${cols.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(m => row(m, model(m))).join('')}</tbody><tfoot>${row(data.totals[kind], label('total'))}</tfoot></table>`
}
function errorKey(e, fallback) {
  if (e?.code === 'rejected') return 'model.err.rejected'
  if (e?.code === 'expired') return 'model.err.failed'
  if (e?.code === 'failed' && e.signature) return 'model.errMore.onchainFailed'
  if (e?.signature || e?.code === 'timeout' || e?.code === 'pending') return 'flow.err.confirm'
  return fallback
}
const failure = e => e ? `<p class="err" role="alert">${ticker(e.model)} · ${t(e.key)} ${transaction(e.signature)}</p>` : ''
const panel = content => `<div class="card admin-line">${content}</div>`
function migrations({ migrations, migrationPayer: p = {} }, retry) {
  const cost = n => amount(typeof n === 'number' && Number.isSafeInteger(n) ? String(n) : n)
  const low = n => cost(n) !== '—' && BigInt(n) > 0n
  const shortage = (n, pool = false) => `<span role="alert" class="err" data-admin-shortfall>${migration(pool ? 'poolShortfall' : 'shortfall')} <b>${cost(n)} SOL</b></span>`
  const aggregate = low(p.shortfallLamports)
  const multiple = migrations.filter(m => m.status !== 'migrated').length > 1
  const address = typeof p.payer === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.payer) ? p.payer : '—'
  const error = p.error || (p.enabled === false && 'DISABLED')
  const rows = migrations.map(m => {
    const expenses = (m.expenses || []).map(tx => `<div class="admin-line" data-admin-expense>
      <span>${migration('cost')} <b>${tx.costLamports == null ? '—' : cost(tx.costLamports) + ' SOL'}</b></span>
      <span>${migration(tx.status)}</span>${transaction(tx.signature)}</div>`).join('')
    return `<div class="admin-line" data-admin-job>${model(m)}<span>${migration(m.status)}</span>
      ${low(m.shortfallLamports) && (multiple || !aggregate) ? shortage(m.shortfallLamports, aggregate) : ''}</div>${expenses}`
  }).join('')
  return `<section class="card" data-admin-migrations>
    <h2>${migration('automatic')}</h2>
    <div class="admin-line"><span>${migration('payer')} <b data-admin-payer>${address}</b></span>
      <span>${migration('balance')} <b data-admin-balance>${cost(p.balanceLamports)} SOL</b></span></div>
    ${error ? `<div class="admin-line"><p class="err" role="alert">${migration(error)}</p>${retry}</div>` : ''}
    ${aggregate ? shortage(p.shortfallLamports) : ''}
    ${rows || (error ? '' : `<p class="soft">${label('noMigrations')}</p>`)}
  </section>`
}
function dashboard(s) {
  const { data, receipts, progress } = s
  const disabled = s.busy || s.loadError ? ' disabled' : ''
  const retry = `<button class="ghost" data-admin-retry${s.busy ? ' disabled' : ''}>${t('review.retry')}</button>`
  if (!data) return panel(`<p class="err" role="alert">${t(s.loadError)}</p>${retry}`)
  const warning = s.loadError || data.errors?.length ? panel(`<p class="err" data-admin-partial role="alert">
    ${t(s.loadError || 'creatorMore.loadError')} ${(data.errors || []).map(ticker).join(', ')}</p>${retry}`) : ''
  const history = receipts.map(({ model: m, signature, credit, unconfirmed }) =>
    `<div class="admin-line" data-admin-receipt><b>${ticker(m)}</b>
    <span>${unconfirmed ? t('flow.err.confirm') : signature ? label('claimed') : t('creatorMore.claimEmpty')}</span>${transaction(signature)}
    ${signature ? `<span>${t('model.ledgerMore.credit')} <b>${credit == null ? '…' : amount(credit) + ' SOL'}</b></span>` : ''}</div>`).join('')
  return `${warning}${migrations(data, retry)}
    <section class="card" data-admin-revenue><div class="admin-line"><h2>${label('revenue')} <small>SOL</small></h2>
      <button class="buy" data-admin-claim${data.revenue.length ? disabled : ' disabled'}>${label('claimAll')}</button></div>
    ${progress ? `<p role="status" data-admin-progress>${t('admin.claiming', progress)} · ${ticker(progress.model)}</p>` : ''}
    ${failure(s.claimError)}${table(data, 'revenue')}${history}
    ${receipts.some(pending) ? `<div><button class="ghost" data-admin-credit${disabled}>${t('review.retry')}</button></div>` : ''}</section>
    <section class="card" data-admin-ledger><h2>${label('ledger')} <small>SOL</small></h2>${table(data, 'ledger')}</section>`
}

export function mountAdmin(root, api, mode) {
  const box = $('[data-admin]', root)
  let epoch = 0, timer, poll
  const allowed = () => cfg.draft ? mode !== 'off' && mode !== 'denied' : !!cfg.platform && A.on && A.address === cfg.platform
  function load() {
    clearTimeout(timer); clearInterval(poll)
    const id = ++epoch, current = () => epoch === id && allowed()
    box.onclick = null
    if (!allowed()) {
      const connect = cfg.draft ? mode === 'off' : !A.on
      box.innerHTML = panel(`<p data-admin-denied>${label('denied')}</p>${connect ?
        `<button class="buy" ${cfg.draft ? 'data-admin-connect' : 'data-wallet'}>${label('connect')}</button>` : ''}`)
      if (cfg.draft && connect) $('[data-admin-connect]', box).onclick = () => { mode = null; load() }
      return
    }
    const s = { ...api.initial, receipts: [...(api.initial?.receipts || [])] }
    let attempts = 0, revision = 0, reading = false
    const show = () => { if (current()) box.innerHTML = dashboard(s) }
    async function read() {
      revision++
      try {
        const data = await api.adminData(current)
        if (!current()) return
        if (!data?.totals?.ledger || !data.totals.revenue ||
          ![data.ledger, data.revenue, data.migrations, data.errors || []].every(rows => Array.isArray(rows) && rows.every(Boolean))) throw Error()
        const hidden = new Set(data.ledger.filter(m => m.hidden).map(m => m.mint))
        s.data = { ...data, migrations: data.migrations.map(m => hidden.has(m.mint) ? { ...m, hidden: true } : m) }
        for (const r of data.receipts || []) {
          if (s.claimError?.signature === r.signature) s.claimError = null
          const old = s.receipts.find(x => x.signature === r.signature)
          if (old) Object.assign(old, r, { unconfirmed: !!r.unconfirmed })
          else s.receipts.push(r)
        }
        s.loadError = null
      } catch (e) { s.loadError = errorKey(e, 'creatorMore.loadError') }
    }
    async function checkCredits() {
      let updated = false
      for (const row of s.receipts.filter(pending)) {
        if (!current()) return
        try {
          const value = await api.claimCredit(row.model.mint, row.signature, current)
          if (valid(value)) { row.credit = value; row.unconfirmed = false; updated = true }
        } catch (e) {
          if (['failed','expired'].includes(e?.code) && e.signature === row.signature) {
            s.claimError = { model: row.model, key: errorKey(e), signature: row.signature }
            s.receipts.splice(s.receipts.indexOf(row), 1)
            updated = true
          }
        }
      }
      if (updated && current()) await read()
    }
    function schedule() {
      if (!current() || cfg.draft || s.loadError || attempts >= 3 || !s.receipts.some(pending)) return
      timer = setTimeout(async () => {
        if (!current() || s.busy) return
        attempts++
        s.busy = true
        show()
        try { await checkCredits() }
        finally { s.busy = false; show(); schedule() }
      }, [3000, 8000, 15000][attempts])
    }
    async function refreshMigrations() {
      if (!current() || document.hidden || reading || s.busy || !s.data) return
      const seq = revision
      reading = true
      try {
        const report = await api.migrationStatus(current)
        if (!current() || seq !== revision || s.busy) return
        Object.assign(s.data, report)
      } catch (e) {
        if (!current() || seq !== revision || s.busy) return
        s.data.migrationPayer = { error: e.code === 'expired' ? 'SESSION_EXPIRED' : 'RPC_UNAVAILABLE' }
      } finally { reading = false }
      const block = $('[data-admin-migrations]', box)
      if (block) block.outerHTML = migrations(s.data, `<button class="ghost" data-admin-retry>${t('review.retry')}</button>`)
    }
    async function claim() {
      const rows = [...s.data.revenue]
      attempts = 0
      s.claimError = null
      for (const [i, m] of rows.entries()) {
        if (!current()) return
        s.progress = { a: i + 1, b: rows.length, model: m }
        show()
        try {
          const { signature, credit } = await api.claimRevenue(m.mint, current)
          s.receipts.push({ model: m, signature, credit })
        } catch (e) {
          s.claimError = { model: m, key: errorKey(e, 'creatorMore.claimError'), signature: e?.signature }
          break
        }
      }
      s.progress = null
      if (current()) await read()
    }
    box.onclick = async event => {
      const b = event.target.closest('button')
      if (!b || !box.contains(b) || b.disabled || !current() || s.busy) return
      clearTimeout(timer)
      s.busy = true
      try {
        if (b.hasAttribute('data-admin-retry')) { show(); await read() }
        else if (b.hasAttribute('data-admin-credit')) { show(); await checkCredits() }
        else if (b.hasAttribute('data-admin-claim')) await claim()
      } finally { s.busy = false; show(); schedule() }
    }
    box.innerHTML = panel(`<p aria-busy="true">${cfg.draft ? '…' : t('model.sign')}</p>`)
    read().then(() => {
      if (!current()) return
      if (cfg.draft) s.busy = !!s.progress
      else if (api.migrationStatus) poll = setInterval(refreshMigrations, 15000)
      show(); schedule()
    })
  }
  document.addEventListener('account', load)
  load()
  return () => { epoch++; clearTimeout(timer); clearInterval(poll); box.onclick = null; box.innerHTML = ''; document.removeEventListener('account', load) }
}

export default async function admin() {
  const api = cfg.draft ? await import('../../data/admin.js') : await import('../platform.js')
  const html = `<div class="admin-page"><header><h1>${label('h')}</h1><p>${label('p')}</p></header><div data-admin></div></div>`
  return { html, title: label('h'), mount(root) {
    const mode = cfg.draft ? new URLSearchParams(location.search).get('admin') : null
    return mountAdmin(root, cfg.draft ? api.preview(mode) : api, mode)
  } }
}
