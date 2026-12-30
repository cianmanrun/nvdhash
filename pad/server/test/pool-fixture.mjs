import { createRequire } from 'node:module'
import { expectedConfig } from '../../launch/config.mjs'
import settings from '../../config.json' with { type: 'json' }

const launch = createRequire(new URL('../../launch/package.json', import.meta.url))
export const d = launch('@meteora-ag/dynamic-bonding-curve-sdk'), a = launch('@meteora-ag/cp-amm-sdk')
export const blank = codec => codec.decode(Buffer.alloc(codec.fixedSize))
export const acct = (owner, b) => ({ owner, data: [Buffer.from(b).toString('base64'), 'base64'],
  executable: false, lamports: 10_000_000, space: b.length, rentEpoch: 0 })

function template(args) {
  const site = args.settings ?? settings
  return expectedConfig(args.params ?? '750000000', { ...site, platformWallet: site.platformWallet ?? args.creator })
}

export function dbcAccount(args) {
  const c = template(args), p = blank(d.getVirtualPoolCodec())
  Object.assign(p.poolState, { baseMint: args.mint, config: args.config, creator: args.creator,
    sqrtPrice: c.sqrtStartPrice, baseReserve: c.preMigrationTokenSupply }, args.state)
  return acct(d.DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS, d.getVirtualPoolEncoder().encode(p))
}

export function dbcConfigAccount(args) {
  return acct(d.DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS, d.getPoolConfigEncoder().encode(template(args)))
}

export const clockKey = 'SysvarC1ock11111111111111111111111111111111'
export function clockAccount(slot = 1000, timestamp = 1_800_000_000) {
  const time = Buffer.alloc(40)
  time.writeBigUInt64LE(BigInt(slot))
  time.writeBigInt64LE(BigInt(timestamp), 32)
  return acct('Sysvar1111111111111111111111111111111111111', time)
}
