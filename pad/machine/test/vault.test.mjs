import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, diffieHellman, hkdfSync, sign, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, open, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { BLOCK, manifestBytes, cancelBytes, info, base58, now, hex, sha, verifyCard } from '../client/wire.js'
import { packet } from '../client/upload.js'
import { createVault } from '../vault.mjs'
import { fixture } from './fixture.mjs'
import { createCounter } from '../gguf.mjs'

function pair(type='ed25519') {
  const {privateKey,publicKey} = generateKeyPairSync(type)
  const raw = publicKey.export({format:'der',type:'spki'}).subarray(-32)
  return {privateKey,publicKey,raw,sign:b=>sign(null,b,privateKey).toString('base64')}
}
async function setup(options={},size=1024) {
  const wallet = pair(), sig = pair(), box = pair('x25519'), client = pair('x25519')
  const machine = base58(sig.raw), owner = base58(wallet.raw)
  let signed = 0
  const identity = {machine,privateBox:box.privateKey,seal:randomBytes(32),sign:b=>{signed++;return sig.sign(b)},get signed(){return signed}}
  await mkdir('.cache',{recursive:true})
  const dir = await mkdtemp('.cache/unit-'), config = {dir,identity,limit:8388608,trial:async()=>{},...options}
  const vault = await createVault(config)
  const manifest = {machine,owner,client:hex(client.raw),nonce:vault.uploadEpoch+hex(randomBytes(16)),size,params:String((size-128)/4),previous:'',expires:now()+300}
  const signature = wallet.sign(manifestBytes(manifest))
  const {id} = await vault.upload(null,null,{manifest,signature})
  const secret = diffieHellman({privateKey:client.privateKey,publicKey:box.publicKey})
  const key = await crypto.subtle.importKey('raw',hkdfSync('sha256',secret,Buffer.from(id,'hex'),info,32),'AES-GCM',false,['encrypt'])
  const plain = randomBytes(size)
  fixture(size).header.copy(plain)
  return {config,vault,state:{id,key},plain,path:join(dir,id,'weights.sealed'),wallet,manifest,signature}
}
test('windowed upload commits a continuous prefix, survives a restart and charges once',async()=>{
  const {config,vault,state,plain,path} = await setup({},BLOCK+1024)
  const {id}=state, {signal}=new AbortController()
  const first=await packet(state,0,plain.subarray(0,BLOCK))
  const last=await packet(state,1,plain.subarray(BLOCK))
  const reserved=plain.length+2*28+65536
  assert.equal(vault.reserved(),reserved)
  await assert.rejects(vault.upload(id,'1',last),{code:'invalid_sequence'})
  await assert.rejects(vault.upload(id,'2',last,signal),{code:'invalid_sequence'})
  const bad=last.slice()
  bad[18]^=1
  await assert.rejects(vault.upload(id,'1',bad,signal),{code:'invalid_block'})
  const ahead=vault.upload(id,'1',last,signal)
  await assert.rejects(vault.upload(id,'1',last,signal),{code:'upload_busy'})
  await assert.rejects(vault.upload(id,'resume'),{code:'upload_busy'})
  assert.equal((await readFile(path)).length,0)
  assert.deepEqual(await vault.upload(id,'0',first,signal),{next:1})
  assert.deepEqual(await ahead,{next:2})
  assert.equal((await readFile(path)).length,plain.length+56)
  const next=await createVault(config)
  assert.deepEqual(await next.upload(id,'resume'),{next:2})
  const sum=await sha(Buffer.concat([await sha(plain.subarray(0,BLOCK)),await sha(plain.subarray(BLOCK))]))
  const card=await next.upload(id,'finish',await packet(state,'finish',sum))
  assert.equal((await verifyCard(card,config.identity.machine)).params,String((plain.length-128)/4))
  assert.equal(next.reserved(),reserved)
  assert.equal(next.models.size,1)
})
test('failed predecessor, disconnect and wallet cancellation drop a pending block without advancing',async()=>{
  const {vault,state,plain,path,wallet,manifest}=await setup({},BLOCK+1024)
  const {id}=state, controller=new AbortController()
  const last=await packet(state,1,plain.subarray(BLOCK))
  const wait=()=>assert.rejects(vault.upload(id,'1',last,controller.signal),{code:'invalid_sequence'})
  const failed=wait()
  await assert.rejects(vault.upload(id,'0',last),{code:'invalid_length'})
  await failed
  const aborted=wait()
  controller.abort()
  await aborted
  assert.deepEqual(await vault.upload(id,'resume'),{next:0})
  assert.equal((await readFile(path)).length,0)
  const canceled=assert.rejects(vault.upload(id,'1',last,new AbortController().signal),{code:'invalid_sequence'})
  await vault.upload(id,'cancel',{owner:manifest.owner,signature:wallet.sign(cancelBytes(id,manifest))})
  await canceled
  assert.equal(vault.reserved(),0)
  await assert.rejects(readFile(path),{code:'ENOENT'})
})
test('sealed blocks, restart, transcript authentication and certificate bytes',async()=>{
  const {config,vault,state,plain,path} = await setup(), {id} = state
  await vault.upload(id,'0',await packet(state,0,plain))
  const bytes = await readFile(path)
  assert(!bytes.includes(plain.subarray(128,192)))
  assert.equal(bytes.length,plain.length+28)
  const next = await createVault(config)
  assert.deepEqual(await next.upload(id,'resume'),{next:1})
  await assert.rejects(next.upload(id,'finish',await packet(state,'finish',randomBytes(32))),{code:'incorrect_digest'})
  const final = await packet(state,'finish',await sha(await sha(plain)))
  const accepted = await next.upload(id,'finish',final)
  const card = await verifyCard(accepted,config.identity.machine)
  const counter = createCounter(plain.length)
  counter.push(plain)
  assert.equal(card.commitment,counter.finish().commitment)
  assert.deepEqual(Object.keys(card),['v','commitment','params','owner','machine','at'])
  const again = await createVault(config)
  await assert.rejects(createVault({...config,identity:{...config.identity,seal:randomBytes(32)}}))
  await assert.rejects(again.upload(id,'finish',final),{code:'closed_upload'})
  if (process.platform === 'linux') {
    const tmp = await again.materialize(card.commitment)
    try { assert.deepEqual(await readFile(tmp.path),plain) } finally { await tmp.cleanup() }
    const fd = await open(path,'r+')
    try { await fd.write(Uint8Array.of(bytes[42]^1),0,1,42) } finally { await fd.close() }
    await assert.rejects(again.materialize(card.commitment))
  }
})
test('parser rejects malformed ciphertext contents before the first disk write', async()=>{
  const {vault,state,plain,path} = await setup()
  plain[0] ^= 1
  await assert.rejects(vault.upload(state.id,'0',await packet(state,0,plain)),{code:'INVALID_GGUF'})
  await assert.rejects(readFile(path),{code:'ENOENT'})
})

