import {closeSync,mkdirSync,mkdtempDisposableSync,openSync,readFileSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const dir=fileURLToPath(new URL('.',import.meta.url))
const local=x=>join(dir,x)
const tmp=local('.tmp')
const env={...process.env,TMP:tmp,TEMP:tmp,CARGO_HOME:local('.cargo-home'),CARGO_TARGET_DIR:local('target'),
  CARGO_BUILD_JOBS:'2',RAYON_NUM_THREADS:'2',RUSTUP_NO_UPDATE_CHECK:'1',
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:'--sysroot='+local('wasm-env/sysroot')+' -Ccodegen-units=1 -Clink-arg=--threads=1 -Ctarget-feature=+simd128'}

function cargo(task,...args){
  mkdirSync(tmp,{recursive:true})
  const r=spawnSync('cargo',[task,'--release','--offline','--locked',...args],{cwd:dir,env,windowsHide:true,stdio:'inherit'})
  if(r.error||r.status)throw r.error??Error('CARGO')
}
// 受限 Windows 会话不能创建子进程管道。只传公开证明，无种子或见证。
export function withProof(cmd,args,data){
  using io=mkdtempDisposableSync(join(tmp,'io-'))
  const input=join(io.path,'input'),output=join(io.path,'output')
  writeFileSync(input,data)
  const fin=openSync(input,'r'),fout=openSync(output,'w')
  try{
    const r=spawnSync(cmd,args,{cwd:dir,env,windowsHide:true,stdio:[fin,fout,'inherit'],timeout:15000})
    if(r.error||r.status)throw r.error??Error('PROOF_TEST')
  }finally{closeSync(fin);closeSync(fout)}
  return readFileSync(output,'utf8')
}
export function check(){
  cargo('test','--lib','--','--test-threads=1')
  cargo('build','--bin','prove','--bin','interop')
  const bin=name=>local('target/release/'+name+(process.platform==='win32'?'.exe':''))
  const r=spawnSync(bin('prove'),[],{cwd:dir,env,windowsHide:true,stdio:'inherit'})
  if(r.error||r.status)throw r.error??Error('PARAMS')
  return data=>withProof(bin('interop'),[],data)
}
if(import.meta.main){
  cargo('build','--lib','--target','wasm32-unknown-unknown')
  const b=readFileSync(local('target/wasm32-unknown-unknown/release/selora_lab.wasm'))
  if(!WebAssembly.validate(b))throw Error('WASM')
  writeFileSync(local('../client/prover.wasm'),b)
  console.log('prover.wasm',b.length)
}
