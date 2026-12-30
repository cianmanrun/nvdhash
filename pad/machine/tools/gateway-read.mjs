// 仅测试公开读路径。小响应的端到端速率包括 TTFB，不能当作链路带宽。
import { Agent, get } from 'node:https'
import { randomBytes } from 'node:crypto'
import { writeFileSync, existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const origin='https://ad9280fe239c32709cc851b1745642615d0265f9-41240.dstack-pha1-prod9.phala.network'
const machine='6TzxDQmTw4sMkNohRif2SZSpmxZocAw2vtVTiiaE7L8r'
const file=process.argv[2]
if (!file || existsSync(file)) throw Error('Specify an unused output path.')
const agent=new Agent({keepAlive:true,maxSockets:1})
const elapsed=t=>+(performance.now()-t).toFixed(2)
const at=new Date().toISOString(),samples=[]
function probe(path) {
  const t=performance.now(),nonce=randomBytes(32).toString('hex')
  return new Promise((resolve,reject)=>{
    const req=get(origin+path+(path==='/attestation'?'?nonce='+nonce:''),
      {agent,signal:AbortSignal.timeout(25000),headers:{'Accept-Encoding':'identity'}},res=>{
        const ttfbMs=elapsed(t),parts=[]
        res.on('error',reject)
        res.on('data',chunk=>parts.push(chunk))
        res.on('end',()=>{
          const totalMs=elapsed(t),body=Buffer.concat(parts)
          try {
            const obj=JSON.parse(body)
            if (res.statusCode!==200 || (path==='/health' ? !obj.ok : obj.machine!==machine) ||
                path==='/attestation' && obj.request_nonce!==nonce) throw Error('Unexpected gateway response.')
            const sample={path,reused:req.reusedSocket,ttfbMs,totalMs,bytes:body.length}
            if (obj.event_log) for (const {event,event_payload} of obj.event_log)
              if (['instance-id','os-image-hash'].includes(event)) sample[event]=event_payload
            resolve(sample)
          } catch(e) {reject(e)}
        })
      })
    req.on('error',reject)
  })
}
try {
  for(const path of [...Array(8).fill('/health'),'/status',...Array(5).fill('/attestation')]) {
    samples.push(await probe(path))
    await delay(350)
  }
  writeFileSync(file,JSON.stringify({origin,at,samples},null,2)+'\n',{flag:'wx'})
  console.table(samples)
} finally { agent.destroy() }