test('failed trial cannot publish or sign a card, and releases disk reservations',async()=>{
  let attempts=0
  const {config,vault,state,plain}=await setup({trial:async()=>{attempts++;throw Error('rejected')}})
  await assert.rejects(createVault({...config,trial:undefined}),/policy/)
  await vault.upload(state.id,'0',await packet(state,0,plain))
  await assert.rejects(vault.upload(state.id,'finish',await packet(state,'finish',await sha(await sha(plain)))),/rejected/)
  assert.equal(attempts,1)
  assert.equal(config.identity.signed,0)
  assert.equal(vault.models.size,0)
  assert.equal(vault.reserved(),0)
  assert.deepEqual(await readdir(config.dir),[])
})
test('only the owner can cancel, no residue, start cannot be replayed after a restart',async()=>{
  const {config,vault,state,wallet,manifest,signature,plain}=await setup({diskBytes:4259868})
  const {id}=state, {owner}=manifest
  assert.equal(await vault.capacity(),0)
  await vault.upload(id,'0',await packet(state,0,plain))
  const bytes=cancelBytes(id,manifest)
  for (const sig of [signature,pair().sign(bytes),wallet.sign(cancelBytes('a'.repeat(64),manifest))])
    await assert.rejects(vault.upload(id,'cancel',{owner,signature:sig}),{code:'invalid_signature'})
  assert.equal((await vault.upload(id,'cancel',{owner,signature:wallet.sign(bytes)})).canceled,true)
  assert.equal(await vault.capacity(),4194304)
  assert.deepEqual(await readdir(config.dir),[])
  await assert.rejects(vault.upload(null,null,{manifest,signature}),{code:'used_session'})
  await assert.rejects((await createVault(config)).upload(null,null,{manifest,signature}),{code:'stale_session'})
})
test('expiry reclaims unfinished blocks on sweep and on startup',async()=>{
  for(const reboot of [true,false]){
    let time=now()
    const {config,vault,state,plain}=await setup({clock:()=>time})
    await vault.upload(state.id,'0',await packet(state,0,plain))
    time+=400
    if(reboot) await createVault(config)
    else await vault.sweep()
    assert.deepEqual(await readdir(config.dir),[])
  }
})
test('cancel interrupts a pending trial, waits for cleanup and cannot race a signature',async()=>{
  const entered=Promise.withResolvers()
  const {config,vault,state,wallet,manifest,plain}=await setup({trial:async(size,prepare,signal)=>{
    entered.resolve()
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
  }})
  const {id}=state
  await vault.upload(id,'0',await packet(state,0,plain))
  const finish=assert.rejects(vault.upload(id,'finish',await packet(state,'finish',await sha(await sha(plain)))))
  await entered.promise
  await vault.upload(id,'cancel',{owner:manifest.owner,signature:wallet.sign(cancelBytes(id,manifest))})
  await finish
  assert.equal(vault.models.size,0)
  assert.deepEqual(await readdir(config.dir),[])
})
