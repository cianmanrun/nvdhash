import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const dir = fileURLToPath(new URL('.', import.meta.url))
const licenses = ['post-quantum', 'hashes', 'curves'].map(name => {
  const path = dir + 'node_modules/@noble/' + name
  const { version } = JSON.parse(readFileSync(path + '/package.json'))
  return '@noble/' + name + '@' + version + '\n' + readFileSync(path + '/LICENSE', 'utf8')
})
await build({
  stdin: { resolveDir: dir, contents: `
    export { ml_kem768_x25519 as xwing } from '@noble/post-quantum/hybrid.js'
    export { ml_kem768 } from '@noble/post-quantum/ml-kem.js'
    export { extract, expand } from '@noble/hashes/hkdf.js'
    export { sha256 } from '@noble/hashes/sha2.js'
    export { sha3_256 } from '@noble/hashes/sha3.js'
    export { bytesToHex as hex, hexToBytes as bytes, concatBytes as cat } from '@noble/hashes/utils.js'
  ` },
  banner: { js: '/*!\n' + licenses.join('\n') + '*/' },
  format: 'esm', platform: 'browser', bundle: true, minify: true, legalComments: 'none',
  outfile: dir + '../../../app/js/ai/vendor/xwing.js',
})
