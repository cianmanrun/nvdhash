import { readFile, mkdir, writeFile } from 'node:fs/promises'

// 只同步浏览器运行时依赖与许可证，避免把测试入口一同发布。
const source = new URL('../../sol/client/', import.meta.url), target = new URL('./client/', import.meta.url)
const files = ['index.mjs', 'hash.mjs', 'memo.mjs', 'codec.mjs', 'order.mjs', 'split.mjs', 'worker.mjs', 'wasm.mjs',
  'prover.wasm', 'english.mjs', 'wordlist.LICENSE', 'noble/sha3.js', 'noble/utils.js', 'noble/LICENSE']
const data = await Promise.all(files.map(file => readFile(new URL(file, source))))
if (!WebAssembly.validate(data[files.indexOf('prover.wasm')])) throw Error('WASM')
await mkdir(new URL('noble/', target), { recursive: true })
for (const [i, file] of files.entries()) {
  const url = new URL(file, target)
  await writeFile(url, data[i])
  if (!(await readFile(url)).equals(data[i])) throw Error('COPY')
}
const client = await import(new URL('index.mjs', target))
for (const name of ['generateSeed', 'keys', 'merkle', 'prepareDeposit', 'recover', 'orderBytes', 'externalHash', 'prove',
  'verify', 'split', 'meter', 'proveDay', 'verifyDay']) if (typeof client[name] !== 'function') throw Error(name)
console.log('OK', files.length)
