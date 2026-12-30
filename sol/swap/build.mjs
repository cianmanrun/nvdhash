import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, existsSync, readdirSync, copyFileSync } from 'node:fs'
import { dirname, resolve, relative, join } from 'node:path'

const dir = import.meta.dirname
process.chdir(dir)
const tools = resolve('../../../历史项目/Padoshi/.tools')
const rust = tools + '/platform-tools/rust/bin', llvm = tools + '/platform-tools/llvm/bin'
const home = dir + '/.cargo-home', tmp = dir + '/.tmp', target = 'sbpfv3-solana-solana'
mkdirSync(tmp, { recursive: true })
export const env = { ...process.env, CARGO_BUILD_JOBS: '2', RAYON_NUM_THREADS: '2', RUST_TEST_THREADS: '1',
  CARGO_HOME: home, CARGO_TARGET_DIR: dir + '/target', TEMP: tmp, TMP: tmp, npm_config_cache: dir + '/.npm' }
function run(cmd, args, extra = {}) {
  const r = spawnSync(cmd, args, { env: { ...env, ...extra }, windowsHide: true, encoding: 'utf8' })
  if (r.error) throw r.error
  if (r.status || r.stderr.includes('Stack offset')) throw Error(r.stderr || r.stdout)
  if (r.stderr.includes('warning:')) console.error(r.stderr)
}

export function build() {
  // 只复制公共 crates 缓存。两个工具链在本目录共用锁定依赖。
  const base = tools + '/cargo-home'
  for (const folder of ['cache', 'index']) {
    for (const f of readdirSync(base + '/registry/' + folder, { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue
      const src = join(f.parentPath, f.name), out = join(home, relative(base, src))
      if (!existsSync(out)) { mkdirSync(dirname(out), { recursive: true }); copyFileSync(src, out) }
    }
  }
  const args = name => ['build', '--manifest-path', name + '/Cargo.toml',
    ...(existsSync(name + '/Cargo.lock') ? ['--locked'] : []), ...(process.argv.includes('--fetch') ? [] : ['--offline'])]
  run(rust + '/cargo.exe', [...args('harness'), '--release', '--target', target],
    { PATH: rust + ';' + llvm + ';' + env.PATH, RUSTC: rust + '/rustc.exe' })
  const probe = readFileSync('target/' + target + '/release/swap_probe.so')
  if (probe.readUInt32LE(48) !== 3) throw Error('SBPF v3 required')
  run('cargo', args('vm'))
  return probe.length
}
