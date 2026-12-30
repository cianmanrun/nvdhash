import { getBase58Decoder, getBase58Encoder } from '@solana/codecs-strings'
import { clean } from '../common.mjs'
import { AMM as amm, PUMP as pump, SPL, T22, ZERO, field, now, pct, ui, valid as isMint } from './chain.mjs'

const api = 'https://frontend-api-v3.pump.fun/', chain = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
const enc = getBase58Encoder(), dec = getBase58Decoder()
const sig = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)
const slot = n => Number.isSafeInteger(n) && n > 0
const tryRead = fn => Promise.resolve().then(fn).catch(() => null)
const age = 86400000, txSource = 'Solana getTransaction', tapeSource = 'Pump.fun trades', coinSource = 'Pump.fun user-created-coins'

async function previous({ mint, creator, createdAt, json, cache }) {
  const time = Date.parse(createdAt)
  const page = isMint(creator) && Number.isFinite(time) ? await tryRead(() => cache('prev:' + creator, 60000, async () => {
    const r = await json(api + 'coins-v2/user-created-coins/' + creator + '?limit=50&offset=0&includeNsfw=true')
    if (!Array.isArray(r?.coins)) throw Error('coins')
    const at = now(), rows = new Map()
    for (const c of r.coins.slice(0, 50)) {
      if (c?.creator !== creator || !isMint(c.mint) || c.chain_id && c.chain_id !== chain || !slot(c.created_timestamp) || c.created_timestamp > Date.now()) continue
      const cap = c.market_cap_usd ?? c.usd_market_cap
      rows.set(c.mint, { mint: c.mint, symbol: clean(c.symbol), createdAt: new Date(c.created_timestamp).toISOString(),
        marketCapUsd: Number.isFinite(cap) && cap >= 0 ? String(cap) : null, source: coinSource, at })
    }
    return { rows: [...rows.values()], at, scanned: Math.min(50, r.coins.length), count: Number.isSafeInteger(r.count) ? r.count : null }
  })) : null
  const rows = page?.rows.filter(c => c.mint !== mint && Date.parse(c.createdAt) < time)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(c => ({ ...c }))
  const missing = rows?.filter(c => c.marketCapUsd == null).slice(0, 30).map(c => c.mint).join(',')
  if (missing) {
    const prices = await tryRead(() => cache('caps:' + missing, 60000, async () => {
      const pairs = await json('https://api.dexscreener.com/tokens/v1/solana/' + missing)
      const caps = new Map()
      for (const p of pairs) {
        const id = p.baseToken?.address, liquidity = p.liquidity?.usd
        if (p.chainId !== 'solana' || !Number.isFinite(p.marketCap) || p.marketCap < 0 || !(liquidity > 0)) continue
        if (!caps.has(id) || liquidity > caps.get(id).liquidity) caps.set(id, { liquidity, cap: String(p.marketCap) })
      }
      return { caps, at: now() }
    }))
    for (const c of rows) if (c.marketCapUsd == null && prices?.caps.has(c.mint)) {
      Object.assign(c, { marketCapUsd: prices.caps.get(c.mint).cap, source: 'DEX Screener', at: prices.at })
    }
  }
  const wrap = v => field(v, rows?.some(c => c.source === 'DEX Screener') ? coinSource + ' + DEX Screener' : coinSource, page?.at)
  return { previous: wrap(rows), coverage: wrap({ scanned: page?.scanned ?? null, reportedCount: page?.count ?? null,
    method: 'First 50 Pump.fun records for this creator. Only earlier Solana launches are included. Market caps are indexed USD values.' }) }
}

