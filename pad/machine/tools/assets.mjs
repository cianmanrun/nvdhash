import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const model = resolve('.cache/smol.gguf')
export const qwen = resolve('.cache/qwen.gguf')
export const capacityModel = () => asset(qwen,
  'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e')
const win = process.platform === 'win32', release = 'b13805'
export const binary = win ? resolve('.cache/llama/llama-server.exe') : resolve('.cache/linux/llama-server')
const archive = 'llama-' + release + '-bin-' + (win ? 'win-cpu-x64.zip' : 'ubuntu-x64.tar.gz')

export async function asset(file, url, expected) {
  const source = existsSync(file) ? file : file + '.' + process.pid + '.part'
  if (source !== file) {
    const r = await fetch(url)
    if (!r.ok) throw Error('Download failed (' + r.status + '): ' + file)
    await pipeline(r.body, createWriteStream(source, {flags:'wx'}))
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(source)) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw Error('The artifact digest is incorrect: ' + file)
  if (source !== file) await rename(source,file)
}
export async function assets() {
  await mkdir(win ? '.cache/llama' : '.cache/linux', {recursive:true})
  await Promise.all([
    asset(model, 'https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/09816acd5d99df7be770d85ea30822623dab342c/SmolLM2-135M-Instruct-Q4_K_M.gguf',
      '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d'),
    asset('.cache/' + archive, 'https://github.com/ggml-org/llama.cpp/releases/download/' + release + '/' + archive, win ?
      'af28a189f4e95251f042aae6cca8a7574164f8bab1f3884db5403ef808d5a1fd' :
      '6c2631f792b1e86b9da1f8b9863b8013029a0a435f6091ce5f2c0c598261fad4')
  ])
  if (!existsSync(binary)) {
    if (win) execFileSync(resolve(process.env.SystemRoot,'System32/tar.exe'), ['-xf', '.cache/' + archive, '-C', '.cache/llama'], {windowsHide:true})
    else execFileSync('tar', ['-xzf', '.cache/' + archive, '--strip-components=1', '-C', '.cache/linux'])
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await assets()
