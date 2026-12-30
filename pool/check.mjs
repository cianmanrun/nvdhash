import {spawn} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const rpc=process.argv.includes('--rpc'),start=Date.now(),tmp=resolve('.tmp')
mkdirSync(tmp,{recursive:true})
Object.assign(process.env,{TEMP:tmp,TMP:tmp,CARGO_HOME:resolve('.cargo-home'),CARGO_BUILD_JOBS:'3',
  RAYON_NUM_THREADS:'3',RUSTUP_NO_UPDATE_CHECK:'1',UV_THREADPOOL_SIZE:'1',
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:'--sysroot='+resolve('wasm-env/sysroot')+' -Ccodegen-units=1 -Clink-arg=--threads=1'})
const times={}
async function run(cmd,...args){
  const t=Date.now()
  await new Promise((ok,no)=>{
    const h=spawn(cmd,args,{stdio:'inherit',windowsHide:true})
    h.once('error',no)
    h.once('exit',code=>code===0?ok():no(Error(args.join(' ')+' 退出码 '+code)))
  })
  times[cmd===process.execPath?args.at(-1):args.slice(0,2).join(' ')]=(Date.now()-t)/1000
}
const cargo=(action,...args)=>run('cargo',action,'--release','--locked','--offline',...args)
const node=f=>run(process.execPath,'--v8-pool-size=1','--wasm-num-compilation-tasks=1',f)
await cargo('test','--lib','--','--test-threads=1')
await cargo('run','--bin','prove')
await cargo('build','--lib','--target','wasm32-unknown-unknown')
await node('test/build.mjs')
await node(rpc?'test/online.mjs':'test/offline.mjs')
const seconds=(Date.now()-start)/1000
const path=rpc?'主网.json':'离线.json'
const report=JSON.parse(readFileSync(path))
report.run={rpc,seconds,times,node:process.version}
writeFileSync(path,JSON.stringify(report,null,2)+'\n')
console.log('验收通过',seconds,'秒',path)