async function trades({ mint, creator, decimals, json, cache }) {
  if (!isMint(creator)) return null
  return tryRead(() => cache('sales:' + mint + ':' + creator + ':' + decimals, 30000, async () => {
    const r = await json(api + 'trades/' + chain + '/' + mint + '?limit=100&wallets=' + creator)
    if (!Array.isArray(r?.trades)) throw Error('trades')
    const rows = new Map()
    for (const t of r.trades.slice(0, 100)) {
      const b = t?.baseAmount
      if (t?.kind !== 'swap' || t.trader?.address !== creator || t.mint && t.mint !== mint || t.pool?.chainId && t.pool.chainId !== chain || !sig(t.txId) || !slot(+t.blockId) ||
          !['buy', 'sell'].includes(t.side) || !Number.isInteger(t.eventIndex) || b?.decimals !== decimals || typeof b?.raw !== 'string' || !/^[1-9]\d{0,19}$/.test(b.raw)) continue
      rows.set([t.txId, t.eventIndex, t.legIndex ?? 0].join(':'), { tx: t.txId, slot: +t.blockId, user: creator, buy: t.side === 'buy', raw: b.raw, ms: t.blockTimeMs, source: tapeSource })
    }
    return { rows: [...rows.values()], more: 'cursor' in r ? !!r.cursor : null, scanned: Math.min(100, r.trades.length), at: now() }
  }))
}

// 只读官方程序的成功指令及自 CPI 事件。余额减少、普通转账和第三方程序的同名日志都不能证明卖出。
function parseTx(x, mint, tx) {
  if (!x?.meta || x.meta.err || !slot(x.slot) || x.transaction?.signatures?.[0] !== tx) return null
  const msg = x.transaction.message, keys = msg.accountKeys, events = []
  const base = new Set([...(x.meta.preTokenBalances || []), ...(x.meta.postTokenBalances || [])]
    .filter(t => t.mint === mint).map(t => keys[t.accountIndex]?.pubkey))
  let init = false, creator = null
  for (const i of [...msg.instructions, ...(x.meta.innerInstructions || []).flatMap(g => g.instructions)]) {
    if ([SPL, T22].includes(i.programId) && /^initializeMint2?$/.test(i.parsed?.type) && i.parsed.info.mint === mint) init = true
    if (![pump, amm].includes(i.programId) || !i.data || i.data.length > 2048) continue
    const b = Buffer.from(enc.encode(i.data)), key = n => dec.decode(b.subarray(n, n + 32))
    const tag = b.toString('hex', 0, 8)
    // create 和 create_v2 的前三项均为 Borsh 字符串。旧版 create 只有 user。
    if (i.programId === pump && i.accounts?.[0] === mint && ['181ec828051c0777', 'd6904cec5f8b31b4'].includes(tag)) {
      let n = 8
      for (let k = 0; k < 3; k++) n += 4 + b.readUInt32LE(n)
      creator = b.length >= n + 32 ? key(n) : tag === '181ec828051c0777' && n === b.length ? i.accounts[7] : null
    }
    if (tag !== 'e445a52e51cb9a1d') continue
    const event = b.toString('hex', 8, 16)
    if (i.programId === pump && event === 'bddb7fd34ee661ee' && b.length >= 97 && key(16) === mint && b[64] <= 1) {
      events.push({ tx, slot: x.slot, user: key(65), buy: b[64] === 1, raw: String(b.readBigUInt64LE(56)) })
    }
    if (i.programId === amm && ['67f4521f2cf57777', '3e2f370aa503dc2a'].includes(event) && b.length >= 224 && base.has(key(192))) {
      events.push({ tx, slot: x.slot, user: key(160), buy: event === '67f4521f2cf57777', raw: String(b.readBigUInt64LE(24)) })
    }
  }
  const creation = init ? { slot: x.slot, tx, creator: isMint(creator) && creator !== ZERO ? creator : null, createdAt: slot(x.blockTime) ? new Date(x.blockTime * 1000).toISOString() : null } : null
  return { creation, slot: x.slot, events: events.filter(e => e.raw !== '0') }
}

function funding(buys, holders) {
  const index = new Map((holders || []).map(h => [h?.address, h?.addressInfo]))
  const paths = [], groups = new Map()
  for (const [buyer, buy] of buys) {
    let user = buyer, before = buy.slot
    const seen = new Set([user]), hops = []
    while (hops.length < 3) {
      const info = index.get(user), from = info?.fundingAddress
      if (!isMint(from) || seen.has(from) || !sig(info.fundingTx) || !slot(info.fundingSlot) || info.fundingSlot >= before || !(info.fundingAmount > 0)) break
      hops.push({ from, tx: info.fundingTx, slot: info.fundingSlot })
      if (!groups.has(from)) groups.set(from, [])
      groups.get(from).push(buyer)
      seen.add(from); user = from; before = info.fundingSlot
    }
    if (hops.length) paths.push({ buyer, hops })
  }
  return paths.length ? { paths, shared: [...groups].filter(([, users]) => users.length > 1).map(([from, buyers]) => ({ from, buyers })) } : null
}

