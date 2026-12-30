import { spawnSync } from 'node:child_process'
import { existsSync, cpSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

process.chdir(resolve(import.meta.dirname, '..'))
const tmp = resolve('.cache'), home = resolve('.cargo-home')
mkdirSync(tmp, {recursive:true})
const env = {...process.env, CARGO_BUILD_JOBS:'2', RAYON_NUM_THREADS:'2', CARGO_HOME:home,
  CARGO_TARGET_DIR:resolve('target'), TEMP:tmp, TMP:tmp, GOMAXPROCS:'2', npm_config_cache:tmp}
function run(bin, args) {
  const r = spawnSync(bin,args,{env, windowsHide:true, stdio:'inherit'})
  if (r.error) throw r.error
  if (r.status!==0) process.exit(r.status??1)
}
if (!existsSync('node_modules/@meteora-ag') || !existsSync('node_modules/esbuild')) {
  const cli=resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')
  const args=['install','--ignore-scripts','--no-audit','--no-fund']
  if(existsSync(cli)) run(process.execPath,[cli,...args])
  else run('npm',args)
}
const cache='../../sol/swap/.cargo-home/registry'
if (!existsSync(home) && existsSync(cache)) {
  for (const dir of ['cache','index']) cpSync(cache+'/'+dir,home+'/registry/'+dir,{recursive:true})
}
run('cargo',['build','--locked','--manifest-path','vm/Cargo.toml'])
if (!existsSync('fixtures/programs.json') || !existsSync('fixtures/state.json')) run(process.execPath,['test/snapshot.mjs'])
if (!process.argv.includes('--build')) {
  for (const test of ['config','trade','fees','keeper','priority','browser','run']) run(process.execPath,['test/'+test+'.mjs'])
}
