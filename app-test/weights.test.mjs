import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../pad/machine/test/fixture.mjs'
import {createCounter as machine} from '../pad/machine/gguf.mjs'
import {createCounter as browser} from '../app/vendor/tensor-counter.js'
import {compareRecord} from '../app/js/tensors.js'
import {cardBytes,base58,b64,sha} from '../app/vendor/machine/wire.js'
import {launchCheck} from '../server/lab.mjs'

test('inspect actual bytes, detect a changed weight and reject a forged receipt',async()=>{
  const bytes=Buffer.alloc(8192)
  fixture(bytes.length).header.copy(bytes)
  function inspect(create){
    const counter=create(bytes.length)
    for(let i=0;i<bytes.length;i+=59) counter.push(bytes.subarray(i,i+59))
    return counter.finish()
  }
  const record=inspect(machine)
  assert.deepEqual(inspect(browser),record)
  const {params,commitment}=record
  const local={...record,type:'tensum.local-inspection.v1'}
  assert.match(await compareRecord(local,record),/local inspection/)
  const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify'])
  const key=base58(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)))
  const card={v:1,params,commitment,machine:key,owner:key,at:1700000000}
  const signature=b64(new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,await sha(cardBytes(card)))))
  assert.match(await compareRecord({card,signature},record),/valid certificate/)
  await assert.rejects(compareRecord({card:{...card,at:1},signature},record))
  bytes[8010]=1
  const changed=inspect(browser)
  assert.equal(changed.params,params)
  assert.notEqual(changed.commitment,commitment)
  await assert.rejects(compareRecord(local,changed))
  await assert.rejects(compareRecord({card,signature},changed))
})

test('a simulator, a wrong chain, a full disk or a different identity cannot pass launch preflight',async()=>{
  const env={RPC_URL:'https://test.invalid',PUBLIC_ORIGIN:'https://test.invalid',MIGRATION_PAYER_FILE:'fixture'}
  const pin={publicKey:'one',address:'https://node.invalid',bootHash:'reviewed',composeHash:'reviewed',appId:'reviewed'}
  const api={pins:[pin],info:()=>({platformConfigured:true,machinesLive:true})}
  let network='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',maxBytes=8192,machine='one'
  const request=async (url,init)=>Response.json(url.endsWith('/status')?{machine,maxBytes}:
    {result:JSON.parse(init.body).method==='getGenesisHash'?network:100})
  const probe=()=>launchCheck(env,api,request)()
  const check=launchCheck(env,api,request)
  assert.equal((await check()).ready,true)
  assert.equal(check(),check())
  delete env.MIGRATION_PAYER_FILE
  assert.equal((await probe()).ready,false)
  env.MIGRATION_MODE='wallet'
  assert.equal((await probe()).ready,true)
  pin.simulator=true
  assert.equal((await probe()).ready,false)
  pin.simulator=false
  machine='other'
  assert.equal((await probe()).ready,false)
  machine='one';maxBytes=0
  assert.equal((await probe()).ready,false)
  maxBytes=100;network='devnet'
  assert.equal((await probe()).ready,false)
})
