import {build} from 'esbuild'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {details,settings,machines,certify,size} from './util.mjs'
import defaults from '../../config.json' with {type:'json'}

mkdirSync('.cache',{recursive:true})
for (const [name,modules] of [['trade',['trade']],['launch',['config','launch','trade','fees','events','index']]]) {
  const contents=modules.map(n=>"export * from './"+n+".mjs'").join('\n')
  const {outputFiles}=await build({stdin:{contents,resolveDir:process.cwd(),loader:'js'},bundle:true,
    platform:'browser',target:'es2022',format:'iife',globalName:'Selora',minify:true,write:false})
  const {text,contents:bytes}=outputFiles[0]
  const context={TextEncoder,TextDecoder,crypto,isSecureContext:true,Uint8Array,ArrayBuffer,DataView,AbortController,AbortSignal,URL,URLSearchParams,atob,btoa,fetch,
    Request,Response,Headers,setTimeout,clearTimeout,structuredClone}
  const api=runInNewContext(text+';Selora',context,{timeout:5000})
  assert.equal(typeof api.buy,'function')
  if(name==='launch') {
    const est=await api.estimate('750000000',{fileBytes:1000000000})
    const {days,lamportsPerGbDay}=defaults.fee.prepay
    const prepay=days*lamportsPerGbDay
    assert.equal(est.prepayLamports,prepay)
    assert.equal(est.totalLamports,18419525+prepay)
    assert.equal((await api.estimate('750000000',{settings})).totalLamports,18419525)
    const rpc=async name=>({value:name==='getLatestBlockhash'?{blockhash:details.creator,lastValidBlockHeight:150n}:null})
    const client=api.createLaunch({rpc,settings,machines})
    const {signature,...card}=await certify('750000000','browser')
    if(existsSync('../machine/client/wire.js')) {
      const {verifyCard}=await import('../../machine/client/wire.js')
      assert.equal((await verifyCard({card,signature},card.machine)).commitment,card.commitment)
    }
    const prepared=await client.prepare({...details,card:{card,signature,accepted:true},initialBuySol:1})
    assert.ok(prepared.transactions.every(tx=>size(tx)<=1232))
    assert.equal(prepared.initialQuote.amountIn,1000000000n)
    writeFileSync('.cache/browser.html','<!doctype html><meta charset=utf-8><title>Selora</title><body><script src="./launch.js"></script>'+
      '<script>Selora.estimate("750000000",{fileBytes:1000000000}).then(x=>document.body.textContent=JSON.stringify(x))</script>')
  }
  writeFileSync('.cache/'+name+'.js',bytes)
  console.log(name,'browser bytes',bytes.length,'gzip',gzipSync(bytes).length)
}
