// A loopback-only launcher for an approved CVM before it appears on the public site.
// Only the selected machine origin is relayed. Intel collateral is fetched by the browser.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { unbase58 } from '../client/wire.js'

const host='127.0.0.1:41249', local='http://'+host
const launch = String.raw`
const run = document.querySelector('button')
const report = document.querySelector('pre')
run.onclick=async()=>{
  run.disabled=true
  const original=window.fetch.bind(window)
  const {items:[pin]}=await (await original('/api/machines')).json()
  window.fetch=(input,opts)=>{
    const url=new URL(input,location.origin)
    return original(url.origin===pin.address?'/relay'+url.pathname+url.search:input,opts)
  }
  const log=console.log,error=console.error
  console.log=(...args)=>{log(...args);report.textContent+=args.join(' ')+'\n'}
  console.error=(...args)=>{error(...args);report.textContent+='STOP. Review the browser console.\n'}
  await import('/first-model.mjs')
}
`
const page='<!doctype html><meta charset="utf-8"><title>Selora CPU</title>'+
  '<button>Verify hardware attestation</button><pre></pre><script type="module" src="/launch.js"></script>'
const files={'/wallet.mjs':'rehearsal-wallet.mjs','/first-model.mjs':'first-model.mjs'}
const get=/^\/(?:status|attestation\?nonce=[0-9a-f]{64}|card\/[0-9a-f]{64})$/
const post=/^\/(?:upload\/(?:start|[0-9a-f]{64}\/(?:finish|cancel|resume|[0-9]{1,4}(?:\?window=2)?))|v1\/chat\/completions)$/
export function launcher(pins,send=fetch) {
  const [pin]=pins
  if (!Array.isArray(pins) || pins.length!==1 || !pin || pin.mint!==null || 'gpu' in pin ||
      'simulator' in pin || 'simulatorRoot' in pin || !unbase58(pin.publicKey) ||
      !/^[0-9a-f]{40}$/.test(pin.appId) || ![pin.bootHash,pin.composeHash].every(x=>/^[0-9a-f]{64}$/.test(x)) ||
      !/^https:\/\/[a-f0-9]{40}-41240\.dstack-[a-z0-9-]+\.phala\.network$/.test(pin.address))
    throw Error('Expected one approved CPU policy.')
  return createServer(async (req,res)=>{
    try {
      const path=req.url, method=req.method
      const reject=()=>res.writeHead(403).end()
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; connect-src 'self' https://pccs.phala.network")
      if (req.headers.host!==host || (req.headers.origin && req.headers.origin!==local)) return reject()
      if (path==='/cpu' && method==='GET') return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page)
      if (req.headers['sec-fetch-site']!=='same-origin') return reject()
      if (path.startsWith('/relay/')) {
        const route=path.slice(6)
        if (method==='GET' ? !get.test(route) : method!=='POST' || !post.test(route)) return reject()
        const headers={}, opts={method,headers,redirect:'error',signal:AbortSignal.timeout(340000)}
        if (method==='POST') {
          const size=Number(req.headers['content-length']),type=req.headers['content-type']
          if (req.headers.origin!==local || !Number.isSafeInteger(size) || size<1 || size>4194332 ||
              !['application/json','application/octet-stream'].includes(type)) return reject()
          headers['Content-Type']=type
          headers['Content-Length']=String(size)
          opts.body=req
          opts.duplex='half'
        }
        const r=await send(pin.address+route,opts)
        const type=r.headers.get('content-type')?.split(';')[0]
        if (!['application/json','text/event-stream'].includes(type)) throw Error()
        res.statusCode=r.status
        res.setHeader('Content-Type',type+'; charset=utf-8')
        const receipt=r.headers.get('x-selora-receipt')
        if (receipt) res.setHeader('X-Selora-Receipt',receipt)
        return await pipeline(r.body,res)
      }
      if(method!=='GET') return reject()
      if (path==='/api/machines') return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({items:pins}))
      const module=path.match(/^\/vendor\/machine\/([a-z]+\.js)$/)
      const file=module?'../client/'+module[1]:files[path]
      if (path!=='/launch.js' && !file) return reject()
      const js=path==='/launch.js'?launch:await readFile(new URL(file,import.meta.url))
      res.writeHead(200,{'Content-Type':'text/javascript'}).end(js)
    } catch {
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end()
    }
  })
}
if (import.meta.main) {
  if (process.argv.length!==4 || process.argv[2]!=='--live') throw Error('Usage: node tools/browser-cpu.mjs --live machines.json')
  const pins=JSON.parse(await readFile(process.argv[3],'utf8'))
  launcher(pins).listen(41249,'127.0.0.1',()=>console.log(local+'/cpu',pins[0].address))
}
