import { $, $$, t, cfg, link } from '../ui.js'
import { model, trades, holders, live } from '../pad.js'
import { head, stats, progress, top, history, info } from '../model/details.js'
import { plotHTML, mountPlot } from '../model/plot.js'
import { copyClick, migrationPending } from '../model/common.js'
import { mountLedger } from '../model/ledger.js'

const tabs = ['holders', 'trades', 'info']
const missing = () => `<section class="blank"><h1>${t('model.missing')}</h1>${link('/market', t('model.backAll'), 'buy')}</section>`
const machineKey = (m) => JSON.stringify([m.verified, m.commitment, m.endpoint, m.machines, m.versions])
export default async function (mint) {
  let m = await model(mint)
  if (!m || m.hidden) return { html: missing(), title: t('title.models') }
  const [{ swapHTML, mountSwap }, { machineHTML, mountMachine }, { migrationHTML, mountMigration }] = await Promise.all([
    import('../model/swap.js'), import('../model/machine.js'), import('../model/migrate.js')
  ])
  const orderHTML = result => migrationPending(m) ? migrationHTML() : swapHTML(m, result)
  const selected = new URLSearchParams(cfg.draft ? location.search : '').get('tab')
  let tab = tabs.includes(selected) ? selected : 'holders'
  const html = `<div class="model-page">${link('/market', '← ' + t('model.back'), 'back-market')}
    <header class="model-head">${head(m)}</header><dl class="model-stats">${stats(m)}</dl>
    <div class="model-columns"><div class="model-main">
      ${plotHTML()}<div class="model-progress">${progress(m)}</div>
      <section class="card model-tables"><div class="tabs" role="group">${tabs.map((v) => `<button data-tab="${v}" aria-pressed="${tab === v}">${t('model.' + v)}${v === 'holders' ? '<span data-holder-count></span>' : ''}</button>`).join('')}</div>
      <div data-panel></div></section>
    </div><aside class="model-side">${orderHTML(cfg.draft && m.draftMigration)}<div data-machine>${machineHTML(m)}</div></aside></div></div>`

  function mount(root) {
    const r = $('.model-page', root), panel = $('[data-panel]', r), side = $('.model-side', r)
    const plot = mountPlot(r, m)
    const mountOrder = () => migrationPending(m) ? mountMigration(m, { readModel, apply }) : mountSwap(r, m, { refresh })
    let order = mountOrder()
    let stopMachine = mountMachine(r, m), account = mountLedger(r, m)
    let closed = false, owners, fills, holdId = 0, tradeId = 0, revision = 0, timer, tradeTimer, lastView
    const resize = new ResizeObserver(() => side.style.setProperty('--side-h', side.offsetHeight + 'px'))
    resize.observe(side)
    function draw() {
      const view = tab === 'holders' ? top(owners?.items, m, owners?.partial) : tab === 'trades' ? history(fills) : info(m)
      if (lastView === view) return
      lastView = view
      panel.dataset.panel = tab
      panel.innerHTML = view
    }
    async function loadOwners() {
      const id = ++holdId, data = await holders(mint)
      if (closed || id !== holdId) return
      owners = data
      if (cfg.draft && m.draftMigration && m.curve.graduated) {
        for (const row of owners?.items || []) if (row.kind === 'curve') row.kind = 'pool'
      }
      const n = data?.total ?? data?.items?.length
      $('[data-holder-count]', r).textContent = n == null ? '' : ' (' + Number(n).toLocaleString('en-US') + (data.partial ? '+' : '') + ')'
      if (tab === 'holders') draw()
    }
    async function loadTrades() {
      clearTimeout(tradeTimer); tradeTimer = null
      const id = ++tradeId, data = await trades(mint)
      if (closed || id !== tradeId) return
      fills = data
      if (tab === 'trades') draw()
    }
    function apply(next) {
      if (closed) return
      if (next.removed) {
        destroy(); root.innerHTML = missing(); document.title = t('title.models'); return
      }
      const old = m
      m = { ...m, add: undefined, addSol: undefined, traded: undefined, ...next }
      revision++
      const changeOrder = migrationPending(m) !== migrationPending(old)
      const moved = changeOrder || m.curve.pool !== old.curve.pool || m.curve.graduated !== old.curve.graduated
      if (moved || m.name !== old.name || m.image !== old.image) $('.model-head', r).innerHTML = head(m)
      $('.model-stats', r).innerHTML = stats(m)
      if (moved || m.curve.progress !== old.curve.progress) $('.model-progress', r).innerHTML = progress(m)
      if (machineKey(old) !== machineKey(m)) {
        const open = $('.machine-ledger', r).open
        account.destroy(); stopMachine(); $('[data-machine]', r).innerHTML = machineHTML(m)
        $('.machine-ledger', r).open = open
        stopMachine = mountMachine(r, m); account = mountLedger(r, m)
      } else {
        if (old.calls24h !== m.calls24h) {
          const calls = $('[data-machine-calls]', r)
          if (calls) calls.textContent = m.calls24h == null ? '—' : Number(m.calls24h).toLocaleString('en-US')
        }
        if (old.budget?.lamports !== m.budget?.lamports || old.budget?.spentLamports !== m.budget?.spentLamports) account.update(m.budget)
      }
      if (moved) {
        const result = m.curve.graduated && !old.curve.graduated && 'done'
        order.destroy()
        $('[data-swap], [data-migrate]', side).outerHTML = orderHTML(result)
        order = mountOrder()
      } else order.update?.(m)
      plot.update(m)
      if (moved) loadOwners()
      if (moved) loadTrades()
      else if ((m.add > 0 || m.addSol > 0 || next.traded) && !tradeTimer) tradeTimer = setTimeout(loadTrades, 350)
      if (tab === 'holders' && owners && (m.priceUsd !== old.priceUsd || m.priceSol !== old.priceSol) || tab === 'info' && moved) draw()
    }
    async function readModel() {
      const seq = revision, fresh = await model(mint, () => { if (seq === revision) apply({ removed: true }) })
      if (!closed && seq === revision && fresh) apply(fresh)
    }
    function refresh(trade) {
      if (closed) return
      if (cfg.draft && trade) {
        tradeId++; fills = [trade, ...fills || []]
        if (tab === 'trades') draw()
        return
      }
      readModel(); loadOwners(); loadTrades(); plot.reload()
    }
    r.onclick = (e) => {
      if (e.target.closest('.mint-copy')) return copyClick(e)
      const b = e.target.closest('button[data-tab]')
      if (b) {
        tab = b.dataset.tab
        $$('[data-tab]', b.parentElement).forEach((x) => x.setAttribute('aria-pressed', x === b))
        draw()
      }
      const row = e.target.closest('.trades-table tbody tr')
      if (row && !e.target.closest('a')) $('a', row).click()
    }
    if (tab === 'info') draw()
    loadOwners(); loadTrades()
    const close = live(mint, (batch) => batch.forEach(apply), () => refresh())
    if (!cfg.draft) timer = setInterval(() => {
      if (document.hidden) return
      readModel(); loadTrades()
      if (m.hidden) plot.reload()
      if (tab === 'holders') loadOwners()
    }, 30000)
    function destroy() {
      if (closed) return
      closed = true; clearInterval(timer); clearTimeout(tradeTimer); resize.disconnect(); close(); plot.destroy(); order.destroy(); stopMachine(); account.destroy()
    }
    return destroy
  }
  return { html, mount, title: t('title.model', { s: m.symbol }) }
}
