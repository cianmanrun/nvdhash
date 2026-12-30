import assert from 'node:assert/strict'
import { fork, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, openAsBlob } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { assets, binary, model, qwen, capacityModel } from './assets.mjs'
import { simulator } from './simulator.mjs'
import { attest, verify } from '../client/verify.js'
import { BLOCK, base58, unb64, b64, verifyCard, manifestBytes, now } from '../client/wire.js'
import { inspect } from '../client/inspect.js'
import { upload, packet, preflight, cancel } from '../client/upload.js'
import { chat } from '../client/chat.js'
import { verifyReceipt } from '../client/receipt.js'
import { fixture } from '../test/fixture.mjs'
import { createCounter } from '../gguf.mjs'

const base = 'http://127.0.0.1:41240', bench = process.argv.includes('--bench')
const browser = process.argv.includes('--browser'), local = process.argv.includes('--local')
const say = (label,value)=>console.log(label,JSON.stringify(value))
async function wallet() {
  const pair = await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
  const owner = base58(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)))
  return {owner,signMessage:async b=>new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,b))}
}
async function peak(pid) {
  return Number((await readFile('/proc/'+pid+'/status','utf8')).match(/VmHWM:\s+(\d+)/)[1])/1024
}
async function diskScan(dir,needle) {
  let bytes = 0
  for (const entry of await readdir(dir,{recursive:true,withFileTypes:true})) {
    if (!entry.isFile()) continue
    let tail = Buffer.alloc(0)
    for await (const chunk of createReadStream(resolve(entry.parentPath,entry.name),{highWaterMark:BLOCK})) {
      const data = Buffer.concat([tail,chunk])
      assert.equal(data.includes(needle),false)
      tail = Buffer.from(data.subarray(1-needle.length))
      bytes += chunk.length
    }
  }
  return bytes
}
async function bad(path,body,code) {
  const bin = body instanceof Uint8Array
  const r = await fetch(base+path,{method:'POST',headers:{'Content-Type':bin ? 'application/octet-stream' : 'application/json'},
    body:bin ? body : JSON.stringify(body)})
  const data = await r.json()
  assert(!r.ok && data.error?.code === code,JSON.stringify({code,received:data.error?.code,status:r.status}))
}
async function get(path) {
  const r = await fetch(base+path)
  assert.equal(r.status,200,path)
  return r.json()
}
function synthetic(size) {
  const {header} = fixture(size)
  return {size,slice(start,end) {
    assert(end-start <= BLOCK)
    const bytes = new Uint8Array(end-start)
    if (start < header.length) bytes.set(header.subarray(start,end))
    return new Blob([bytes])
  }}
}
async function measure(policy,child) {
  const file = synthetic(8*1024**2), wallet1 = await wallet()
  const begin = performance.now(), counter = createCounter(file.size)
  const zero = new Uint8Array(BLOCK)
  counter.push(new Uint8Array(await file.slice(0,BLOCK).arrayBuffer()))
  for (let pos=BLOCK;pos<file.size;pos+=BLOCK) counter.push(zero)
  const counted = counter.finish()
  say('parse',{seconds:(performance.now()-begin)/1000,peakMiB:await peak(process.pid),...counted})
  const t = performance.now()
  await assert.rejects(upload(base,file,{...wallet1,policy}),{code:'model_load_failed',status:422})
  const seconds = (performance.now()-t)/1000
  assert.equal((await get('/v1/models')).data.length,0)
  say('rejectedSynthetic',{size:file.size,seconds,serverPeakMiB:await peak(child.pid),clientPeakMiB:await peak(process.pid)})
}
async function integration(policy,dir,restart,mints) {
  const nonce = randomBytes(32).toString('hex')
  const proof = await get('/attestation?nonce='+nonce)
  const identity = await verify(proof,nonce,policy), {machine} = identity
  const status = await get('/status')
  assert.equal(status.machine,machine)
  assert.equal(status.memory.budget,6*1024**3)
  assert(status.maxBytes > 0 && status.maxBytes <= 4.375*1024**3)
  assert.equal((await fetch(base+'/attestation?nonce=00')).status,400)
  await assert.rejects(verify(proof,'fa'.repeat(32),policy))
  await assert.rejects(verify(proof,nonce,{...policy,composeHash:'fa'.repeat(32)}))
  await assert.rejects(verify(proof,nonce,{}))
  const file = await openAsBlob(model), meta = await preflight(base,file)
  const count = JSON.parse(execFileSync(process.execPath,['tools/count.mjs',model],{encoding:'utf8'}))
  assert.equal(count.params,meta.params); assert.equal(meta.coins,meta.params); assert(meta.fits)
  assert.equal((await inspect(file,{maxBytes:file.size-1})).fits,false)
  say('inspect',{...meta,...count})
  const opts = {policy,...await wallet()}, other = await wallet()
  let session
  await assert.rejects(upload(base,synthetic(256),opts),{status:422,code:'model_load_failed'})
  assert.deepEqual(await readdir(dir),[])
  assert.equal((await get('/v1/models')).data.length,0)
  await assert.rejects(upload(base,file,{...opts,onSession:s=>{session=s},onProgress:()=>{throw Error('pause')}}),/pause/)
  await bad('/upload/'+session.id+'/cancel',{owner:other.owner,signature:session.signature},'invalid_signature')
  assert.deepEqual(await cancel(base,{...opts,session}),{id:session.id,canceled:true})
  assert.deepEqual(await readdir(dir),[])
  await bad('/upload/'+session.id+'/resume',{},'unknown_upload')
  const short = {...session.manifest,expires:now()+1}
  const signature = b64(await opts.signMessage(manifestBytes(short)))
  const expiring = await fetch(base+'/upload/start',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({manifest:short,signature})})
  assert(expiring.ok)
  const expired = (await expiring.json()).id
  assert.deepEqual(await readdir(dir),[expired])
  await delay(2100)
  await assert.rejects(upload(base,file,{...opts,onSession:s=>{session=s},onProgress:()=>{throw Error('pause')}}),/pause/)
  assert.deepEqual(await readdir(dir),[session.id])
  await bad('/upload/'+expired+'/resume',{},'unknown_upload')
  const path = '/upload/'+session.id+'/'
  const initial = {manifest:session.manifest,signature:session.signature}
  await bad('/upload/start',initial,'used_session')
  await bad('/upload/start',{...initial,manifest:{...initial.manifest,extra:true}},'invalid_request')
  await bad('/upload/start',{...initial,manifest:{...initial.manifest,owner:other.owner}},'invalid_signature')
  const raw = new Uint8Array(await file.slice(BLOCK,2*BLOCK).arrayBuffer())
  const packet1 = await packet(session,1,raw)
  await bad(path+'0',await packet(session,0,raw),'invalid_sequence')
  await bad(path+'2',packet1,'invalid_sequence')
  await bad(path+'1',packet1.subarray(1),'invalid_length')
  packet1[30] ^= 1
  await bad(path+'1',packet1,'invalid_block')
  await bad(path+'finish',new Uint8Array(60),'incomplete_upload')
  await restart()
  assert.equal((await attest(base,policy)).machine,machine)
  let recovery
  const result = await upload(base,file,{...opts,session,onRecovery:value=>{recovery=value}})
  const card = await verifyCard(result,machine), {commitment} = card
  await assert.rejects(verifyCard({...result,card:{...card,owner:other.owner}},machine))
  assert.equal(commitment,count.commitment); assert.equal(card.params,count.params)
  assert.deepEqual(await get('/card/'+commitment),result)
  assert.deepEqual((await get('/status')).calls24h,{[commitment]:0})
  await assert.rejects(upload(base,file,{policy,...other}),e=>{
    assert.equal(e.code,'duplicate_model')
    assert.deepEqual({card:e.card,signature:e.signature},result)
    assert.equal(e.commitment,commitment)
    return true
  })
  const restored = await upload(base,file,opts)
  assert(restored.restored && restored.commitment === commitment)
  assert.deepEqual(JSON.parse(JSON.stringify(restored)),result)
  const label = Buffer.from(await file.slice(0,512).arrayBuffer()).indexOf('Smollm2 135M')
  assert(label>0)
  const relabeled = new Blob([file.slice(0,label),'X',file.slice(label+1)])
  await assert.rejects(upload(base,relabeled,opts),{code:'duplicate_model',commitment,signature:result.signature})
  assert.deepEqual(await readdir(dir),[session.id])
  await assert.rejects(cancel(base,{...opts,session}),{code:'closed_upload'})
  await writeFile('.cache/checked-card.json',JSON.stringify(result))
  await bad(path+'finish',new Uint8Array(60),'closed_upload')
  await assert.rejects(upload(base,file,{policy,...other,previous:commitment}),{code:'incorrect_owner'})
  await assert.rejects(upload(base,synthetic(256),{...opts,previous:commitment}),{code:'incorrect_supply'})
  await writeFile(mints,JSON.stringify({[other.owner]:commitment}))
  const prompt = {model:commitment,messages:[{role:'user',content:'Write a short paragraph about oceans.'}],max_tokens:16,temperature:0}
  for (const field of ['logprobs','top_logprobs','embedding','return_tokens','cache_prompt','n','tools','debug'])
    await bad('/v1/chat/completions',{...prompt,[field]:true},'invalid_request')
  await bad('/v1/chat/completions',{...prompt,max_tokens:513},'invalid_limit')
  for (const p of ['/v1/embeddings','/slots','/metrics','/props','/tokenize','/completion'])
    assert.equal((await fetch(base+p)).status,404)
  for (const stream of [true,false]) {
    const t = performance.now()
    let first, combined=''
    const {text,receipt,body} = await chat(base,{...prompt,model:stream ? commitment : other.owner,stream},
      {machine,commitment,onDelta:part=>{first ??= performance.now(); combined+=part}})
    const seconds = (performance.now()-t)/1000
    assert(text.length)
    if (stream) assert.equal(text,combined)
    const changed = unb64(receipt.signature)
    changed[5] ^= 1
    await assert.rejects(verifyReceipt({...receipt,signature:b64(changed)},{machine,commitment,body,text}))
    await assert.rejects(verifyReceipt(receipt,{machine,commitment,body,text:text+'!'}))
    say('chat',{stream,seconds,firstSeconds:first && (first-t)/1000,characters:[...text].length,charactersPerSecond:[...text].length/seconds})
  }
  assert.deepEqual((await get('/status')).loaded,[commitment])
  assert.deepEqual((await get('/status')).calls24h,{[commitment]:2})
  const changedAt = meta.firstDataOffset+77
  const byte = new Uint8Array(await file.slice(changedAt,changedAt+1).arrayBuffer())
  byte[0] ^= 1
  const updated = new Blob([file.slice(0,changedAt),byte,file.slice(changedAt+1)])
  const v2 = await upload(base,updated,{...opts,previous:commitment})
  assert.notEqual(v2.card.commitment,commitment); assert.equal(v2.card.params,card.params)
  assert.equal(v2.card.owner,card.owner)
  const needle = Buffer.from(await file.slice(meta.firstDataOffset+128,meta.firstDataOffset+256).arrayBuffer())
  assert(needle.some(Boolean))
  const scanned = await diskScan(dir,needle)
  assert(scanned > 2*file.size)
  say('storage',{scanned,needle:needle.length,v2:v2.card.commitment})
  await restart()
  assert.deepEqual(await attest(base,policy),identity)
  assert.deepEqual(await get('/card/'+commitment),result)
  assert.deepEqual(await get('/card/'+v2.card.commitment),v2)
  assert.equal((await get('/v1/models')).data.length,2)
  assert.deepEqual((await get('/status')).calls24h,{[commitment]:0,[v2.card.commitment]:0})
  const reply = await chat(base,{...prompt,max_tokens:8},{machine,commitment})
  assert(reply.text)
  assert.equal((await get('/status')).calls24h[commitment],1)
  for (let i=0;i<21;i++) {
    const res = await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'192.0.2.'+i},body:'{}'})
    if (res.status === 429) {assert.equal((await res.json()).error.code,'rate_limited');break}
    assert.equal(res.status,400); assert(i<20)
  }
  await restart(resolve(dir,'..','rebuilt'))
  assert.deepEqual((await get('/status')).models,[])
  await assert.rejects(upload(base,file,{policy,...other,recovery}),{code:'invalid_recovery'})
  await assert.rejects(upload(base,file,{...opts,recovery:{...recovery,id:'f'.repeat(64)}}),{code:'invalid_recovery'})
  const rebuilt = await upload(base,file,{...opts,recovery})
  assert(rebuilt.restored)
  assert.deepEqual(rebuilt,result)
  assert.deepEqual(await get('/card/'+commitment),result)
  assert((await chat(base,{...prompt,max_tokens:8},{machine,commitment})).text)
  say('verified',{resumed:true,restarted:true,reloaded:true,negativeTests:true,trial:true,canceled:true,expired:true,duplicate:true,calls24h:true,rebuilt:true})
}
async function capacity(policy) {
  await capacityModel()
  const file = await openAsBlob(qwen)
  const {card} = await upload(base,file,{policy,...await wallet()})
  const {machine,commitment,params} = card
  say('model',{params,bytes:file.size})
  const body = {model:commitment,messages:[{role:'user',content:'用中文介绍海洋生态系统。'}],max_tokens:32,temperature:0}
  for (const cold of [true,false]) {
    const start = performance.now()
    let first
    const {text} = await chat(base,body,{machine,commitment,onDelta:()=>{first ??= performance.now()}})
    const seconds = (performance.now()-start)/1000
    assert(text)
    say('qwen',{cold,ttft:(first-start)/1000,seconds,chars:[...text].length,charsPerSecond:[...text].length/seconds})
  }
}
await mkdir('.cache',{recursive:true})
await assets()
const root = await mkdtemp(resolve('.cache/run-'))
await mkdir(root,{recursive:true})
const dir = resolve(root,'data'), mints = resolve(root,'mints.json')
const sim = await simulator()
let child
async function stop(signal) {
  if (!child || child.exitCode !== null || child.signalCode) return
  const exited = once(child,'exit')
  child.kill(signal); await exited
}
async function restart(dataDir=dir) {
  await stop('SIGKILL')
  child = fork('server.mjs',[],{windowsHide:true,env:{PATH:process.env.PATH,...sim.env,DATA_DIR:dataDir,MINTS_FILE:mints,LLAMA_SERVER:binary}})
  await new Promise((ok,no)=>{
    const timer = setTimeout(()=>no(Error('Machine startup timed out.')),30000)
    child.once('message',v=>{clearTimeout(timer); if (v === 'ready') ok(); else no(Error('Unexpected startup message.'))})
    child.once('exit',()=>{clearTimeout(timer);no(Error('Machine startup failed.'))})
  })
}
try {
  await restart()
  if (browser || local) {
    await writeFile(resolve(root,'policy.json'),JSON.stringify(sim.policy))
    say('ready',{base,root,policy:sim.policy})
    if (browser) await once(process.stdin,'data')
    else await Promise.race([once(process,'SIGTERM'),once(process,'SIGINT')])
  } else if (bench) await measure(sim.policy,child)
  else if (process.argv.includes('--capacity')) await capacity(sim.policy)
  else await integration(sim.policy,dir,restart,mints)
} finally {
  await stop('SIGTERM')
  await sim.close()
  await delay(100)
}
