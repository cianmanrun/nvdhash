import test from 'node:test'
import assert from 'node:assert/strict'
import { getAddressCodec } from '@solana/addresses'
import { AMM, CPMM, PUMP, SOL, SPL, T22, ZERO, curve, liquidity, mintInfo, mutable, pct, pool, ui } from './chain.mjs'

const codec = getAddressCodec(), [mint, pair, left, right, lp] = [1, 2, 3, 4, 5].map(n => codec.decode(Buffer.alloc(32, n)))
const META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
const raw = (owner, b) => ({ owner, data: [b.toString('base64'), 'base64'] })
const parsed = (owner, type, info) => ({ owner, data: { parsed: { type, info } } })
const supply = (s, owner = SPL) => parsed(owner, 'mint', { isInitialized: true, decimals: 6, supply: s })
const vault = (mint, n, owner = SPL) => parsed(owner, 'account', { mint, tokenAmount: { amount: String(n) } })
const read = (...value) => liquidity(mint, 6, pair, { context: { slot: 123 }, value })
const impacts = { 1: 1, 10: 9.17431193, 100: 50.25125628 }

function state(program, reversed = false, size = program === AMM ? 261 : 637) {
  const b = Buffer.alloc(size), pump = program === AMM, m = pump ? 43 : 168, v = pump ? 139 : 72
  b.write(pump ? 'f19a6d0411b16dbc' : 'f7ede3f5d7c3de46', 'hex')
  b.set(codec.encode(reversed ? SOL : mint), m); b.set(codec.encode(reversed ? mint : SOL), m + 32)
  b.set(codec.encode(left), v); b.set(codec.encode(right), v + 32); b.set(codec.encode(lp), pump ? 107 : 136)
  b.writeBigUInt64LE(pump ? 1000n : 1100n, pump ? 203 : 333)
  return b
}
function bonding() {
  const b = Buffer.alloc(206)
  b.write('17b7f83760d8ac60', 'hex')
  b.writeBigUInt64LE(1000000000n, 8); b.writeBigUInt64LE(99000000000n, 16)
  b.writeBigUInt64LE(10000000n, 24); b.writeBigUInt64LE(123n, 166)
  return b
}

test('PumpSwap decodes both halves of signed i128 and applies the virtual quote exactly once', () => {
  for (const n of [1n << 100n, -(1n << 100n) - 1n, 2000000000n, -2000000000n]) {
    const b = state(AMM)
    b.writeBigUInt64LE(BigInt.asUintN(64, n), 245); b.writeBigInt64LE(n >> 64n, 253)
    const x = raw(AMM, b), p = pool(x, mint)
    assert.deepEqual(p.adjust, [0n, n])
    assert.deepEqual(p.vaults, [left, right])
    if (n > -10000000000n && n < 10000000000n) {
      const r = read(x, vault(mint, 99000000, T22), vault(SOL, 99000000000n - n))
      assert.equal(r.solReserve.value, '99')
      assert.deepEqual(r.buyImpactPct.value, impacts)
      for (const f of Object.values(r)) { assert.equal(f.at, 123); assert.match(f.source, /getMultipleAccounts/) }
    } else if (n < 0n) assert.equal(read(x, vault(mint, 11), vault(SOL, 10)).buyImpactPct.value, null)
  }
})

test('Legacy accounts omit additional fields, truncated required fields are rejected', () => {
  const b = state(AMM, false, 211)
  assert.deepEqual(pool(raw(AMM, b), mint).adjust, [0n, 0n])
  assert.equal(pool(raw(AMM, b.subarray(0, 210)), mint), null)
  assert.equal(pool(raw(CPMM, state(CPMM).subarray(0, 412)), mint), null)
  assert.equal(curve(raw(PUMP, bonding().subarray(0, 49))).slot, null)
  assert.equal(curve(raw(PUMP, bonding().subarray(0, 48))), null)
})

test('Curve quotes stop at real token reserves, graduation or a non-SOL quote', () => {
  const b = bonding()
  assert.equal(curve(raw(PUMP, b)).slot, 123)
  assert.deepEqual(read(raw(PUMP, b)).buyImpactPct.value, { 1: 1, 10: null, 100: null })
  b.writeBigUInt64LE(9999999n, 24)
  assert.equal(read(raw(PUMP, b)).buyImpactPct.value[1], null)
  b[48] = 1
  assert.equal(read(raw(PUMP, b)).buyImpactPct.value, null)
  b[48] = 2
  assert.equal(curve(raw(PUMP, b)), null)
  b[48] = 0; b.set(codec.encode(mint), 83)
  assert.equal(read(raw(PUMP, b)).solReserve.value, null)
})

