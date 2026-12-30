// 把本机后端攒的历史 K 线和成交放进 server/warm，随程序发布，新机器一开就有图：node scripts/warm.mjs <DATA_DIR> <后端地址>
import fs from 'node:fs'
const from = process.argv[2], to = new URL('../server/warm/', import.meta.url), L = (await (await fetch(process.argv[3] + '/api/markets')).json()).items; let n = 0, b = 0; const want = new Map()
for (const m of L) for (const tf of ['1m', '5m', '1h', '1d']) want.set(m.pair + '-' + tf + '.json', m)
for (const [f, m] of want) try { const j = JSON.parse(fs.readFileSync(from + '/candles/' + f)); j.items = j.items.slice(m.hero >= 0 ? -1000 : -600).map((c) => c.map((x, i) => i ? +x.toPrecision(6) : x)); const s = JSON.stringify(j); fs.writeFileSync(new URL(f, to), s); n++; b += s.length } catch {}
for (const f of fs.readdirSync(to)) if (f !== 'trades.json' && !want.has(f)) fs.unlinkSync(new URL(f, to))
fs.writeFileSync(new URL('trades.json', to), fs.readFileSync(from + '/trades.json')); console.log(n, '/', want.size, '份', (b / 1e6).toFixed(1), 'MB')
