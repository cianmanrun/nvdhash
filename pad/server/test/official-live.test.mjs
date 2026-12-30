import assert from 'node:assert/strict'
import test from 'node:test'
import {once} from 'node:events'
import {generateKeyPairSync,sign} from 'node:crypto'
import {servePad} from '../index.mjs'
import {fast,temp} from './helpers.mjs'
import {mint,minted,bonding,pair,fixture40} from './official40.mjs'
import {signedText} from '../official-live.mjs'

test('official switch: write authorization, instant feed, isolation, rollover and restart',async t=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const dir=temp(), f=fixture40()
  f.state.mint=minted()
  f.state.curve=bonding()
  f.state.pairs=[pair()]
  let app,base
  const start=async()=>{
    app=servePad({PORT:0,DATA_DIR:dir.path,OFFICIAL_VERIFY_KEY:publicKey.export({type:'spki',format:'der'}).toString('base64')},{...fast(),...f,timers:false},{draft:false,liveCA:true})
    await once(app.server,'listening')
    base='http://127.0.0.1:'+app.server.address().port
  }
  await start()
  t.after(async()=>{await app.stop();dir.remove()})
  const origin='https://cianmanrun.github.io'
  const get=async path=>await (await fetch(base+path)).json()
  const put=async data=>fetch(base+'/api/official/update',{method:'POST',body:JSON.stringify(data),headers:{'Content-Type':'application/json'}})
  const packet=(mint,revision)=>({mint,revision,signature:sign(null,signedText(revision,mint),privateKey).toString('base64')})
  const rev=f.state.time
  assert.equal((await get('/lab-api/official')).ca,null)
  const stream=await fetch(base+'/lab-api/official/live',{headers:{Origin:origin}})
  assert.equal(stream.headers.get('Access-Control-Allow-Origin'),origin)
  const reader=stream.body.getReader()
  await reader.read()
  const entry=packet(mint,rev)
  assert.equal((await put({...entry,mint:''})).status,403)
  assert.equal((await put(packet('not-a-key',rev))).status,403)
  assert.equal((await put(packet(mint,rev-130000))).status,403)
  assert.equal((await put(entry)).status,200)
  assert.ok(new TextDecoder().decode((await reader.read()).value).includes(mint))
  await reader.cancel()
  assert.equal((await put(entry)).status,409)
  const live=await get('/lab-api/official')
  assert.equal(live.official.symbol,'PARAMIS')
  assert.equal(live.official.mint,mint)
  assert.equal((await get('/lab-api/catalog')).ca,mint)
  await app.stop()
  await start()
  assert.equal((await get('/api/official')).ca,mint)
  assert.equal((await put(packet('',rev+1))).status,200)
  assert.equal((await get('/lab-api/official')).ca,null)
  assert.equal((await put(entry)).status,409)
  assert.equal((await get('/lab-api/catalog')).official,null)
})
