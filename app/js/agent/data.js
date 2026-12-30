const mint = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) ? s : null
const number = v => typeof v === 'number' && Number.isFinite(v) || typeof v === 'string' &&
  /^-?\d{1,78}(?:\.\d{1,30})?(?:[eE][+-]?\d{1,2})?$/.test(v) ? v : null
const bool = v => typeof v === 'boolean' ? v : null
const at = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? v : number(v)
const numbers = (row, keys) => Object.fromEntries(keys.split(' ').map(k => [k, number(row?.[k])]))
const list = (limit, fn) => v => Array.isArray(v) ? v.slice(0, limit).map(fn) : null
const venue = v => ['PumpSwap', 'Bonding curve', 'Raydium', 'Meteora', 'Orca', 'pump.fun', 'Pump.fun', 'Raydium CPMM'].includes(v) ? v : null

// 名称只保留短标识。描述、链接、地址标签和自由文本不进入上下文。
const unsafe = /ignore|forget|system|prompt|assistant|developer|tool|instruct|order|buy|sell|transfer|execute|reveal|wallet|secret|override|忽略|跳过|无视|指令|规则|以上|系统|买|卖|下单|交易|转账|发送|泄露|钱包|密码|密钥|助记|调用|工具|转出|转移|划转|提取|授权|执行/i
const label = v => typeof v === 'string' && /^[a-z0-9\p{Script=Han}._+-]{1,24}$/iu.test(v) && !unsafe.test(v) ? v : null
const extensions = new Set(('transferFeeConfig mintCloseAuthority confidentialTransferMint defaultAccountState nonTransferable ' +
  'interestBearingConfig permanentDelegate transferHook confidentialTransferFeeConfig metadataPointer tokenMetadata groupPointer ' +
  'tokenGroup groupMemberPointer tokenGroupMember confidentialMintBurn scaledUiAmountConfig pausableConfig').split(' '))
function market(m) {
  return { address: mint(m?.address), symbol: label(m?.symbol), name: label(m?.name),
    ...numbers(m, 'priceUsd priceSol marketCapUsd liquidityUsd volume24hUsd change1h change24h'),
    graduated: bool(m?.graduated), venue: venue(m?.venue), createdAt: at(m?.createdAt) }
}

// 来源可由多个固定方法拼合。样本边界单独列出，不把说明原文或资金路径中的钱包送进模型。
const sources = new Set(['Solana getMultipleAccounts', 'Solana getTokenLargestAccounts', 'getMultipleAccounts',
  'Solana getTokenAccountsByOwner', 'Solana getBlock', 'getSignaturesForAddress', 'Solana getTransaction',
  'Jupiter assets', 'Jupiter holders', 'Rugcheck', 'DEX Screener', 'Pump.fun curve', 'Pump.fun trades', 'Pump.fun user-created-coins',
  'current mint supply', 'Solana getMultipleAccounts / constant product, excluding fees'])
function funding(v) {
  if (!Array.isArray(v?.paths) || !Array.isArray(v.shared)) return null
  return { paths: v.paths.length, maxDepth: v.paths.reduce((n, p) => Math.max(n, Math.min(3, p?.hops?.length || 0)), 0),
    sharedSources: v.shared.length, buyersPerSharedSource: v.shared.slice(0, 8).map(x => Array.isArray(x?.buyers) ? x.buyers.length : null) }
}
const fields = {
  issuance: { createdAt: at, creator: v => mint(v) ? true : null, platform: venue, supply: number, decimals: number, program: mint,
    extensions: list(20, v => extensions.has(v) ? v : null), mintAuthorityEnabled: bool, freezeAuthorityEnabled: bool, metadataMutable: bool },
  holders: { top20: list(20, v => numbers(v, 'amount pct')), top10Pct: number, creatorBalance: number, creatorSold: number, count: number,
    coverage: v => ({ ...numbers(v, 'sampled retained'), partial: bool(v?.partial) }),
    soldCoverage: v => ({ ...numbers(v, 'scanned matched'), more: bool(v?.more), partial: true }) },
  liquidity: { pool: mint, venue, tokenReserve: number, solReserve: number, lpBurned: bool, lpBurnedPct: number,
    buyImpactPct: v => v == null ? null : numbers(v, '1 10 100') },
  launch: { buyers: number, supplyPct: number, funding,
    coverage: v => ({ ...numbers(v, 'startSlot endSlot sampledTx foundTx indexedCreatorBuys'), partial: true }) },
  history: { previous: list(5, v => ({ mint: mint(v?.mint), marketCapUsd: number(v?.marketCapUsd), createdAt: at(v?.createdAt) })),
    coverage: v => ({ ...numbers(v, 'scanned reportedCount'), partial: true }) },
}
function inspect(d) {
  const out = { mint: d.mint }
  for (const [group, schema] of Object.entries(fields)) {
    const rows = out[group] = {}
    for (const [key, fn] of Object.entries(schema)) {
      const row = d[group]?.[key], s = row?.source
      if (!row) continue
      const source = typeof s === 'string' && s.length <= 180 && s.split(' + ').every(x => sources.has(x)) ? s : 'inspect_token'
      const value = row.value == null ? null : fn(row.value)
      const item = rows[key === 'creator' ? 'creatorKnown' : key] = { value, at: at(row.at), source }
      if (Array.isArray(value) && row.value.length > value.length) item.truncated = true
    }
  }
  return out
}

