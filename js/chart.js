import { createChart, CandlestickSeries, HistogramSeries } from '../vendor/lightweight-charts.js'
import { usd, price, solValue, t } from './ui.js'

// 市值 K 线，用 TradingView 的 Lightweight Charts：拖动平移、滚轮缩放、右侧价格轴可拉伸、双击复位。
// 触发线可以直接拖，拖动时回传新的触发市值
const cap = (v) => { if (!(v > 0)) return '$0'; const [d, u] = v >= 1e9 ? [1e9, 'B'] : v >= 1e6 ? [1e6, 'M'] : v >= 1e3 ? [1e3, 'K'] : [1, '']; const x = v / d; return '$' + x.toFixed(x >= 100 ? 1 : x >= 10 ? 2 : 3) + u }
const local = (s) => s - new Date(s * 1e3).getTimezoneOffset() * 60
const priceAxis = (v) => v > 0 ? '$' + (v < 1e-7 ? v.toExponential(3) : Number(v.toPrecision(5)).toLocaleString('en-US', { maximumFractionDigits: 12 })) : '$0'
export function chart(box, { onTrigger, legendBox } = {}) {
  let byPrice = false, inSol = false
  const format = (v) => inSol ? solValue(v) : byPrice ? priceAxis(v) : cap(v)
  const css = getComputedStyle(document.documentElement), C = (v) => css.getPropertyValue(v).trim(), INK = C('--ink'), UP = C('--up'), DN = C('--down'), RING = C('--ring'), soft = 'rgba(20,21,31,.72)', hair = 'rgba(20,21,31,.085)'
  const host = box.appendChild(Object.assign(document.createElement('div'), { className: 'tv' })), tip = (legendBox || box).appendChild(Object.assign(document.createElement('div'), { className: 'tip' }))
  const fs = () => box.clientWidth < 520 ? 11 : Math.round(12.5 * parseFloat(css.fontSize) / 16)
  const ch = createChart(host, {
    autoSize: true, layout: { background: { type: 'solid', color: 'transparent' }, textColor: soft, fontSize: fs(), fontFamily: 'Instrument, sans-serif', attributionLogo: true },
    grid: { vertLines: { color: hair }, horzLines: { color: hair } }, localization: { locale: 'en-US', priceFormatter: format },
    crosshair: { mode: 0, vertLine: { color: 'rgba(20,21,31,.42)', width: 1, style: 3, labelBackgroundColor: INK }, horzLine: { color: 'rgba(20,21,31,.42)', width: 1, style: 3, labelBackgroundColor: INK } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: .1, bottom: .23 }, minimumWidth: box.clientWidth < 520 ? 54 : 76 }, timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 5, minBarSpacing: 1.1 },
    handleScroll: { vertTouchDrag: false }, kineticScroll: { mouse: true, touch: true },
  })
  let D = [], step = 3600, k = 1, trig = null, line = null, drag = null, hold = null, seen = null, raf = 0, hover = null
  const vol = ch.addSeries(HistogramSeries, { priceScaleId: '', lastValueVisible: false, priceLineVisible: false, priceFormat: { type: 'volume' } }); vol.priceScale().applyOptions({ scaleMargins: { top: .84, bottom: 0 } })
  const bar = ch.addSeries(CandlestickSeries, {
    upColor: UP, downColor: DN, wickUpColor: UP, wickDownColor: DN, borderVisible: false, priceLineColor: INK, priceLineStyle: 1, priceFormat: { type: 'custom', formatter: format, minMove: 1 },
    autoscaleInfoProvider: (base) => { if (hold) return hold; const r = base(); if (r?.priceRange && trig) r.priceRange = { minValue: Math.min(r.priceRange.minValue, trig.v), maxValue: Math.max(r.priceRange.maxValue, trig.v) }; return seen = r },
  })
  const candle = (c) => ({ time: c.x, open: c.o, high: c.h, low: c.l, close: c.c }), wash = (c) => ({ time: c.x, value: c.v, color: c.c >= c.o ? 'rgba(6,87,58,.26)' : 'rgba(152,28,20,.24)' })
  function legend() {
    const c = hover || D.at(-1)
    if (!c) { tip.replaceChildren(); tip.classList.remove('on'); return }
    const d = (c.c / c.o - 1) * 100, w = c.c >= c.o ? 'up' : 'dn'
    const mark = c.estimated ? '≈' : ''
    tip.innerHTML = [['O', c.o], ['H', c.h], ['L', c.l], ['C', c.c]]
      .map(([n, v]) => `<span>${n} <b class="${w}">${mark}${byPrice && !inSol ? price(v) : format(v)}</b></span>`).join('') +
      `<span class="${w}">${d >= 0 ? '+' : ''}${d.toFixed(2)}%</span><span>${t('markets.sort.volume')} <b>${mark}${inSol ? solValue(c.v) : usd(c.v)}</b></span>`
    tip.dataset.time = c.s
    tip.classList.add('on')
  }
  ch.subscribeCrosshairMove((e) => { hover = e.time ? D.find((c) => c.x === e.time) || null : null; legend() })
  // 新成交进来，最后一根平滑地走到新价位；跨过周期就开一根新的
  let from = 0, goal = 0, t0 = 0
  function glide(now) { const c = D.at(-1), p = Math.min(1, (now - t0) / 260), v = from + (goal - from) * (1 - (1 - p) ** 3); c.c = v; c.h = Math.max(c.h, v); c.l = Math.min(c.l, v); bar.update(candle(c)); if (!hover || hover === c) legend(); if (p === 1) vol.update(wash(c)); raf = p < 1 && host.isConnected ? requestAnimationFrame(glide) : 0 }
  function view() { const w = host.clientWidth - (w0() || 70), n = D.length, best = w < 520 ? 7 : w > 1500 ? 11 : 9, sp = Math.min(22, Math.max(best, w / (n + 6))); ch.priceScale('right').applyOptions({ autoScale: true }); ch.timeScale().applyOptions({ barSpacing: sp }); ch.timeScale().scrollToPosition(5, false) }
  const w0 = () => ch.priceScale('right').width(), at = (e) => e.clientY - host.getBoundingClientRect().top, near = (e) => { if (!trig) return false; const y = bar.priceToCoordinate(trig.v); return y != null && Math.abs(at(e) - y) < 11 }
  // 抢在图表自己的拖动之前接住触发线；拖的时候冻结纵轴，线才跟手
  const down = (e) => { if (!near(e)) return; e.preventDefault(); hold = seen; drag = true; ch.applyOptions({ handleScroll: false, handleScale: false }); addEventListener('pointermove', shift); addEventListener('pointerup', up, { once: true }) }
  const shift = (e) => { const v = bar.coordinateToPrice(Math.max(6, Math.min(host.clientHeight - 34, at(e)))); if (v > 0) { trig.v = v; line?.applyOptions({ price: v }); onTrigger(v) } }
  const up = () => { drag = hold = null; removeEventListener('pointermove', shift); ch.applyOptions({ handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }, handleScale: true }); box.classList.remove('grab'); if (line && trig) line.applyOptions({ price: trig.v }) }
  host.addEventListener('pointerdown', down, true); host.addEventListener('pointermove', (e) => box.classList.toggle('grab', !!drag || near(e)))
  box.trigger = () => trig && bar.priceToCoordinate(trig.v)
  return {
    set(items, mult, sec, keep, mode = 'mcap', currency = 'USD', estimatedTimes) {
      cancelAnimationFrame(raf); raf = 0; step = sec; k = mult
      byPrice = mode === 'price'; inSol = currency === 'SOL'
      const prevHover = keep && hover?.s
      const last = items.at(-1)?.[4] * k
      const minMove = last > 0 ? 10 ** (Math.floor(Math.log10(last)) - 5) : 1e-9
      bar.applyOptions({ priceFormat: { type: 'custom', formatter: format, minMove } })
      const estimated = new Set(estimatedTimes)
      D = []
      for (const [s, o, h, l, c, v] of items) {
        const x = local(s)
        if (x <= D.at(-1)?.x || ![o, h, l, c].every((n) => n > 0 && Number.isFinite(n * k))) continue
        D.push({ s, x, o: o * k, h: h * k, l: l * k, c: c * k, v: Number(v) || 0, estimated: estimated.has(s) })
      }
      ch.timeScale().applyOptions({ timeVisible: sec < 86400 })
      vol.setData(D.map(wash)); bar.setData(D.map(candle))
      hover = D.find((c) => c.s === prevHover); legend()
      if (!keep) view()
    },
    tick(v, add = 0) {
      if (!D.length || !(v > 0)) return; const T = Math.floor(Date.now() / 1e3 / step) * step; let c = D.at(-1)
      if (raf) { cancelAnimationFrame(raf); raf = 0; c.c = goal; c.h = Math.max(c.h, goal); c.l = Math.min(c.l, goal); bar.update(candle(c)) }
      if (T > c.s) { c = { s: T, x: local(T), o: c.c, h: c.c, l: c.c, c: c.c, v: 0 }; if (c.x <= D.at(-1).x) return; D.push(c) }
      c.v += add; vol.update(wash(c)); from = c.c; goal = v; t0 = performance.now(); raf = requestAnimationFrame(glide)
    },
    trigger(v, label) {
      if (drag) return; if (!v) { if (line) bar.removePriceLine(line); line = trig = null; box.classList.remove('grab'); return }
      trig = { v, label }; const o = { price: v, title: label, color: RING, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, axisLabelColor: RING, axisLabelTextColor: '#fff' }; line ? line.applyOptions(o) : line = bar.createPriceLine(o)
    },
    free() { cancelAnimationFrame(raf); raf = 0; removeEventListener('pointerup', up); up(); ch.remove(); tip.remove(); host.remove() },
  }
}
