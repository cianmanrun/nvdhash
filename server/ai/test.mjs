import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

async function run(name, ...args) {
  const path = fileURLToPath(new URL('./' + name + '.mjs', import.meta.url))
  const child = spawn(process.execPath, [path, ...args], { windowsHide: true, stdio: 'inherit' })
  const [code] = await once(child, 'exit')
  if (code !== 0) throw Error(name + ' failed.')
}
const start = performance.now()
const offline = process.argv.includes('--offline')
await run('seal-test')
await run('gateway-test')
await run('policy-test')
await run('solana-test')
await run('crash-test')
await run('gpu-test', ...(offline ? [] : ['--online']))
if (!offline) await run('attest-test')
if (process.argv.includes('--browser')) {
  await run('browser')
  if (!offline) await run('attest-test', '--browser')
}
console.log('AI tests passed in ' + ((performance.now() - start) / 1000).toFixed(1) + ' s')
