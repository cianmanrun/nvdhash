import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { clean, coalesce, Fault, isMint, site } from './common.mjs'

// 币的名单先人工看过头像再放进 seeds.json，价格实时取。名单和涨跌走 DexScreener，历史 K 线走 GeckoTerminal，实时价和成交用自己的节点读链
const seeds = JSON.parse(readFileSync(new URL('./seeds.json', import.meta.url))), rank = new Map(seeds.map((x) => [x.a, x.h]))
const WSOL = 'So11111111111111111111111111111111111111112', frames = { '1m': ['minute', 1, 60], '5m': ['minute', 5, 300], '1h': ['hour', 1, 3600], '1d': ['day', 1, 86400] }
const venues = { pumpswap: 'PumpSwap', pumpfun: 'Bonding curve', raydium: 'Raydium', meteora: 'Meteora', orca: 'Orca' }
const A58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz', b58 = (b) => { let v = BigInt('0x' + b.toString('hex')), o = ''; while (v) { o = A58[Number(v % 58n)] + o; v /= 58n } for (const x of b) if (x) break; else o = '1' + o; return o }
const AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA', CPMM = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'
const n = (x) => x == null || !Number.isFinite(+x) ? null : String(x)

export const intervals = Object.keys(frames)
export function market(dir, broadcast, viewers = () => ({ on: true, pick: [] }), get = fetch) {
  const ac = new AbortController(), tokens = new Map(), store = join(dir, 'candles'), bars = new Map(), last = new Map(), once = coalesce(400); const vault = new Map(), seat = new Map(), mins = new Map(), extra = new Map(), head = new Map(); let updatedAt = null, solUsd = null, timer, pump, eye, beat = 0
  mkdirSync(store, { recursive: true })
  // 成交也落盘：重启或限流时先给上一次的真记录
  const tape = join(dir, 'trades.json'); for (const f of [new URL('./warm/trades.json', import.meta.url), tape]) try { for (const [a, r] of Object.entries(JSON.parse(readFileSync(f)))) last.set(a, r) } catch {}
  const json = async (u) => { const r = await get(u, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.any([ac.signal, AbortSignal.timeout(9000)]) }); if (!r.ok) { await r.body?.cancel(); throw Object.assign(Error('HTTP ' + r.status), { status: r.status }) } return r.json() }
  function row(p) {
    const b = p.baseToken, i = p.info || {}
    return { address: b.address, name: clean(b.name), symbol: clean(b.symbol), src: site(i.imageUrl), priceUsd: n(p.priceUsd), priceSol: n(p.priceNative), marketCapUsd: n(p.marketCap ?? p.fdv), liquidityUsd: n(p.liquidity?.usd), volume24hUsd: n(p.volume?.h24), change1h: n(p.priceChange?.h1), change24h: n(p.priceChange?.h24),
      createdAt: p.pairCreatedAt ? new Date(p.pairCreatedAt).toISOString() : null, graduated: p.dexId !== 'pumpfun', venue: venues[p.dexId] || clean(p.dexId), pair: p.pairAddress, base: +p.liquidity?.base || null, quote: +p.liquidity?.quote || null, hero: rank.get(b.address) ?? -1,
      website: site(i.websites?.[0]?.url), twitter: site(i.socials?.find((s) => /twitter|^x$/.test(s.type))?.url) }
  }
  // 一个币有好几个池子，取 SOL 计价、常数乘积里最深的那个；名单以外的只认 pump.fun 出来的
  const best = (pairs) => { const m = new Map(); for (const p of pairs || []) { if (p.chainId !== 'solana' || p.quoteToken?.address !== WSOL || !p.baseToken?.address) continue; const own = rank.has(p.baseToken.address); if (!own && (!/^pump/.test(p.dexId) || !p.baseToken.address.endsWith('pump'))) continue; if (/DLMM|CLMM|wp/.test(p.labels || '')) continue; const o = m.get(p.baseToken.address); if (!o || (p.liquidity?.usd || 0) > (o.liquidity?.usd || 0)) m.set(p.baseToken.address, p) } return [...m.values()].map(row) }
  async function refresh() {
    const L = seeds.map((x) => x.a), pages = await Promise.all(Array.from({ length: Math.ceil(L.length / 30) }, (_, k) => json('https://api.dexscreener.com/tokens/v1/solana/' + L.slice(k * 30, k * 30 + 30).join(','))))
    const rows = best(pages.flat()).filter((t) => +t.liquidityUsd > 4000 && t.src).map(settle), changed = []
    if (!rows.length) return
    for (const t of rows) { const o = tokens.get(t.address); if (!o || o.priceUsd !== t.priceUsd || o.volume24hUsd !== t.volume24hUsd) changed.push(t); }
    tokens.clear(); for (const t of rows) tokens.set(t.address, t)
    const t = rows.find((x) => +x.priceSol > 0); solUsd = t ? String(+(+t.priceUsd / +t.priceSol).toPrecision(6)) : solUsd; updatedAt = new Date().toISOString()
    if (changed.length) broadcast('markets', changed.map(({ address, priceUsd, priceSol, marketCapUsd, change1h, change24h, volume24hUsd, liquidityUsd }) => ({ address, priceUsd, priceSol, marketCapUsd, change1h, change24h, volume24hUsd, liquidityUsd })))
  }
  // 实时价：池子两个金库的余额加上 PumpSwap 的虚拟储备（带符号），三个账户放在同一次请求里读，保证是同一时刻。
  // 公式见 pump-public-docs/VIRTUAL_QUOTE_RESERVES_FEE_ADJUSTMENT.md。有人在看时 3 秒一次，没人看时 20 秒一次
  const direct = async (method, params) => { const r = await get(process.env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.any([ac.signal, AbortSignal.timeout(6000)]) }), j = await r.json(); if (j.error) throw Error('RPC ' + j.error.code); return j.result }
  const settle = (t) => { const p = seat.get(t.address); if (!p || p.pair !== t.pair || !(+t.priceUsd > 0) || !solUsd) return t; const usd = p.price * +solUsd; return { ...t, priceSol: String(p.price), marketCapUsd: n(+t.marketCapUsd * usd / +t.priceUsd), priceUsd: String(+usd.toPrecision(10)), base: p.base, quote: p.quote } }
  async function wire(L) {
    const need = L.filter((t) => t.pair && !vault.has(t.pair)).slice(0, 100); if (!need.length) return
    const got = (await direct('getMultipleAccounts', [need.map((t) => t.pair), { encoding: 'base64', dataSlice: { offset: 43, length: 189 } }])).value
    need.forEach((t, i) => { const x = got[i]; if (!x) return; const d = Buffer.from(x.data[0], 'base64'), at = (o) => b58(d.subarray(o - 43, o - 11)), v = x.owner === AMM ? { pool: true, mints: [at(43), at(75)], ids: [at(139), at(171)] } : x.owner === CPMM ? { pool: false, mints: [at(168), at(200)], ids: [at(72), at(104)] } : null
      if (v && v.mints[0] === WSOL) { v.mints.reverse(); v.ids.reverse() } vault.set(t.pair, v && v.mints[0] === t.address && v.mints[1] === WSOL ? v : null) })
  }
  function sample(t, base, quote) {
    const raw = quote / base, was = seat.get(t.address); let shift = was?.pair === t.pair ? was.shift : null
    if (shift == null) { shift = Math.round(Math.log10(+t.priceSol / raw)); const k = raw * 10 ** shift / +t.priceSol; if (!(k > .4 && k < 2.5)) return null }
    const price = raw * 10 ** shift, q = quote / 1e9; if (was?.pair === t.pair && was.price === price) return null
    seat.set(t.address, { pair: t.pair, shift, price, base: q / price, quote: q }); if (!was || !solUsd) return null
    const add = Math.abs(q - was.quote) * +solUsd, usd = +(price * +solUsd).toPrecision(9), T = Math.floor(Date.now() / 60000) * 60, M = mins.get(t.address) || mins.set(t.address, []).get(t.address), c = M.at(-1)
    if (c?.[0] === T) { c[2] = Math.max(c[2], usd); c[3] = Math.min(c[3], usd); c[4] = usd; c[5] += add } else { const o = c && T - c[0] <= 300 ? c[4] : +(was.price * +solUsd).toPrecision(9); M.push([T, o, Math.max(o, usd), Math.min(o, usd), usd, add]); if (M.length > 1500) M.shift() }
    return +add.toFixed(2)
  }
  async function watch() {
    if (!process.env.RPC_URL || !tokens.size) return; const { on, pick } = viewers(); beat++; if (!on && beat % 7) return
    for (const a of extra.keys()) if (!pick.includes(a)) extra.delete(a); for (const a of pick.slice(0, 12)) if (!tokens.has(a) && !extra.has(a)) { const t = await find(a).catch(() => null); if (t) extra.set(a, t) }
    const all = [...tokens.values(), ...extra.values()]; await wire(all)
    const L = all.filter((t) => vault.get(t.pair)).sort((a, b) => pick.includes(b.address) - pick.includes(a.address) || (b.hero >= 0) - (a.hero >= 0) || b.volume24hUsd - a.volume24hUsd), packs = [[]]; let room = 0
    for (const t of L) { const v = vault.get(t.pair), c = v.pool ? 3 : 2; if (room + c > 100) { packs.push([]); room = 0 } packs.at(-1).push(t); room += c }
    // 第一包是正在看的和首页上的，每次都读；其余的隔几次读一回
    const pack = packs.length > 1 && beat % 4 === 0 ? packs[1 + (beat / 4 - 1) % (packs.length - 1)] : packs[0]
    const ids = pack.flatMap((t) => { const v = vault.get(t.pair); return v.pool ? [...v.ids, t.pair] : v.ids }), got = (await direct('getMultipleAccounts', [ids, { encoding: 'base64', dataSlice: { offset: 64, length: 197 }, commitment: 'confirmed' }])).value, out = []; let i = 0
    for (const t of pack) {
      const v = vault.get(t.pair), [b, q] = [got[i], got[i + 1]].map((x) => x && Buffer.from(x.data[0], 'base64')), p = v.pool ? got[i + 2] && Buffer.from(got[i + 2].data[0], 'base64') : null; i += v.pool ? 3 : 2; if (!b || !q || (v.pool && !p)) continue
      const base = Number(b.readBigUInt64LE(0)), quote = Number(q.readBigUInt64LE(0) + (p?.length >= 197 ? p.readBigInt64LE(189) * 2n ** 64n + p.readBigUInt64LE(181) : 0n)); if (!(base > 0 && quote > 0)) continue
      const add = sample(t, base, quote); if (add == null) continue; Object.assign(t, settle(t)); out.push({ address: t.address, priceUsd: t.priceUsd, priceSol: t.priceSol, marketCapUsd: t.marketCapUsd, add })
    }
    if (out.length) broadcast('markets', out)
  }
  const find = (a) => tokens.has(a) ? Promise.resolve(tokens.get(a)) : once('t' + a, async () => best(await json('https://api.dexscreener.com/tokens/v1/solana/' + a))[0] || null, 20000)
  const show = ({ src, base, quote, ...t }) => t

  // GeckoTerminal 对机房 IP 每分钟只放几次：全站排一条队，每 8 秒一次，用户在等的插到前面，取到的落盘
  const jobs = [], gap = +process.env.GECKO_GAP || 6500; let busy = false, rest = 0
  function ask(url, front) { return new Promise((ok, no) => { jobs[front ? 'unshift' : 'push']({ url, ok, no }); turn() }) }
  async function turn() {
    if (busy || !jobs.length || ac.signal.aborted) return; busy = true
    const wait = rest - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait).unref?.() ?? 0)
    const j = jobs.shift(), go = Date.now(); if (j) try { j.ok(await json('https://api.geckoterminal.com/api/v2/networks/solana/pools/' + j.url)); rest = Date.now() + gap; if (process.env.GECKO_LOG) console.log('ok', Date.now() - go, 'ms', j.url.slice(0, 80)) } catch (e) { rest = Date.now() + (e.status === 429 ? 30000 : gap); if (process.env.GECKO_LOG) console.log(e.status || e.name, Date.now() - go, 'ms', j.url.slice(0, 80)); j.no(e) }
    busy = false; turn()
  }
  const file = (k) => join(store, k.replace(/[^\w-]/g, '') + '.json')
  function saved(k) { if (!bars.has(k)) try { bars.set(k, JSON.parse(readFileSync(file(k)))) } catch { try { bars.set(k, JSON.parse(readFileSync(new URL('./warm/' + k + '.json', import.meta.url)))) } catch { return null } } return bars.get(k) }
  async function pull(t, tf, front) {
    const k = t.pair + '-' + tf, [unit, step] = frames[tf]
    return once('k' + k, async () => {
      const d = await ask(`${t.pair}/ohlcv/${unit}?aggregate=${step}&limit=1000&currency=usd&token=${t.address}`, front), items = (d.data?.attributes?.ohlcv_list || []).filter((c) => c.length === 6 && c.every(Number.isFinite)).map((c) => c.map((x, i) => i ? +x.toPrecision(7) : x)).sort((a, b) => a[0] - b[0]), v = { at: Date.now(), items }
      bars.set(k, v); try { writeFileSync(file(k) + '.tmp', JSON.stringify(v)); renameSync(file(k) + '.tmp', file(k)) } catch {} return v
    })
  }
  const fresh = { '1m': 45000, '5m': 120000, '1h': 600000, '1d': 3600000 }
  // 历史到哪，后面就用自己读链攒的一分钟线接上，图不会停在上一次取数的时候
  function join2(h, a, step) {
    const out = h.items.slice(), M = mins.get(a) || [], end = out.at(-1)?.[0] ?? 0
    for (const m of M) { if (m[0] < end) continue; const T = Math.floor(m[0] / step) * step, e = out.at(-1); if (e?.[0] === T) out[out.length - 1] = [T, e[1], Math.max(e[2], m[2]), Math.min(e[3], m[3]), m[4], m[0] * 1000 >= h.at ? e[5] + m[5] : e[5]]; else out.push([T, m[1], m[2], m[3], m[4], m[5]]) }
    return out
  }
  async function candles(a, tf) {
    const t = await find(a); if (!t) throw new Fault('NOT_FOUND', 'No market was found for this address.', 404)
    const step = frames[tf][2], have = saved(t.pair + '-' + tf); if (have) { const stale = Date.now() - have.at > fresh[tf]; if (stale) pull(t, tf, true).catch(() => {}); return { stale, items: join2(have, a, step) } }
    // 这个周期还没取到，先用更细的周期合并一份，正式的在后台取
    for (const f of intervals.slice(0, intervals.indexOf(tf)).reverse()) { const h = saved(t.pair + '-' + f); if (h?.items.length) { pull(t, tf, true).catch(() => {}); const out = []; for (const c of h.items) { const T = Math.floor(c[0] / step) * step, e = out.at(-1); if (e?.[0] === T) { e[2] = Math.max(e[2], c[2]); e[3] = Math.min(e[3], c[3]); e[4] = c[4]; e[5] += c[5] } else out.push([T, ...c.slice(1)]) } return { stale: true, items: join2({ at: h.at, items: out }, a, step) } } }
    try { return { stale: false, items: join2(await Promise.race([pull(t, tf, true), new Promise((_, no) => setTimeout(() => no(Error('slow')), 12000).unref())]), a, step) } } catch { throw new Fault('BUSY', 'Price history is temporarily unavailable.', 503) }
  }
  // 成交直接读链：池子最近的交易里，两个金库余额的变化就是这一笔。Helius 免费档限速，压在每秒 8 次以内
  let slot = 0
  const rpc = async (method, params) => { const at = slot = Math.max(Date.now(), slot + 125); if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now())); const r = await get(process.env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.any([ac.signal, AbortSignal.timeout(9000)]) }), j = await r.json(); if (j.error) throw Error('RPC ' + j.error.code); return j.result }
  async function swaps(t) {
    if (!process.env.RPC_URL) throw Error('RPC_URL'); if (slot - Date.now() > 2500) throw Error('busy') // 限速队列积压时跳过这次，先给旧记录
    // 第一次翻两段；之后只读上次之后的新交易。套利机器人净变化是零的要跳过
    const until = head.get(t.address), all = await rpc('getSignaturesForAddress', [t.pair, { limit: until ? 30 : 90, ...(until ? { until } : {}), commitment: 'confirmed' }]), good = all.filter((x) => !x.err), usd = +solUsd || null, out = []
    if (!vault.has(t.pair)) await wire([t]).catch(() => {})
    for (let n = 0; n < good.length && n < (until ? 16 : 40) && out.length < 12; n += 20) { const L = good.slice(n, n + (until ? 16 : 20)), T = await Promise.all(L.map((x) => rpc('getTransaction', [x.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]).catch(() => null))); out.push(...read(t, L, T, usd)) }
    if (all.length) head.set(t.address, all[0].signature); if (head.size > 400) head.clear(); return out
  }
  async function feed(t) { const d = await ask(t.pair + '/trades', true); return (d.data || []).slice(0, 40).map(({ attributes: x }) => { const b = x.kind === 'buy'; return { time: Date.parse(x.block_timestamp) / 1000, side: b ? 'buy' : 'sell', sol: n(b ? x.from_token_amount : x.to_token_amount), amount: n(b ? x.to_token_amount : x.from_token_amount), priceUsd: n(b ? x.price_to_in_usd : x.price_from_in_usd), trader: isMint(x.tx_from_address) ? x.tx_from_address : null, tx: /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(x.tx_hash) ? x.tx_hash : null } }) }
  function read(t, L, T, usd) {
    return T.flatMap((x, k) => {
      if (!x?.meta) return []; const v = vault.get(t.pair), key = x.transaction.message.accountKeys, sum = (B, m) => (B || []).filter((b) => b.mint === m && (v ? key[b.accountIndex]?.pubkey === v.ids[m === WSOL ? 1 : 0] : b.owner === t.pair)).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n), dec = (x.meta.postTokenBalances || []).find((b) => b.mint === t.address)?.uiTokenAmount.decimals ?? 6
      const base = sum(x.meta.postTokenBalances, t.address) - sum(x.meta.preTokenBalances, t.address), sol = sum(x.meta.postTokenBalances, WSOL) - sum(x.meta.preTokenBalances, WSOL)
      if (!base || !sol || base > 0n === sol > 0n) return []; const amount = Math.abs(Number(base)) / 10 ** dec, q = Math.abs(Number(sol)) / 1e9, who = x.transaction.message.accountKeys.find((y) => y.signer)?.pubkey
      return [{ time: x.blockTime, side: base < 0n ? 'buy' : 'sell', sol: String(q), amount: String(amount), priceUsd: usd ? String(q / amount * usd) : null, trader: isMint(who) ? who : null, tx: L[k].signature }]
    })
  }
  async function trades(a) {
    const t = await find(a); if (!t) throw new Fault('NOT_FOUND', 'No market was found for this address.', 404)
    const go = () => once('r' + a, async () => {
      const old = last.get(a) || [], first = !head.has(a); let rows = await swaps(t).catch(() => [])
      if (first && rows.length < 4 && old.length < 12) rows = await feed(t).catch((e) => { if (!rows.length && !old.length) throw e; return rows })
      const seen = new Set(), all = [...rows, ...old].filter((x) => x.tx && !seen.has(x.tx) && seen.add(x.tx)).sort((x, y) => y.time - x.time).slice(0, 40); if (last.size > 300) last.clear()
      if (rows.length) { last.set(a, all); try { writeFileSync(tape + '.tmp', JSON.stringify(Object.fromEntries(last))); renameSync(tape + '.tmp', tape) } catch {} } return all
    }, 3000)
    const slow = (ms, v) => new Promise((ok, no) => setTimeout(() => v ? ok(v) : no(Error('slow')), ms).unref())
    if (last.has(a)) return Promise.race([go().catch(() => last.get(a)), slow(1800, last.get(a))])
    try { return await Promise.race([go(), slow(20000)]) } catch { throw new Fault('BUSY', 'Trade history is temporarily unavailable.', 503) }
  }
  // 常数乘积，按池子现在的有效储备算，不含池子手续费
  async function quote(a, side, amount) {
    const t = settle(await find(a) || {}), x = +amount; if (!t?.base || !t.quote || !(x > 0)) throw new Fault('QUOTE', 'No quote is available for this market.', 422)
    const buy = side === 'buy', [i, o] = buy ? [t.quote, t.base] : [t.base, t.quote], out = o * x / (i + x)
    return { address: a, side, amountIn: n(x), amountOut: String(out), priceImpact: String(1 - out / (x * o / i)) }
  }
  const search = (q) => once('s' + q.toLowerCase(), async () => { const s = q.toLowerCase(), near = [...tokens.values()].filter((t) => t.name.toLowerCase().includes(s) || t.symbol.toLowerCase().includes(s)), far = isMint(q) ? [await find(q)].filter(Boolean) : best((await json('https://api.dexscreener.com/latest/dex/search?q=' + encodeURIComponent(q)).catch(() => null))?.pairs).filter((t) => +t.liquidityUsd > 4000); const m = new Map([...near, ...far].map((t) => [t.address, t])); return [...m.values()].sort((a, b) => b.marketCapUsd - a.marketCapUsd).slice(0, 8).map(show) }, 30000)
  return {
    async start() { setTimeout(async () => { for (const t of [...tokens.values()].sort((a, b) => b.volume24hUsd - a.volume24hUsd)) { if (ac.signal.aborted) return; if (!last.has(t.address)) await once('w' + t.address, () => trades(t.address)).catch(() => {}) } }, 3000).unref(); await refresh().catch((e) => console.warn('Market refresh failed:', e.message)); timer = setInterval(() => refresh().catch(() => {}), 15000); pump = setInterval(() => { if (jobs.length > 1) return; const L = [...tokens.values()].sort((a, b) => (b.hero >= 0) - (a.hero >= 0) || b.volume24hUsd - a.volume24hUsd); for (const [tf, old] of [['1h', 1500000], ['5m', 5400000], ['1m', 10800000], ['1d', 43200000]]) { const t = L.find((x) => { const h = saved(x.pair + '-' + tf); return !h || Date.now() - h.at > old }); if (t) return void pull(t, tf).catch(() => {}) } }, gap + 500); eye = setInterval(() => watch().catch(() => {}), 3000) },
    stop() { ac.abort(); clearInterval(timer); clearInterval(pump); clearInterval(eye) },
    // 全站读链共用这一条限速队列
    rpc, solUsd: () => +solUsd,
    list: () => ({ updatedAt, solUsd, items: [...tokens.values()].map(show) }), one: async (a) => { const t = await find(a); return t && show(t) }, image: async (a) => (await find(a))?.src, candles, trades, quote, search,
  }
}
