import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

const html=`<script type="module">
import {generateSeed,prepareDeposit,recover,prove,OKB} from '/index.mjs'
import {leaf} from '/hash.mjs'
try{
 const samples=[]
 for(let i=0;i<5;i++){
 const seed=await generateSeed(),d=await prepareDeposit(seed,123456n)
 const state=await recover(seed,[{eventName:'Note',args:{tree:0,index:0,amount:d.value,leaf:leaf(d.partial,OKB,d.value),memo:d.memo}}])
 const stages=[],t=performance.now()
 let ticks=0
 const id=setInterval(()=>ticks++,20)
 const x=await prove({seed,chainId:196,pool:'0x'+'11'.repeat(20),feeBps:25,inputs:state.notes,leaves:state.trees[0],
   order:{tokenIn:OKB,amountIn:d.value,tokenOut:'0x'+'22'.repeat(20),minOut:1n,deadline:123n,triggerKind:0,triggerPrice:0n,executor:OKB,relayFee:10n}},
   s=>stages.push([s,Math.round(performance.now()-t)]))
 clearInterval(id)
 const proofBytes=(x.proof.length-2)/2
 samples.push({ticks,stages,ms:stages.at(-1)[1],bytes:proofBytes+328,calldata:1316+32*Math.ceil(proofBytes/32)})
 }
 const sorted=samples.map(s=>s.ms).sort((a,b)=>a-b)
 await fetch('/done',{method:'POST',body:JSON.stringify({agent:navigator.userAgent,workerThreads:1,samples,median:sorted[2],max:sorted[4]})})
}catch{await fetch('/failed')}
</script>`
const profile=mkdtempSync(resolve('.tmp','browser-'))
const result=Promise.withResolvers()
const server=createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('content-type','text/html');return res.end(html)}
  if(req.url==='/done'){
    let b=''
    req.on('data',x=>b+=x)
    req.on('end',()=>{res.end();result.resolve(JSON.parse(b))})
    return
  }
  if(req.url==='/failed')result.reject(Error('浏览器自测失败'))
  if(!/^\/(?:[a-z]+\.mjs|prover\.wasm|noble\/(?:utils|sha3)\.js)$/.test(req.url)){res.statusCode=404;return res.end()}
  res.setHeader('content-type',req.url.endsWith('.wasm')?'application/wasm':'text/javascript')
  res.end(readFileSync('client'+req.url))
})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--js-flags=--single-threaded --wasm-num-compilation-tasks=1','--disable-gpu','--no-first-run','--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--disable-crash-reporter','--disable-extensions','--no-default-browser-check','--renderer-process-limit=1','--num-raster-threads=1',
  '--user-data-dir='+profile,'--disk-cache-dir='+profile+'/cache','--remote-debugging-pipe',
  'http://127.0.0.1:'+server.address().port+'/'
],{env:{...process.env,TMP:profile,TEMP:profile,LOCALAPPDATA:profile,APPDATA:profile,USERPROFILE:profile},windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
chrome.on('error',result.reject)
chrome.on('exit',()=>result.reject(Error('浏览器提前退出')))
const timeout=setTimeout(()=>result.reject(Error('浏览器超时')),120000)
try{
  const r=await result.promise
  assert.equal(r.samples.length,5)
  for(const s of r.samples){
    assert(s.ticks>2&&s.bytes<=116320&&s.calldata<=117316)
    assert.deepEqual(s.stages.map(x=>x[0]),['witness','prove','verify','done'])
  }
  console.log(r)
  writeFileSync('浏览器.json',JSON.stringify(r,null,2)+'\n')
}finally{
  clearTimeout(timeout)
  server.close()
  if(chrome.exitCode===null&&chrome.stdio[3]?.writable)chrome.stdio[3].write(JSON.stringify({id:1,method:'Browser.close'})+'\0')
  setTimeout(()=>{if(chrome.exitCode===null&&chrome.pid)chrome.kill()},3000).unref()
}
