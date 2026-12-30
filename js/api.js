import { cfg, S } from './ui.js'

const memo = new Map()
async function get(live, file, ttl = 10000) {
  const k = cfg.draft ? file : live, hit = memo.get(k)
  if (hit && Date.now() - hit.t < ttl) return hit.p
  const p = fetch(k).then(async (r) => { if (!r.ok) throw Error(r.status); return r.json() })
  memo.set(k, { t: Date.now(), p }); p.catch(() => memo.delete(k)); return p
}
export async function markets() {
  const d = await get('/api/markets', 'data/markets.json')
  S.sol = +d.solUsd; if (!cfg.draft) for (const m of d.items) m.image = `/api/image/${m.address}`; S.markets = d.items; for (const m of d.items) S.by.set(m.address, m)
  return d.items
}
// 列表里有的币先直接打开，详情随后补上，点下去不用等
export const detail = (a) => get('/api/market/' + a, '').then((m) => { const k = a, v = { ...S.by.get(k), ...m, image: `/api/image/${m.address}` }; S.by.set(k, v); return v })
export async function market(a) {
  if (!S.markets) await markets().catch(() => {})
  const m = S.by.get(a); if (m || cfg.draft) return m || null
  return detail(a).catch(() => null)
}
// 后端给四种原始周期，15m、30m、4h 在这里合并出来
const FR = { '1m': ['1m', 60], '5m': ['5m', 300], '15m': ['5m', 900], '30m': ['5m', 1800], '1h': ['1h', 3600], '4h': ['1h', 14400], '1d': ['1d', 86400] }
export const frames = Object.keys(FR), seconds = (tf) => FR[tf][1]
export async function candles(a, tf) {
  const [raw, step] = FR[tf]; let d; try { d = await get(`/api/candles/${a}?tf=${raw}`, `data/candles-${a}-${raw}.json`, 4000) } catch { return cfg.draft ? { items: [] } : null }
  if (raw === tf) return { items: d.items, stale: d.stale }
  const out = []; for (const c of d.items) { const T = Math.floor(c[0] / step) * step, e = out.at(-1); if (e?.[0] === T) { e[2] = Math.max(e[2], c[2]); e[3] = Math.min(e[3], c[3]); e[4] = c[4]; e[5] += c[5] } else out.push([T, ...c.slice(1)]) }
  return { items: out, stale: d.stale }
}
export const trades = (a) => get(`/api/trades/${a}?limit=40`, `data/trades-${a}.json`, 1500).then((d) => d.items).catch(() => cfg.draft ? [] : null)
export async function search(q) {
  const s = q.trim().toLowerCase(), near = (S.markets || []).filter((m) => m.name.toLowerCase().includes(s) || m.symbol.toLowerCase().includes(s) || m.address === q.trim())
  if (cfg.draft || !s) return near.slice(0, 8)
  try { return (await get('/api/search?q=' + encodeURIComponent(q.trim()), '', 20000)).items.map((m) => ({ ...m, image: `/api/image/${m.address}` })) } catch { return near.slice(0, 8) }
}
// 草稿没有后端：按常数乘积公式在本机算，和后端的算法一致
export async function quote(m, side, amount) {
  if (!cfg.draft) return get(`/api/quote?address=${m.address}&side=${side}&amount=${amount}`, '', 2000)
  const x = +m.liquidityUsd / 2 / S.sol, y = x / +m.priceSol, a = +amount, [i, o] = side === 'buy' ? [x, y] : [y, x]
  return { amountIn: a, amountOut: o * a / (i + a), priceImpact: 1 - i / (i + a) }
}
// 一条推送管全站；进了某个币的页面就带上它的地址，后端会优先盯它，名单外的币也一样
let es, tell
export function focus(a) { if (tell) live(tell, a) }
export function live(on, a = '') {
  if (cfg.draft) return
  tell = on; es?.close(); es = new EventSource('/api/live' + (a ? '?a=' + a : ''))
  es.addEventListener('markets', (e) => { const L = JSON.parse(e.data); for (const c of L) { const m = S.by.get(c.address); if (m) Object.assign(m, c) } on(L) })
}
