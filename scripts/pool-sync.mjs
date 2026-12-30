import { cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = new URL('../', import.meta.url)
const src = new URL('pool/client/', root), dest = new URL('app/pool/', root)
if (process.argv.includes('--snapshot')) {
  const dir = new URL('server/.pool-test/', root)
  mkdirSync(dir, { recursive: true })
  cpSync(src, new URL('client/', dir), { recursive: true })
  cpSync(new URL('pool/.tmp/build.json', root), new URL('build.json', dir))
  for (const file of ['Tree.sol', 'Vect.sol', 'Verify.sol', 'SeloraPool.sol', 'Probe.sol', 'test/Local.sol', 'test/build.mjs', 'test/common.mjs'])
    cpSync(new URL('pool/' + file, root), new URL(file, dir))
}
cpSync(src, dest, { recursive: true })
// 保留原入口，另生成可续扫的恢复函数，避免每次都解密全部历史。
const code = readFileSync(new URL('index.mjs', dest), 'utf8')
const part = 'spent=new Set(),trees={},notes=[],balances={}'
if (!code.includes(part) || !code.includes('recover(seed,events)')) throw Error('RECOVER_API')
writeFileSync(new URL('incremental.mjs', dest), code.replace('recover(seed,events)', 'recover(seed,events,previous={})')
  .replace(part, 'spent=new Set(),trees=previous.trees??{},notes=previous.notes??[],balances={}'))
await build({ stdin: { contents: "export {encodeFunctionData,decodeFunctionResult,formatUnits,parseUnits,isAddress} from 'viem'",
    resolveDir: fileURLToPath(root) }, bundle: true, minify: true, format: 'esm', platform: 'browser',
  outfile: fileURLToPath(new URL('evm.mjs', dest)) })
