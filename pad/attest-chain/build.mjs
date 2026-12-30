import {spawnSync} from 'node:child_process'
import {mkdirSync,existsSync,cpSync,copyFileSync,readFileSync,writeFileSync,globSync} from 'node:fs'
import {resolve} from 'node:path'

process.chdir(import.meta.dirname)
const tmp=resolve('.cache'), home=resolve('.cargo-home'), tools=resolve('../../../历史项目/Padoshi/.tools')
mkdirSync(tmp,{recursive:true})
const env={...process.env,TEMP:tmp,TMP:tmp,CARGO_BUILD_JOBS:'2',RAYON_NUM_THREADS:'2',
  CARGO_HOME:home,CARGO_TARGET_DIR:resolve('target'),CARGO_NET_RETRY:'2'}
for(const dir of ['cache','index']){
  const dest=home+'/registry/'+dir
  const src='../launch/.cargo-home/registry/'+dir
  if(!existsSync(dest) && existsSync(src)) cpSync(src,dest,{recursive:true})
}
function run(bin,args,extra={}){
  const r=spawnSync(bin,args,{env:{...env,...extra},windowsHide:true,encoding:'utf8',maxBuffer:4e6})
  if(r.error) throw r.error
  if(r.status || r.stderr.includes('Stack offset')) throw Error(r.stderr.slice(-5000)||r.stdout)
  if(r.stderr.includes('warning:')) console.error(r.stderr.slice(-1600))
  return r.stdout
}
const args=dir=>['build','--locked','--manifest-path',dir+'/Cargo.toml',
  ...(process.argv.includes('--fetch')?[]:['--offline'])]
export const openssl='C:/Program Files/Git/mingw64/bin'
export function native(){
  // Git for Windows 和本机 Node 头文件都是 OpenSSL 3.5.4，MSVC 只需生成导入库。
  const include=resolve(process.env.LOCALAPPDATA,'node-gyp/Cache/24.13.0/include/node')
  const dll=openssl+'/libcrypto-3-x64.dll'
  if(existsSync(include+'/openssl/opensslv.h') && existsSync(dll)){
    if(!run(openssl+'/openssl.exe',['version']).startsWith('OpenSSL 3.5.4 ')) throw Error('OpenSSL header version mismatch')
    const [db]=globSync('C:/Program Files/Microsoft Visual Studio/*/*/VC/Tools/MSVC/*/bin/Hostx64/x64/dumpbin.exe')
    for(const lib of ['libcrypto','libssl']){
      const out=tmp+'/'+lib
      if(existsSync(out+'.lib')) continue
      const name=lib+'-3-x64.dll', lines=run(db,['/nologo','/exports',openssl+'/'+name])
      const symbols=[...lines.matchAll(/^\s*\d+\s+[\dA-F]+\s+[\dA-F]+\s+(\w+)/gm)].map(m=>m[1])
      if(!symbols.length) throw Error('Missing DLL exports')
      writeFileSync(out+'.def','LIBRARY '+name+'\nEXPORTS\n'+symbols.join('\n')+'\n')
      run(resolve(db,'../lib.exe'),['/nologo','/machine:x64','/def:'+out+'.def','/out:'+out+'.lib'])
    }
    run('cargo',args('vm'),{OPENSSL_NO_VENDOR:'1',OPENSSL_STATIC:'0',OPENSSL_LIB_DIR:tmp,OPENSSL_INCLUDE_DIR:include})
  } else run('cargo',args('vm'))
}
export function program(){
  const rust=tools+'/platform-tools/rust/bin',llvm=tools+'/platform-tools/llvm/bin',target='sbpfv3-solana-solana'
  run(rust+'/cargo.exe',[...args('program'),'--release','--target',target],
    {PATH:rust+';'+llvm+';'+env.PATH,RUSTC:rust+'/rustc.exe'})
  copyFileSync('target/'+target+'/release/registry.so','target/registry.so')
  return readFileSync('target/registry.so')
}
if(process.argv.includes('--vm')) native()
if(process.argv.includes('--program')) console.log(program().length)