test('CPMM deducts protocol, fund and creator fees from the correct vault in both orientations', () => {
  for (const reversed of [false, true]) {
    const b = state(CPMM, reversed)
    for (const [i, off] of [341, 349, 357, 365, 397, 405].entries()) b.writeBigUInt64LE(BigInt(i + 1), off)
    const x = raw(CPMM, b), p = pool(x, mint)
    assert.deepEqual(p.adjust, [-9n, -12n])
    assert.equal(p.i, +reversed)
    const v = p.mints.map((m, i) => vault(m, (m === SOL ? 99000000000n : 99000000n) + (i ? 12n : 9n)))
    const r = read(x, ...v, supply('750'))
    assert.equal(r.solReserve.value, '99')
    assert.equal(r.tokenReserve.value, '99')
    assert.deepEqual(r.buyImpactPct.value, impacts)
    assert.equal(r.lpBurnedPct.value, 25)
    assert.equal(read(x, vault(p.mints[0], 8), v[1]).buyImpactPct.value, null)
  }
})

test('LP supply distinguishes total burn, partial burn, intact supply and missing evidence', () => {
  for (const venue of [AMM, CPMM]) {
    const x = raw(venue, state(venue))
    for (const [n, burned, share] of [['0', true, 100], ['300', false, 70], ['1000', false, 0], ['1001', null, null], [null, null, null]]) {
      const r = read(x, null, null, n == null ? null : supply(n))
      assert.equal(r.lpMint.value, lp)
      assert.equal(r.lpBurned.value, burned)
      assert.equal(r.lpBurnedPct.value, share)
    }
  }
})

test('An incorrect owner, discriminator, mint or vault cannot support a quote', () => {
  const b = state(AMM), x = raw(AMM, b)
  assert.equal(pool(raw(META, b), mint), null)
  assert.equal(pool(x, SOL), null)
  assert.equal(pool(x, pair), null)
  assert.equal(curve(raw(AMM, bonding())), null)
  b[0] ^= 1
  assert.equal(pool(raw(AMM, b), mint), null)
  const fake = parsed(SPL, 'mint', { mint, tokenAmount: { amount: '10' } })
  for (const v of [vault(pair, 10), vault(mint, 10, META), vault(mint, '-1'), vault(mint, '18446744073709551616'), fake, null]) {
    assert.equal(read(x, v, vault(SOL, 200)).buyImpactPct.value, null)
  }
})

test('Metaplex metadata skips byte-length strings and creators, rejecting malformed data', () => {
  const b = Buffer.alloc(200)
  b[0] = 4; b.set(codec.encode(mint), 33)
  let i = 65
  for (const text of ['币\0', 'SYM', 'https://example.org']) {
    b.writeUInt32LE(Buffer.byteLength(text), i)
    i += 4 + b.write(text, i + 4)
  }
  i += 2; b[i++] = 1; b.writeUInt32LE(2, i); i += 4 + 68
  const check = () => mutable(mint, null, raw(META, b))
  assert.equal(check(), false)
  b[i + 1] = 1
  assert.equal(check(), true)
  assert.equal(mutable(pair, null, raw(META, b)), null)
  assert.equal(mutable(mint, null, raw(SPL, b)), null)
  assert.equal(mutable(mint, null, raw(META, b.subarray(0, i + 1))), null)
  b[i + 1] = 2
  assert.equal(check(), null)
  b[i + 1] = 1; b[i] = 2
  assert.equal(check(), null)
  b[i] = 0; b.writeUInt32LE(0xffffffff, 65)
  assert.equal(check(), null)
})

test('Token-2022 metadata authority must refer to this mint', () => {
  const check = (updateAuthority, id = mint) => mutable(mint, { program: T22, extensions: [
    { extension: 'tokenMetadata', state: { mint: id, updateAuthority } }] })
  assert.equal(check(null), false)
  assert.equal(check(ZERO), false)
  assert.equal(check(pair), true)
  assert.equal(check(pair, left), null)
  assert.equal(check('x'), null)
})

test('Amounts retain u64 precision through decimal conversion and percentage rounding', () => {
  const n = '18446744073709551615'
  assert.equal(mintInfo(supply(n, T22)).supply, n)
  assert.equal(mintInfo(supply(n, AMM)), null)
  assert.equal(mintInfo(supply(42)), null)
  assert.equal(mintInfo(supply('18446744073709551616')), null)
  assert.equal(ui(n, 9), '18446744073.709551615')
  assert.equal(ui('1000000000', 6), '1000')
  assert.equal(ui('1', 18), '0.000000000000000001')
  assert.equal(ui('0', 9), '0')
  assert.equal(ui(n, 0), n)
  assert.equal(pct(1n, 6n), 16.66666667)
  assert.equal(pct(1n, 0n), null)
})
