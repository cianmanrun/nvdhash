import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { simulator } from '../tools/simulator.mjs'
import { identity } from '../identity.mjs'
import { createVault } from '../vault.mjs'
import { fixture } from './fixture.mjs'
import { upload } from '../client/upload.js'
import { BLOCK, base58 } from '../client/wire.js'

test('client limits its window, checks each acknowledgement, drains errors and resumes on either image', {
  timeout:30000,
  skip:process.platform !== 'linux' ? 'The SDK simulator requires Linux or WSL.' : false
}, async t=>{
  await mkdir('.cache',{recursive:true})
  const sim=await simulator()
  t.after(sim.close)
  const machine=await identity(sim.env)
  const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
  const owner=base58(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)))
  const signMessage=async b=>new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,b))
  const base='http://127.0.0.1:41246'
  const size=3*BLOCK+1024, data=Buffer.alloc(size)
  fixture(size).header.copy(data)
  const file=new Blob([data])
  let vault,mode,active=0,peak=0,finish=0,session,progress=[],sent=[]
  const arrived=Promise.withResolvers()
  const opts={owner,signMessage,policy:sim.policy,onSession:s=>{session=structuredClone(s)},onProgress:n=>progress.push(n)}
  // Exercise the real simulator and vault in-process, changing only the delivery of HTTP replies.
  t.mock.method(globalThis,'fetch',async(url,{body,signal})=>{
    const target=new URL(url)
    assert.equal(target.origin,base)
    if (target.pathname==='/attestation') return Response.json(await machine.attest(target.searchParams.get('nonce')))
    if (target.pathname==='/status') return Response.json({maxBytes:size,uploadEpoch:vault.uploadEpoch})
    if (target.pathname==='/upload/start') return Response.json(await vault.upload(null,null,JSON.parse(body)))
    const [,,id,index]=target.pathname.split('/')
    if (index==='resume') return Response.json(await vault.upload(id,index))
    if (index==='finish') { finish++;return Response.json(await vault.upload(id,index,body)) }
    const window=target.search==='?window=2'
    if (mode==='old') assert.equal(window,false)
    peak=Math.max(peak,++active)
    sent.push(Number(index))
    try {
      if (mode==='reverse' && index==='2') await arrived.promise
      if (mode==='reverse' && index==='3') arrived.resolve()
      if (mode==='bad' && index==='1') await delay(5000,undefined,{signal})
      if (mode==='bad' && index==='2') return Response.json({next:99})
      const ack=await vault.upload(id,index,body,window ? signal : undefined)
      return Response.json(mode==='old' ? ack : {...ack,uploadWindow:2})
    } finally { active-- }
  })
  const fresh=async()=>createVault({identity:machine,limit:4*BLOCK,dir:await mkdtemp('.cache/upload-test-'),trial:async()=>{}})
  vault=await fresh()
  mode='bad'
  await assert.rejects(upload(base,file,opts),/not confirmed/)
  assert.deepEqual(sent,[0,1,2])
  assert.equal(active,0)
  assert.equal(finish,0)
  assert.deepEqual(progress,[BLOCK])
  assert.deepEqual(await vault.upload(session.id,'resume'),{next:1})
  mode='old'
  progress=[];sent=[];peak=0
  const old=await upload(base,file,{...opts,session})
  assert.deepEqual(sent,[1,2,3])
  assert.equal(peak,1)
  assert.deepEqual(progress,[BLOCK,2*BLOCK,3*BLOCK,size])
  vault=await fresh()
  await assert.rejects(upload(base,file,{...opts,onProgress:()=>{ throw Error('pause') }}),/pause/)
  assert.deepEqual(await vault.upload(session.id,'resume'),{next:1})
  mode='reverse'
  progress=[];sent=[];peak=0
  const updated=await upload(base,file,{...opts,session})
  assert.equal(old.card.commitment,updated.card.commitment)
  assert.equal(peak,2)
  assert.deepEqual(progress,[BLOCK,2*BLOCK,3*BLOCK,size])
  assert.deepEqual(sent,[1,2,3])
  assert.equal(finish,2)
  assert.equal(active,0)
})