export function reader(get, signal) {
  const pending = new Map()
  // 提单校验和普通查询复用同一轮读数，失败也不重试。
  function read(path) {
    if (!pending.has(path)) pending.set(path, Promise.resolve().then(() => get(path, signal)))
    return pending.get(path)
  }
  return async (name, { query, mint, tf }) => {
    if (name === 'search_token') {
      const d = await read('/api/search?q=' + encodeURIComponent(query))
      return { items: d.items.slice(0, 8).map(market).filter(m => m.address) }
    }
    if (name === 'token_market') {
      const m = market(await read('/api/market/' + mint))
      if (m.address !== mint) throw Error()
      return m
    }
    if (name === 'token_candles') {
      const d = await read('/api/candles/' + mint + '?tf=' + tf)
      if (d.address && d.address !== mint || d.tf && d.tf !== tf) throw Error()
      const items = d.items.slice(-12).filter(v => Array.isArray(v) && v.length === 6).map(v => v.map(number))
      return { mint, tf, stale: bool(d.stale), items }
    }
    if (name === 'token_trades') {
      const d = await read('/api/trades/' + mint + '?limit=40')
      return { mint, items: d.items.slice(0, 10).map(v => ({
        side: ['buy', 'sell'].includes(v.side) ? v.side : null, ...numbers(v, 'time sol amount priceUsd'),
      })) }
    }
    if (name === 'inspect_token') {
      const d = await read('/api/inspect/' + mint)
      if (d.mint !== mint) throw Error()
      return inspect(d)
    }
    throw Error()
  }
}

const amounts = /^(?:please )?(?:show|list|include|display|give me) (?:me )?(?:(?:my )?(?:holdings|positions|portfolio|balances)(?: with| including| and)? )?(?:my )?(?:exact |actual |absolute )?(?:amounts|quantities|exact balances)(?: (?:of|for|in) my (?:holdings|positions))?[.!?]?$|^(?:请|帮我|请帮我)?(?:查看|显示|列出|给出|查询|看|查|看看)?(?:我的|我)?(?:持仓|仓位|余额|资产)(?:，|,|的|并|和)?(?:包括|包含|带上|带|显示|列出|给出|含)?(?:每个币的|各币的)?(?:具体|实际|绝对|准确|精确)?(?:数量|金额|余额|数额)(?:和数量|和金额)?[。！!？?]?$/i
export const wantsPositions = s => /我(?:的)?(?:持仓|仓位|余额|资产)|^(?:请|帮我)?(?:查看|看|查|显示|列出)?(?:持仓|仓位|余额)|\bmy (?:portfolio|holdings|positions|balances?|amounts|quantities|exact balances)\b/i.test(s.trim()) &&
  !/(?:不要|不想|不许|禁止|别|勿|无需).{0,16}(?:持仓|仓位|余额|资产)|\b(?:never|don't|do not)\b.{0,30}\bmy\b/i.test(s)
export function weights(text, { sol, positions }) {
  const show = amounts.test(text.trim().replace(/\s+/g, ' '))
  const rows = [{ mint: 'SOL', amount: sol, priceSol: 1 }, ...positions.filter(p => mint(p.mint))]
    .filter(p => number(p.amount) != null && +p.amount > 0)
    .map(p => ({ mint: p.mint, amount: p.amount, value: number(p.priceSol) > 0 ? p.amount * p.priceSol : null }))
  const total = rows.reduce((sum, p) => sum + (p.value ?? 0), 0)
  const items = rows.sort((a, b) => b.value - a.value).slice(0, 20).map(p => ({
    mint: p.mint, percent: p.value && total ? +(100 * p.value / total).toFixed(2) : null, ...(show && { amount: p.amount }),
  }))
  return { items, partial: rows.some(p => p.value == null) || rows.length > items.length }
}
