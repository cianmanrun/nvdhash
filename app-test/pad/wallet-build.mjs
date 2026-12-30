import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import defaults from '../../pad/config.json' with { type: 'json' }
import { publicFees } from '../../pad/launch/public-fees.mjs'

const dir = new URL('../../pad/launch/', import.meta.url)
const { build } = createRequire(new URL('package.json', dir))('esbuild')
const contents = `
  export const launchFees = ${JSON.stringify(publicFees(defaults.fee))}
  export { createLaunch } from './index.mjs'
  export { readBudget, units } from './priority.mjs'
  export { findAssociatedTokenPda } from '@solana-program/token'
  export { claimCreator, creatorFees } from './fees.mjs'
  export { buy, sell, quote } from './trade.mjs'
  export { getBase64EncodedWireTransaction, getTransactionEncoder, getTransactionDecoder,
    getBase58Encoder, getBase58Decoder, getCompiledTransactionMessageDecoder } from '@solana/kit'
  export { DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS as DBC, MIGRATION_DAMM_V2_DISCRIMINATOR,
    CLAIM_TRADING_FEE_DISCRIMINATOR, WITHDRAW_MIGRATION_FEE_DISCRIMINATOR } from '@meteora-ag/dynamic-bonding-curve-sdk'
  export { CP_AMM_PROGRAM_ADDRESS as DAMM, CLAIM_POSITION_FEE_DISCRIMINATOR } from '@meteora-ag/cp-amm-sdk'
`
const { outputFiles: [out] } = await build({
  stdin: { contents, resolveDir: fileURLToPath(dir) },
  platform: 'browser', format: 'esm', target: 'es2022', minify: true, bundle: true, write: false
})
await writeFile(new URL('../../app/vendor/pad-launch.js', import.meta.url), out.contents)
console.log('pad-launch.js', out.contents.length, 'gzip', gzipSync(out.contents).length)
