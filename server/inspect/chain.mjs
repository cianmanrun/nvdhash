import { createHash } from 'node:crypto'
import { getAddressCodec, getProgramDerivedAddress, isAddress } from '@solana/addresses'

export const SOL = 'So11111111111111111111111111111111111111112'
export const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'
export const AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'
export const CPMM = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'
const META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const ZERO = '11111111111111111111111111111111'
const codec = getAddressCodec()
const key = (b, i) => codec.decode(b, i)
const addr = (s) => codec.encode(s)
const pda = async (programAddress, ...seeds) => (await getProgramDerivedAddress({ programAddress, seeds }))[0]
export const valid = s => typeof s === 'string' && s.length <= 44 && isAddress(s)
export const ata = (mint, owner, program) => pda(ATA, addr(owner), addr(program), addr(mint))
export const derive = mint => Promise.all([pda(META, 'metadata', addr(META), addr(mint)), pda(PUMP, 'bonding-curve', addr(mint))])
export const now = () => new Date().toISOString()
export const field = (value, source, at) => ({ value: value ?? null, source, at: at ?? now() })
export const pct = (x, y) => y > 0n ? Number((x * 10000000000n + y / 2n) / y) / 1e8 : null
export function ui(x, d) {
  if (x == null || !Number.isInteger(d)) return null
  const n = String(x).padStart(d + 1, '0')
  return d ? (n.slice(0, -d) + '.' + n.slice(-d)).replace(/\.?0+$/, '') : n
}
const bytes = x => x?.data?.[1] === 'base64' ? Buffer.from(x.data[0], 'base64') : null
const disc = s => createHash('sha256').update('account:' + s).digest().subarray(0, 8)
const curves = disc('BondingCurve'), pools = disc('Pool'), ray = disc('PoolState')
const u64 = n => typeof n === 'string' && /^\d{1,20}$/.test(n) && BigInt(n) <= 0xffffffffffffffffn
export function mintInfo(x) {
  const parsed = x?.data?.parsed, m = parsed?.info
  if (![SPL, T22].includes(x?.owner) || parsed?.type !== 'mint' || !m?.isInitialized ||
    !u64(m.supply) || !Number.isInteger(m.decimals) || m.decimals < 0 || m.decimals > 255) return null
  return { ...m, program: x.owner }
}

export function mutable(mint, info, account) {
  const ext = info?.extensions?.find(x => x.extension === 'tokenMetadata')?.state
  if (ext?.mint === mint && 'updateAuthority' in ext) {
    if (ext.updateAuthority === null || ext.updateAuthority === ZERO) return false
    return valid(ext.updateAuthority) ? true : null
  }
  const b = bytes(account)
  if (account?.owner !== META || !b || b.length < 79 || b[0] !== 4 || key(b, 33) !== mint) return null
  // Metaplex 字符串有各自的字节长度，旧账户可能填充了零。
  let i = 65
  for (let k = 0; k < 3; k++) {
    if (i + 4 > b.length) return null
    i += 4 + b.readUInt32LE(i)
  }
  i += 2
  if (i >= b.length || b[i] > 1) return null
  if (b[i++]) {
    if (i + 4 > b.length) return null
    i += 4 + b.readUInt32LE(i) * 34
  }
  return b[i] <= 1 && b[i + 1] <= 1 ? !!b[i + 1] : null
}

export function curve(x) {
  const b = bytes(x)
  if (x?.owner !== PUMP || !b || b.length < 49 || b[48] > 1 || !b.subarray(0, 8).equals(curves)) return null
  const quote = b.length >= 115 ? key(b, 83) : ZERO
  return { complete: !!b[48], sol: quote === ZERO || quote === SOL, base: b.readBigUInt64LE(8),
    quote: b.readBigUInt64LE(16), real: b.readBigUInt64LE(24), slot: b.length >= 174 ? Number(b.readBigUInt64LE(166)) || null : null }
}

export function pool(x, mint) {
  const b = bytes(x), pump = x?.owner === AMM
  if (!b || !pump && x.owner !== CPMM || b.length < (pump ? 211 : 413) || !b.subarray(0, 8).equals(pump ? pools : ray)) return null
  const off = pump ? 43 : 168, vi = pump ? 139 : 72, mints = [key(b, off), key(b, off + 32)]
  if (mint === SOL || !mints.includes(mint) || !mints.includes(SOL)) return null
  const i = mints.indexOf(mint), u = o => b.readBigUInt64LE(o)
  // PumpSwap 的报价侧为带符号 i128。CPMM 须从两边分别扣除尚未提取的费用。
  const virtual = pump && b.length >= 261 ? (b.readBigInt64LE(253) << 64n) + u(245) : 0n
  const fees = k => u(341 + k) + u(357 + k) + u(397 + k)
  return { venue: pump ? 'PumpSwap' : 'Raydium CPMM', mints, i, vaults: [key(b, vi), key(b, vi + 32)],
    lp: key(b, pump ? 107 : 136), issued: u(pump ? 203 : 333) - (pump ? 0n : 100n),
    adjust: pump ? [0n, virtual] : [-fees(0), -fees(8)] }
}

export function liquidity(mint, decimals, pair, data) {
  const src = 'Solana getMultipleAccounts', at = data?.context?.slot
  const [x, left, right, lp] = data?.value || []
  const c = curve(x), p = pool(x, mint)
  let base, quote, burned, share, venue, real
  if (c?.sol && !c.complete) {
    venue = 'pump.fun'
    ;({ base, quote, real } = c)
  } else if (p) {
    venue = p.venue
    const vals = [left, right].map((v, i) => {
      const info = v?.data?.parsed?.info
      return [SPL, T22].includes(v?.owner) && v.data?.parsed?.type === 'account' && info?.mint === p.mints[i] && u64(info.tokenAmount?.amount)
        ? BigInt(info.tokenAmount.amount) + p.adjust[i] : null
    })
    base = vals[p.i]
    quote = vals[1 - p.i]
    const amount = mintInfo(lp)?.supply
    if (amount != null && p.issued > 0n && BigInt(amount) <= p.issued) {
      burned = BigInt(amount) === 0n
      share = pct(p.issued - BigInt(amount), p.issued)
    }
  }
  const ok = base > 0n && quote > 0n
  const impact = sol => {
    const n = BigInt(sol) * 1000000000n
    if (!ok || real != null && n * base / (quote + n) > real) return null
    return pct(n, quote + n)
  }
  const f = v => field(v, src, at)
  return { pool: f(venue && pair), venue: f(venue), tokenReserve: f(base > 0n ? ui(base, decimals) : null),
    solReserve: f(quote > 0n ? ui(quote, 9) : null), lpMint: f(p?.lp), lpBurned: f(burned), lpBurnedPct: f(share),
    buyImpactPct: field(ok ? { 1: impact(1), 10: impact(10), 100: impact(100) } : null, src + ' / constant product, excluding fees', at) }
}
