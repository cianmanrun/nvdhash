import { getAddressDecoder } from '@solana/addresses'
import { AMM, CPMM, PUMP, SPL, T22, ZERO, field, now, pct, ui, valid } from './chain.mjs'

const burn = new Set([ZERO, '1nc1nerator11111111111111111111111111111111'])
const decode = getAddressDecoder()
const contracts = new Set([AMM, CPMM, PUMP, 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m'])

export async function exclusions({ mint, json, rpc, cache }, book) {
  // 公开排行有时把金库本身列为持有人，且没有锁仓标签。只读前 64 字节以核准 mint 和控制人。
  const ids = book.rows.map(h => h.address).filter(valid).slice(0, 48)
  const [known, state] = await Promise.all([
    cache('labels:' + mint, 300000, async () => {
      const r = await json('https://api.rugcheck.xyz/v1/tokens/' + mint + '/report')
      if (r?.mint !== mint || !r.knownAccounts) throw Error('labels')
      return Object.entries(r.knownAccounts).filter(([, x]) => /^(AMM|CLOB|LOCKER|BURN|VAULT)$/.test(x?.type))
        .map(([key]) => key).concat(Object.values(r.lockers || {}).map(x => x.tokenAccount)).filter(valid)
    }).catch(() => null),
    ids.length ? cache('custody:' + mint + ':' + book.at, 60000, async () => {
      const r = await rpc('getMultipleAccounts', [ids, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 64 } }])
      return { at: r.context.slot, vaults: ids.filter((id, n) => {
        const a = r.value[n]
        if (contracts.has(a?.owner)) return true
        if (![SPL, T22].includes(a?.owner) || a.data?.[1] !== 'base64') return false
        const b = Buffer.from(a.data[0], 'base64')
        return b.length >= 64 && decode.decode(b) === mint && decode.decode(b, 32) === id
      }) }
    }).catch(() => null) : null
  ])
  return { known, state }
}
export async function owners({ mint, rpc, json, cache }) {
  return cache('owners:' + mint, 45000, async () => {
    const d = await json('https://datapi.jup.ag/v1/holders/' + mint).catch(() => null)
    if (Array.isArray(d?.holders) && d.holders.length) {
      return { rows: d.holders.slice(0, 100), count: d.count, source: 'Jupiter holders', at: now() }
    }
    // 公共节点有时禁用排行查询。标准 RPC 仅列 20 个代币账户，合并和排除后不能补排名。
    const list = await rpc('getTokenLargestAccounts', [mint, { commitment: 'confirmed' }]).catch(() => null)
    const keys = list?.value?.map(x => x.address).filter(valid).slice(0, 20)
    const r = keys?.length && await rpc('getMultipleAccounts', [keys, { encoding: 'jsonParsed', commitment: 'confirmed' }]).catch(() => null)
    const sums = new Map()
    for (const x of r?.value || []) {
      const a = x?.data?.parsed?.info
      if (a?.mint === mint && valid(a.owner) && /^\d+$/.test(a.tokenAmount?.amount)) sums.set(a.owner, (sums.get(a.owner) || 0n) + BigInt(a.tokenAmount.amount))
    }
    return { rows: [...sums].map(([address, raw]) => ({ address, raw })), source: 'Solana getTokenLargestAccounts + getMultipleAccounts', at: r?.context.slot || now() }
  })
}

function raw(v, decimals) {
  const m = /^(\d{1,32})(?:\.(\d{1,32}))?(?:e([+-]?\d{1,2}))?$/i.exec(String(v))
  if (!m) return null
  const p = decimals + Number(m[3] || 0) - (m[2]?.length || 0), n = BigInt(m[1] + (m[2] || ''))
  if (p >= 0) return n * 10n ** BigInt(p)
  const div = 10n ** BigInt(-p)
  return (n + div / 2n) / div
}

export function ranking({ book, m, exclude, locks = [], count, countAt, known, state }) {
  const { at, rows } = book
  const source = [book.source, known && 'Rugcheck', state && 'Solana getMultipleAccounts'].filter(Boolean).join(' + ')
  const omit = new Set([...burn, ...exclude, ...locks, ...(known || []), ...(state?.vaults || [])])
  const seen = new Set(), top = []
  if (m) for (const h of rows) {
    if (!valid(h.address) || omit.has(h.address) || seen.has(h.address)) continue
    const tags = [h.tags, h.holderTags, h.walletCategories].flat().map(t => typeof t === 'string' ? t : t?.id)
    if (tags.some(t => /pool|burn|locked|locker|vesting|bonding.?curve|^amm$|liquidity/i.test(t))) continue
    const n = h.raw ?? raw(h.amount, m.decimals)
    if (n == null || n <= 0n || n > BigInt(m.supply)) continue
    seen.add(h.address)
    top.push({ owner: h.address, n })
  }
  top.sort((a, b) => a.n === b.n ? 0 : a.n > b.n ? -1 : 1)
  const sum = top.slice(0, 10).reduce((n, x) => n + x.n, 0n), countOK = n => Number.isSafeInteger(n) && n >= 0
  const cap = m && BigInt(m.supply)
  const items = top.slice(0, 20).map(x => ({ owner: x.owner, amount: ui(x.n, m.decimals), pct: pct(x.n, cap) }))
  return { top20: field(items.length ? items : null, source, at),
    top10Pct: field(top.length >= 10 && sum <= cap ? pct(sum, cap) : null, source, at),
    coverage: field({ sampled: rows.length, retained: items.length, partial: items.length < 20 || !source.startsWith('Jupiter') || !known || !state,
      vaultSlot: state?.at ?? null, excluded: rows.filter(h => omit.has(h.address)).map(h => h.address) }, source, at),
    count: countOK(book.count) ? field(book.count, book.source, at) : field(countOK(count) ? count : null, 'Jupiter assets', countAt) }
}

export async function balance({ mint, creator, m, rpc, cache }) {
  const src = 'Solana getTokenAccountsByOwner'
  if (!m || !creator) return field(null, src)
  return cache('balance:' + creator + ':' + mint, 30000, async () => {
    const r = await rpc('getTokenAccountsByOwner', [creator, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]).catch(() => null)
    if (!Array.isArray(r?.value)) return field(null, src)
    let n = 0n
    for (const { account } of r.value) {
      const x = account?.data?.parsed?.info
      if (x?.mint !== mint || x.owner !== creator || !/^\d+$/.test(x.tokenAmount?.amount)) return field(null, src, r.context.slot)
      n += BigInt(x.tokenAmount.amount)
    }
    return field(ui(n, m.decimals), src, r.context.slot)
  })
}
