import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,createHash,verify} from 'node:crypto'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {lab} from '../server/lab.mjs'
import {inspect} from '../app/js/gguf.js'

test('public service enforces origin, payload and model policy, binds replies to a challenge',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tensum-test-'))
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const env={
    LAB_KEY_FILE:join(dir,'test.pem'),LAB_MODEL_FILE:join(dir,'file'),
    LAB_SHA256:createHash('sha256').update('unit-test').digest('hex'), PAGES_ORIGIN:'https://example.org'
  }
  writeFileSync(env.LAB_KEY_FILE,privateKey.export({type:'pkcs8',format:'pem'}))
  writeFileSync(env.LAB_MODEL_FILE,'unit-test')
  const handler=lab(env,{request:async url=>Response.json(url.endsWith('models')?{data:[{id:'Qwen2.5-0.5B-Instruct'}]}:{choices:[{message:{content:'test reply'}}]})})
  const app=createServer((req,res)=>handler(req,res,new URL(req.url,'http://localhost')))
  app.listen(0,'127.0.0.1')
  t.after(()=>{app.close();rmSync(dir,{recursive:true,force:true})})
  await once(app,'listening')
  const base='http://127.0.0.1:'+app.address().port+'/lab-api/'
  const data={prompt:'test prompt',nonce:crypto.randomUUID()}
  const post=(body,origin=env.PAGES_ORIGIN)=>fetch(base+'ask',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await post(data,'https://invalid.example')).status,403)
  assert.equal((await post({})).status,400)
  assert.equal((await post({...data,prompt:'0'.repeat(8192)})).status,413)
  const r=await post(data)
  assert.equal(r.status,200)
  assert.equal(r.headers.get('access-control-allow-origin'),env.PAGES_ORIGIN)
  const {payload,signature}=await r.json()
  assert.equal(JSON.parse(payload).nonce,data.nonce)
  assert.equal(JSON.parse(payload).sha256,env.LAB_SHA256)
  const check=s=>verify(null,Buffer.from(s),publicKey,Buffer.from(signature,'base64'))
  assert.ok(check(payload))
  assert.ok(!check(payload.replace('reply','changed')))
})
test('incomplete GGUF payload cannot be presented as a model',async()=>{
  await assert.rejects(inspect(new Blob(['GGUF',new Uint8Array(100)])),{code:'INVALID_GGUF'})
})
