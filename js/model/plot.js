import { $, $$, cfg, t, load, save } from '../ui.js'
import { candles, periods } from '../pad.js'

const frames = Object.keys(periods)
export function plotHTML() {
  const btn = (attr, key, name) => `<button data-${attr}="${key}">${name}</button>`
  return `<section class="card model-chart"><div class="plot-tools">
    <h2>${t('model.chart')}</h2>
    <div class="tabs" role="group">${frames.map((v) => btn('tf', v, v === '1d' ? '1D' : v)).join('')}</div>
    <div class="tabs" role="group">${btn('metric', 'price', t('model.byPrice'))}${btn('metric', 'mcap', t('model.byMcap'))}</div>
    </div><div data-ohlc></div><div class="chart"></div></section>`
}
export function mountPlot(r, m) {
  const box = $('.chart', r), tools = $('.plot-tools', r)
  const params = new URLSearchParams(cfg.draft ? location.search : '')
  const mine = params.get('tf') || load('selora.model.tf')
  let tf = frames.includes(mine) ? mine : Date.now() - Date.parse(m.createdAt) < 8 * 3600000 ? '1m' : '5m'
  let mode = params.get('metric') === 'mcap' ? 'mcap' : 'price'
  let ch, id = 0, retry, sync, n = 0, currency, estimated = false
  const library = import('../chart.js')
  function press() {
    for (const b of $$('button', tools)) b.setAttribute('aria-pressed', b.dataset.tf === tf || b.dataset.metric === mode)
  }
  async function reload(keep = true) {
    const seq = ++id
    clearTimeout(retry); clearTimeout(sync); sync = null
    press()
    box.setAttribute('aria-busy', 'true')
    const [lib, data] = await Promise.all([library, candles(m.mint, tf)])
    if (seq !== id) return
    ch ||= lib.chart(box, { legendBox: $('[data-ohlc]', r) })
    const items = data?.items || []
    if (data || !keep || !n) {
      const unit = data?.currency === 'SOL' ? 'SOL' : 'USD'
      estimated = !!data?.estimatedTimes?.length
      ch.set(items, mode === 'price' ? 1 : Number(m.supply || m.params), periods[tf], keep && n > 0 && currency === unit, mode, unit, data?.estimatedTimes)
      box.dataset.currency = currency = unit
      n = items.length
      box.classList.toggle('none', !n)
      box.dataset.none = t(data ? 'model.noChart' : 'model.busyChart')
      box.dataset.tf = tf; box.dataset.metric = mode
    }
    box.setAttribute('aria-busy', 'false')
    if (!cfg.draft && (!data || data.stale)) retry = setTimeout(reload, 8000)
  }
  tools.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b || b.getAttribute('aria-pressed') === 'true') return
    if (b.dataset.tf) save('selora.model.tf', tf = b.dataset.tf)
    if (b.dataset.metric) mode = b.dataset.metric
    reload(false)
  }
  reload(false)
  return {
    reload,
    update(next) {
      const changed = m.curve?.pool !== next.curve?.pool || m.curve?.graduated !== next.curve?.graduated ||
        (m.solUsd > 0) !== (next.solUsd > 0) || estimated && m.solUsd !== next.solUsd
      m = next
      if (changed) return reload()
      if (!m.traded && !(m.add > 0 || m.addSol > 0)) return
      if (!ch || !n) return reload()
      // 成交和稍后的池价推送可能是同一笔。按区块时间重读，避免二次累加或跨分钟画错柱。
      if (!sync) sync = setTimeout(() => { sync = null; reload() }, 350)
    },
    destroy() { id++; clearTimeout(retry); clearTimeout(sync); ch?.free() }
  }
}
