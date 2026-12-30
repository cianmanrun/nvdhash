import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import {createHash} from 'node:crypto'

export const dir = path.dirname(fileURLToPath(import.meta.url))
process.chdir(dir)
const tools = path.resolve('../../../历史项目/Padoshi/.tools')
const rust = tools+'/platform-tools/rust/bin', llvm = tools+'/platform-tools/llvm/bin'
const target = 'sbpfv3-solana-solana'
const home = dir+'/cargo-home', tmp = dir+'/tmp'
const env = {...process.env,CARGO_HOME:home,CARGO_TARGET_DIR:dir+'/target',TEMP:tmp,TMP:tmp,
  CARGO_BUILD_JOBS:2,RAYON_NUM_THREADS:2,RUST_TEST_THREADS:1,RUST_LOG:'off'}
fs.mkdirSync(tmp,{recursive:true})
for(const base of [path.resolve('../../试验/Solana验证明/cargo-home'),tools+'/cargo-home']){
  for(const folder of ['cache','index']){
    const src=base+'/registry/'+folder
    if(!fs.existsSync(src))continue
    for(const f of fs.readdirSync(src,{recursive:true,withFileTypes:true})){
      if(!f.isFile())continue
      const p=path.join(f.parentPath,f.name), dest=path.join(home,path.relative(base,p))
      if(fs.existsSync(dest))continue
      fs.mkdirSync(path.dirname(dest),{recursive:true})
      fs.copyFileSync(p,dest)
    }
  }
}
export function build(cwd,features=[],release=false,fail=false){
  const native=cwd==='vm'
  const e=native?env:{...env,PATH:rust+';'+llvm+';'+env.PATH,RUSTC:rust+'/rustc.exe'}
  const args=['build','--offline',...(native?[]:['--target',target]),...(release?['--release']:[]),...features]
  const p=spawnSync(native?'cargo':rust+'/cargo.exe',args,{cwd,env:e,windowsHide:true,encoding:'utf8'})
  if(p.error)throw p.error
  if(fail){
    if(!p.status||!p.stderr.includes("mock-check and test-pool cannot"))throw Error('release guard: '+p.stderr)
    return
  }
  if(p.status||p.stderr.includes('Stack offset'))throw Error(p.stderr)
  if(p.stderr.includes('warning:'))console.error(p.stderr)
  return native?'target/debug/pool-vm.exe':'target/'+target+'/'+(release?'release':'debug')
}
export async function compile(){
  const name='mollusk-svm-programs-token-0.15.1',archive=tmp+'/spl.tar.gz'
  if(!fs.existsSync(archive)){
    const r=await fetch('https://static.crates.io/crates/mollusk-svm-programs-token/'+name+'.crate')
    if(!r.ok)throw Error('SPL '+r.status)
    fs.writeFileSync(archive,Buffer.from(await r.arrayBuffer()))
  }
  const sum=createHash('sha256').update(fs.readFileSync(archive)).digest('hex')
  if(sum!=='a71fd6d8b0e97f080cc89a6267fcfe317fa45d6e26fe4cbd229ddf488e1281d6')throw Error('SPL checksum')
  const tar=spawnSync(path.join(process.env.SystemRoot,'System32','tar.exe'),
    ['-xf',archive,'-C',tmp,name+'/src/elf/token.so',name+'/src/elf/associated_token.so'],{env,windowsHide:true})
  if(tar.status!==0)throw Error(tar.stderr)
  build('vm')
  build('fixtures')
  const from=build('.', ['--no-default-features','--features','test-pool,mock-check'])
  fs.copyFileSync(from+'/selora.so','target/local.so')
  build('.',['--features','mock-check'],true,true)
  const elf=fs.readFileSync(build('.',[],true)+'/selora.so')
  if(elf.readUInt32LE(48)!==3)throw Error('SBPF version')
  return {sbpf:3,releaseRejectsMock:true,bytes:elf.length,deployEstimate:elf.length*2575,
    sha256:createHash('sha256').update(elf).digest('hex')}
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(await compile())