export async function history(input) {
  const { mint, supply, decimals, metadata, creationTx, creationSlot, jupHolders, rpc, cache } = input
  let { creator, creatorAta, createdAt } = input
  let prior = previous(input), tape = await trades(input)
  const tx = id => tryRead(() => cache('parsed:' + mint + ':' + id, age, async () => {
    const x = await rpc('getTransaction', [id, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized' }])
    if (!x) throw Error('transaction')
    return parseTx(x, mint, id)
  }))
  const signatures = (addr, opts, ttl) => tryRead(() => cache('sigs:' + addr + JSON.stringify(opts), ttl, async () => {
    const rows = await rpc('getSignaturesForAddress', [addr, { ...opts, commitment: 'finalized' }])
    return rows.filter(r => !r.err && sig(r.signature) && slot(r.slot))
  }))
  const boundary = n => tryRead(() => cache('boundary:' + n, age, async () => {
    const block = await rpc('getBlock', [n, { transactionDetails: 'signatures', rewards: false, commitment: 'finalized', maxSupportedTransactionVersion: 1 }])
    const id = block?.signatures?.[0]
    if (!sig(id)) throw Error('block')
    return { id, time: block.blockTime }
  }))
  // 无首买记录时用邻近的公开 slot / 时间对定位翻页游标。估计值只用于找签名，仍须验证初始化指令。
  async function locate(time) {
    const ref = (jupHolders || []).map(h => h.addressInfo).filter(h => slot(h?.fundingSlot) &&
      Math.abs(Date.parse(h.fundingBlockTime) - time) < 86400000)
      .sort((a,b) => Math.abs(Date.parse(a.fundingBlockTime) - time) - Math.abs(Date.parse(b.fundingBlockTime) - time))[0]
    if (!ref) return null
    let n = ref.fundingSlot + Math.round((time + 3000 - Date.parse(ref.fundingBlockTime)) / 400)
    for (let i = 0; i < 2 && slot(n); i++) {
      const block = await boundary(n)
      if (!slot(block?.time)) return null
      const dt = block.time - time / 1000
      if (dt > 0 && dt <= 12) return block.id
      n += Math.round((3 - dt) / .4)
    }
  }
  const window = async from => {
    // 用窗口后一个区块的首签名定位历史，避免从热门币的最新成交一直翻到首发。
    const before = (await boundary(from + 3))?.id
    return signatures(mint, { limit: 100, ...(before && { before }) }, before ? age : 30000)
  }
  const firstBuy = () => tape?.rows.filter(t => t.buy && Math.abs(t.ms - Date.parse(createdAt)) < 5000).sort((a, b) => a.slot - b.slot)[0]
  const sameTime = t => t && Math.floor(t.ms / 1000) === Math.floor(Date.parse(createdAt) / 1000)
  const first = firstBuy(), hint = sig(creationTx) ? creationTx : first?.tx, time = Date.parse(createdAt)
  const guess = slot(creationSlot) ? creationSlot : sameTime(first) ? first.slot : null
  const candidate = hint ? tx(hint) : null
  const cursor = !guess && !hint && !metadata && Number.isFinite(time) ? await locate(time) : null
  const pending = guess ? window(guess) : cursor ? signatures(mint, { limit: 100, before: cursor }, age) : null
  let start = await candidate
  if (!start?.creation && (isMint(metadata) || !slot(creationSlot))) {
    const list = pending && !isMint(metadata) ? await pending : await signatures(isMint(metadata) ? metadata : mint, { limit: 100 }, 60000)
    const early = list?.filter(r => !Number.isFinite(time) || !r.blockTime || Math.abs(r.blockTime * 1000 - time) < 30000).at(-1)
    if (early && early.signature !== hint) start = await tx(early.signature)
  }
  const creation = start?.creation, from = creation?.slot ?? (slot(creationSlot) ? creationSlot : null)
  if (creation?.creator && creator !== creation.creator) {
    creator = creation.creator
    creatorAta = null
    tape = await trades({ ...input, creator })
  }
  if (creation?.createdAt) createdAt = creation.createdAt
  if (creator !== input.creator || Date.parse(createdAt) !== time && creation?.createdAt) prior = previous({ ...input, creator, createdAt })
  const rows = tape?.rows || [], end = from ? from + 2 : null, sample = new Map()
  if (creation) sample.set(creation.tx, start)
  let found = null
  if (from) {
    const list = await (from === guess || cursor ? pending : window(from))
    const ids = [...new Set(list?.filter(r => r.slot >= from && r.slot <= end && !sample.has(r.signature)).map(r => r.signature).reverse())]
    if (list) found = ids.length + sample.size
    await Promise.all(ids.slice(0, guess && from !== guess ? 2 : 4).map(async id => {
      const x = await tx(id)
      if (x && x.slot >= from && x.slot <= end) sample.set(id, x)
    }))
  }
  const buys = new Map(), indexed = from ? rows.filter(t => t.buy && t.slot >= from && t.slot <= end) : []
  const verified = [...sample.values()].flatMap(x => x.events).filter(e => e.buy)
  const seen = new Set(verified.filter(t => t.user === creator).map(t => t.tx))
  const evidence = [...verified, ...indexed.filter(t => !seen.has(t.tx))].sort((a, b) => a.slot - b.slot)
  let raw = 0n
  for (const b of evidence) {
    raw += BigInt(b.raw)
    if (!buys.has(b.user) || buys.get(b.user).slot > b.slot) buys.set(b.user, b)
  }
  const source = [from && !creation && 'Pump.fun curve', sample.size && txSource, indexed.length && tapeSource].filter(Boolean).join(' + ') || txSource
  const initial = firstBuy(), same = sameTime(initial) ? { tx: initial.tx, slot: initial.slot, raw: initial.raw } : null
  const launch = {
    buyers: field(buys.size || null, source),
    supplyPct: field(raw && supply ? pct(raw, BigInt(supply)) : null, source + ' + current mint supply'),
    evidence: field(evidence.length ? evidence.slice(0, 20).map(({ tx, slot, user, raw, source = txSource }) =>
      ({ tx, slot, user, raw, at: slot, source })) : null, source),
    funding: field(funding(buys, jupHolders), 'Jupiter holders + ' + source),
    coverage: field({ startSlot: from, endSlot: end, sampledTx: sample.size, foundTx: found, indexedCreatorBuys: indexed.length,
      sameSecondCreatorBuy: same, observedBuys: evidence.length || null, evidenceLimit: 20,
      method: 'The sample covers the creation slot and the next two slots. It includes up to 100 mint signatures, four additional transactions and indexed creator buys. Gross purchases are measured against current supply. The RPC scan can miss unindexed transactions and swaps outside Pump.fun and PumpSwap. A same-second trade alone cannot establish the creation slot. Funding follows up to three earlier links among the first 100 Jupiter holders. An exchange may fund unrelated buyers.' },
    'Solana getBlock + getSignaturesForAddress + ' + source + (same && !indexed.length ? ' + ' + tapeSource : ''))
  }
  let scanned = tape?.scanned ?? null, more = tape?.more ?? null, sales = rows.filter(t => !t.buy), soldSource = tapeSource, at = tape?.at
  let method = 'Up to 100 recent Pump.fun indexed creator swaps. Sales are limited to matched sell events and may omit other markets.'
  if (!rows.length && isMint(creator) && isMint(creatorAta)) {
    const list = await signatures(creatorAta, { limit: 10 }, 30000)
    const last = [...new Set(list?.map(r => r.signature))].slice(0, 2)
    const results = (await Promise.all(last.map(tx))).filter(Boolean)
    sales = results.flatMap(x => x.events).filter(e => !e.buy && e.user === creator)
    scanned = list ? results.length : null; more = null; at = now(); soldSource = txSource
    method = "The sample covers up to two recent successful transactions for the creator's associated token account. Only Pump.fun and PumpSwap sell events are included."
  }
  const sold = sales.length ? ui(sales.reduce((n, t) => n + BigInt(t.raw), 0n), decimals) : null
  return { creation: field(creation, txSource, creation?.slot), launch, history: await prior, sold: field(sold, soldSource, at),
    soldCoverage: field({ scanned, matched: scanned == null ? null : sales.length, more, method, txs: sales.map(t => t.tx) }, soldSource, at) }
}
