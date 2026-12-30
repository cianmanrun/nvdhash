// 独立对账只读成交前的原始账户，适用于已登记的无转账费资产。创建槽测试须传 a.slot。
// Pump IDL e244b35，pump-rust-client 0.5.0 (math/{amm,bonding_curve,fees}.rs)。
// Raydium cp-swap 4de1349 (states/pool.rs, curve/{calculator,fees}.rs)。
import { PublicKey } from '@solana/web3.js'

const pump = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P')
const u64 = (b, i) => b.readBigUInt64LE(i)
const tail = (b, i) => b.length >= i + 8 ? u64(b, i) : 0n
const u128 = (b, i) => u64(b, i) + (u64(b, i + 8) << 64n)
const fee = (n, r, d = 10000n) => (n * r + d - 1n) / d
const out = (n, x, y) => n * y / (x + n)

function rates(a, curve, base, sol) {
  const p = a[0].data, g = a[12].data, f = a[curve ? 25 : 16].data
  const canonical = curve || PublicKey.findProgramAddressSync([
    Buffer.from('pool-authority'), new PublicKey(a[1].key).toBuffer()
  ], pump)[0].toBuffer().equals(p.subarray(11, 43))
  let i = 41 // 非官方池使用 flat_fees
  if (canonical) {
    const mayhem = p[curve ? 81 : 243]
    const supply = mayhem ? (curve ? u64(p, 40) : 10n ** 15n) : u64(a[1].data, 36)
    const cap = sol * supply / base
    const n = f.readUInt32LE(65)
    if (!n || 69 + 40 * n > f.length) throw Error('Invalid fee tiers.')
    let j = 69 + 40 * (n - 1)
    while (j > 69 && u128(f, j) > cap) j -= 40
    i = j + 16
  }
  const owner = curve ? 49 : 211
  const custom = g[curve ? 1045 : 940] && tail(p, curve ? 115 : 261)
  const creator = p.subarray(owner, owner + 32).some(Boolean) ? custom || u64(f, i + 16) : 0n
  let protocol = u64(f, i + 8)
  if (curve && a.slot != null && p.length >= 206 && u64(p, 166) > 0n &&
      BigInt(a.slot) <= u64(p, 166) && !new PublicKey(a[2].key).toBuffer().equals(p.subarray(174, 206))) {
    protocol += tail(g, 1096)
  }
  return [curve ? 0n : u64(f, i), protocol, creator]
}

function raydium(a, buy, amount) {
  const p = a[0].data, cfg = a[13].data
  const input = buy ? 15 : 14, output = buy ? 14 : 15
  const side = new PublicKey(a[input].key).toBuffer().equals(p.subarray(72, 104)) ? 0 : 1
  const reserve = (k, s) => u64(a[k].data, 64) - u64(p, 341 + 8*s) - u64(p, 357 + 8*s) - u64(p, 397 + 8*s)
  const x = reserve(input, side), y = reserve(output, 1 - side)
  if (x <= 0n || y <= 0n) throw Error('Invalid pool reserves.')
  // 从输入收取时合并费率向上取整一次。协议和基金只分账，不再从成交量中扣。
  const onInput = p[389] === 0 || p[389] === side + 1
  const creator = p[390] ? u64(cfg, 108) : 0n
  const net = amount - fee(amount, u64(cfg, 12) + (onInput ? creator : 0n), 1000000n)
  const gross = out(net, x, y)
  return onInput ? gross : gross - fee(gross, creator, 1000000n)
}

export function quote(venue, buy, amount, a) {
  if (venue === 3) return raydium(a, buy, amount)
  if (venue !== 1 && venue !== 2) throw Error('Invalid venue.')
  const p = a[0].data, curve = venue === 1
  if (curve ? p[48] : p[244]) throw Error(curve ? 'The curve is complete.' : 'Cashback requires PumpSwap v1.')
  const base = curve ? u64(p, 8) : u64(a[13].data, 64)
  const vault = curve ? u64(p, 32) : u64(a[14].data, 64)
  const virtual = !curve && p.length >= 261 ? BigInt.asIntN(128, u128(p, 245)) : 0n
  const sol = curve ? u64(p, 16) : vault + virtual
  if (base <= 0n || sol <= 0n) throw Error('Invalid pool reserves.')
  const [lp, protocol, creator] = rates(a, curve, base, sol)
  const fees = n => fee(n, lp) + fee(n, protocol) + fee(n, creator)
  if (buy) {
    // exact_in_fee_amounts 逐项向上取整，超预算才回扣；再减 1 作为恒定乘积的净输入。
    let net = amount * 10000n / (10000n + lp + protocol + creator)
    const cost = net + fees(net)
    if (cost > amount) net -= cost - amount
    if (net <= 1n) throw Error('Insufficient input.')
    const tokens = out(net - 1n, sol, base)
    if (curve && tokens > u64(p, 24)) throw Error('Insufficient curve tokens.')
    return tokens
  }
  const gross = out(amount, base, sol)
  // PumpSwap 对未提取费用只做可支付性检查，定价时已含在带符号虚拟储备内。
  const real = curve ? vault : vault - tail(p, 271) - tail(p, 279)
  if (gross - fee(gross, lp) > real) throw Error('Insufficient real quote reserves.')
  const net = gross - fees(gross)
  if (net <= 0n) throw Error('Insufficient input.')
  return net
}
