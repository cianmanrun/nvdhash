import { createPrivateKey, createPublicKey, sign, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

const model='Qwen2.5-0.5B-Instruct'
const endpoint='http://127.0.0.1:44002'
const send=(res,status,data)=>{
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'})
  res.end(JSON.stringify(data))
}
// This is an availability check. The browser still verifies fresh TDX evidence before upload.
export function launchCheck(env,api,request=fetch) {
  let expires=0, value
  return function check(){
    if(value && Date.now()<expires) return value
    expires=Date.now()+10000
    value=(async()=>{
      const info=api.info()
      const configured=Boolean(info.platformConfigured && env.RPC_URL && /^https:\/\//.test(env.PUBLIC_ORIGIN||''))
      const pins=info.machinesLive ? api.pins.filter(p=>!p.mint && !p.simulator && p.address.startsWith('https://') &&
        (p.platform==='tdx-vm'||(p.appId && p.bootHash && p.composeHash))) : []
      const rpc=async method=>{
        if(!configured) return null
        const r=await request(env.RPC_URL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
          headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',method,id:1,
          params:method==='getSlot'?[{commitment:'finalized'}]:[]})})
        return r.ok?(await r.json()).result:null
      }
      const [chain,slot,...nodes]=await Promise.allSettled([rpc('getGenesisHash'),rpc('getSlot'),...pins.map(async p=>{
        const r=await request(p.address+'/status',{signal:AbortSignal.timeout(4000),redirect:'error'})
        const state=r.ok&&await r.json()
        return state.machine===p.publicKey && Number.isSafeInteger(state.maxBytes) && state.maxBytes>0 ? p : null
      })])
      const mainnet=chain.value==='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' && Number.isSafeInteger(slot.value) && slot.value>0
      const available=nodes.map(n=>n.value).filter(Boolean)
      const migration=env.MIGRATION_PAYER_FILE?'sponsored':(env.MIGRATION_MODE==='wallet' && !env.MIGRATION_PAYER_FILE?'wallet':null)
      const ready=!!(mainnet && available.length && configured && migration)
      return {ready,mainnet,configured,migration,nodes:available.length,items:ready?available:[],checked:new Date().toISOString()}
    })()
    return value
  }
}
export function lab(env, {request=fetch,api,check}={}) {
  const origin=env.PAGES_ORIGIN || 'https://cianmanrun.github.io'
  const key=env.LAB_KEY_FILE && createPrivateKey(readFileSync(env.LAB_KEY_FILE))
  if(key && key.asymmetricKeyType!=='ed25519') throw Error('Invalid answer signing key')
  const publicKey=key && createPublicKey(key).export({format:'der',type:'spki'}).toString('base64')
  let digest, active=0, status, expiry=0, checking
  if (key && env.LAB_MODEL_FILE) {
    const hash=createHash('sha256')
    createReadStream(env.LAB_MODEL_FILE).on('data',chunk=>hash.update(chunk)).on('end',()=>{
      const got=hash.digest('hex')
      if(got===env.LAB_SHA256) digest=got
      else console.error('Lab model hash mismatch')
    }).on('error',()=>console.error('Lab model unavailable'))
  }
  async function health() {
    if (expiry>Date.now()) return status
    if (checking) return checking
    checking=(async()=>{
      const settled=await Promise.allSettled([
        digest && request(endpoint+'/v1/models',{signal:AbortSignal.timeout(3000)}).then(r=>r.ok && r.json()),
        env.READ_RPC && request(env.READ_RPC,{method:'POST',signal:AbortSignal.timeout(4000),headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',method:'getSlot',params:[{commitment:'finalized'}],id:1})}).then(r=>r.ok&&r.json())
      ])
      const slot=settled[1].value?.result
      expiry=Date.now()+12000
      return status={model,publicKey,sha256:digest,mode:'hosted',ready:!!digest && !!settled[0].value?.data?.some(m=>m.id===model),
        slot:Number.isSafeInteger(slot)&&slot>0?slot:null,checked:new Date().toISOString()}
    })().finally(()=>{checking=null})
    return checking
  }
  return async (req,res,url)=>{
    if(!url.pathname.startsWith('/lab-api/')) return false
    const from=req.headers.origin
    res.setHeader('Vary','Origin')
    if(from===origin){
      res.setHeader('Access-Control-Allow-Origin',origin)
      res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers','Content-Type')
      res.setHeader('Access-Control-Max-Age','600')
    } else if(from && from!==env.PUBLIC_ORIGIN && !/^http:\/\/127\.0\.0\.1:\d+$/.test(from)) {
      send(res,403,{error:'Origin refused'}); return true
    }
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return true}
    if(req.method==='GET' && check && url.pathname==='/lab-api/readiness'){
      const {items,...state}=await check()
      send(res,200,state);return true
    }
    if(req.method==='GET' && api && ['/lab-api/official','/lab-api/official/live'].includes(url.pathname)){
      return api.route(req,res,new URL('/api'+url.pathname.slice(8),'http://localhost'))
    }
    if(req.method==='GET' && api && url.pathname==='/lab-api/catalog'){
      return api.route(req,res,new URL('/api/models','http://localhost'))
    }
    if(url.pathname==='/lab-api/status' && req.method==='GET'){send(res,200,await health());return true}
    if(url.pathname!=='/lab-api/ask'||req.method!=='POST'){send(res,404,{});return true}
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')){send(res,415,{});return true}
    if(+req.headers['content-length']>6144){send(res,413,{});return true}
    let body
    try {
      let size=0
      const chunks=[]
      for await(const chunk of req){size+=chunk.length;if(size>6144){send(res,413,{});return true}chunks.push(chunk)}
      body=JSON.parse(Buffer.concat(chunks))
    } catch {send(res,400,{});return true}
    const prompt=body?.prompt
    if(typeof prompt!=='string'||!prompt.trim()||Buffer.byteLength(prompt)>1200||!/^[0-9a-f-]{36}$/.test(body?.nonce||'')){send(res,400,{});return true}
    if(!(await health()).ready){send(res,503,{});return true}
    if(active>=2){send(res,429,{});return true}
    active++
    const ac=new AbortController()
    res.on('close',()=>ac.abort())
    try {
      const r=await request(endpoint+'/v1/chat/completions',{method:'POST',signal:AbortSignal.any([ac.signal,AbortSignal.timeout(75000)]),
        headers:{'content-type':'application/json'},body:JSON.stringify({model,stream:false,max_tokens:128,temperature:0.25,
          messages:[{role:'system',content:'Give a direct, concise answer in at most 70 words.'},{role:'user',content:prompt}]})})
      if(!r.ok) throw Error()
      const answer=(await r.json()).choices[0].message.content
      if(typeof answer!=='string'||!answer.trim()) throw Error()
      const payload=JSON.stringify({schema:'paramis.hosted-reply.v1',id:randomUUID(),nonce:body.nonce,model,sha256:digest,prompt,answer,created:new Date().toISOString()})
      send(res,200,{payload,signature:sign(null,Buffer.from(payload),key).toString('base64')})
    }catch {if(!res.destroyed)send(res,502,{})} finally {active--}
    return true
  }
}
