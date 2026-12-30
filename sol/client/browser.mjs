import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync,writeFileSync} from 'node:fs'
import {once} from 'node:events'
import {chromium} from 'file:///G:/Build/BJF%20DEV助手/node_modules/playwright-core/index.mjs'

const addr='http://127.0.0.1:41140'
const path=name=>new URL(name,import.meta.url)
const files=['index.mjs','order.mjs','memo.mjs','english.mjs','wasm.mjs','codec.mjs','hash.mjs','split.mjs',
  'worker.mjs','prover.wasm','noble/sha3.js','noble/utils.js']
const assets=new Map(files.map(name=>['/'+name,readFileSync(path(name))]))
const server=createServer((req,res)=>{
  const url=req.url,home=url==='/'||url==='/isolated'
  if(!home&&!assets.has(url)){res.writeHead(404);res.end();return}
  res.setHeader('Cache-Control','no-store')
  if(url!=='/'){
    res.setHeader('Cross-Origin-Opener-Policy','same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy','require-corp')
  }
  res.setHeader('Content-Type',home?'text/html':url.endsWith('.wasm')?'application/wasm':'text/javascript')
  res.end(home?'<!doctype html><meta charset="utf-8"><title>Selora</title>':assets.get(url))
})
async function sample(){
  const c=await import('/index.mjs')
  const samples=[],day=21000,asset=42,deadline=1900000000,unlockDay=21035
  const programId='0x'+'12'.repeat(32)
  for(let i=0;i<5;i++){
    const seed=await c.generateSeed(),leaves=[],events=[]
    for(const [id,amount,d] of [[1,100000000n,0],[asset,4294967297n,unlockDay]]){
      const {part,memo}=await c.prepareDeposit(seed,id,amount,!!d)
      const leaf=c.leaf(part,id,amount,d)
      events.push({type:1,tree:0,index:leaves.length,leaf,amount,memo,asset:id,unlockDay:d})
      leaves.push(leaf)
    }
    const [input,note]=await c.recover(seed,events)
    const order={assetIn:1,amountIn:70000000n,assetOut:asset,minOut:100000n,deadline,venue:1,pool:'0x'+'34'.repeat(32),relayFee:5000n}
    const times=[]
    let ticks=0
    const timer=setInterval(()=>ticks++,20)
    const t=performance.now()
    const x=await c.prove({seed,programId,feeBps:25,inputs:[input],leaves,order},
      s=>times.push([s,Math.round(performance.now()-t)]))
    clearInterval(timer)
    if(!await c.verify(x.proof,x.publicInputs))throw Error('VERIFY')
    const {begin,queries}=c.programSplit(x.proof,x.publicInputs)
    if(begin.length!==2||begin[0].length!==2825||begin[1].length!==3377||queries.length!==35||queries.some(q=>q.length!==3673))throw Error('SPLIT')
    const t2=performance.now()
    const y=await c.proveDay({seed,note,leaves,day,tier:4294967295n})
    const dayMs=Math.round(performance.now()-t2)
    if(!await c.verifyDay(y.proof,y.publicInputs))throw Error('DAY')
    samples.push({ms:times.at(-1)[1],ticks,times,bytes:(x.proof.length-2)/2,dayMs})
  }
  const median=k=>samples.map(s=>s[k]).sort((a,b)=>a-b)[2]
  return {agent:navigator.userAgent,isolated:crossOriginIsolated,samples,median:median('ms'),dayMedian:median('dayMs')}
}
server.listen(41140,'127.0.0.1')
await once(server,'listening')
let browser
try{
  if(process.argv.includes('--check')){
    for(const [name,data] of assets){
      const r=await fetch(addr+name)
      assert.deepEqual(Buffer.from(await r.arrayBuffer()),data)
    }
    assert(WebAssembly.validate(assets.get('/prover.wasm')))
    console.log('HTTP assets OK')
  }else{
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-component-update','--disable-sync']})
    const results=[]
    for(const isolated of [false,true]){
      const page=await browser.newPage()
      await page.goto(addr+(isolated?'/isolated':'/'))
      const r=await page.evaluate(sample)
      assert.equal(r.isolated,isolated)
      for(const s of r.samples){
        assert.deepEqual(s.times.map(t=>t[0]),['witness','prove','verify','done'])
        assert(s.ticks>1&&s.bytes<=115992)
      }
      results.push(r)
      await page.close()
    }
    console.log(results)
    writeFileSync(path('../circuit/browser.json'),JSON.stringify(results,null,2)+'\n')
  }
}finally{
  try{await browser?.close()}finally{server.close()}
}
