// Adapt the machine's streaming GGUF counter for browser use without changing any measured machine files.
import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const resolve = name => fileURLToPath(new URL('../'+name, import.meta.url))
const {build} = createRequire(resolve('pad/launch/package.json'))('esbuild')
let module = await readFile(resolve('pad/machine/gguf.mjs'),'utf8')
module = module.replace("import { createHash } from 'node:crypto'",`
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
const createHash = () => sha256.create()
function compare(a,b) {
  for (let i=0;i<Math.min(a.length,b.length);i++) if (a[i]!==b[i]) return a[i]-b[i]
  return a.length-b.length
}`).replace("'./client/gguf.js'", "'../../app/vendor/machine/gguf.js'")
  .replace('Buffer.compare(', 'compare(').replace("row[0].toString('hex')", "bytesToHex(row[0])")
if(/node:|Buffer\.|toString\('hex'\)/.test(module)) throw Error('Check machine counter compatibility')
await build({stdin:{contents:module, resolveDir:resolve('pad/launch'),loader:'js'},platform:'browser',bundle:true,
  format:'esm',minify:true,target:'es2022',outfile:resolve('app/vendor/tensor-counter.js'),
  banner:{js:'// Built by scripts/browser-counter.mjs with @noble/hashes (MIT, see hashes-LICENSE.txt).'}})
await copyFile(resolve('pad/launch/node_modules/@noble/hashes/LICENSE'),resolve('app/vendor/hashes-LICENSE.txt'))
