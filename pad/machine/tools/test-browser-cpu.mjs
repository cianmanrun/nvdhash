import test from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { launcher } from './browser-cpu.mjs'
import { readFile } from 'node:fs/promises'

test('CPU browser launcher restricts the relay to one policy and preserves upload bytes and receipts',async t=>{
  const appId='1'.repeat(40), origin='http://127.0.0.1:41249'
  const pin={appId,address:'https://'+appId+'-41240.dstack-pha-test.phala.network',publicKey:'1'.repeat(32),
    bootHash:'2'.repeat(64),composeHash:'3'.repeat(64),mint:null}
  for (const patch of [{simulator:false},{gpu:'nvidia'},{address:origin},{appId:''}])
    assert.throws(()=>launcher([{...pin,...patch}]))
  const packet=Buffer.alloc(4194332,17), path='/upload/'+'b'.repeat(64)+'/0'
  let sent=0
  const server=launcher([pin],async (url,opts)=>{
    sent++
    assert.equal(url,pin.address+path+(sent===2?'?window=2':''))
    assert.equal(opts.headers['Content-Type'],'application/octet-stream')
    assert.equal(opts.headers['Content-Length'],String(packet.length))
    assert.equal(opts.redirect,'error')
    assert.deepEqual(Buffer.from(await new Response(opts.body).arrayBuffer()),packet)
    return Response.json({ok:true},{headers:{'X-Selora-Receipt':'test'}})
  })
  // 下一组 API 替身也使用 41249，避免复用已经关闭的浏览器连接。
  server.maxRequestsPerSocket=1
  server.listen(41249,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const headers={'sec-fetch-site':'same-origin',origin}
  const get=path=>fetch(origin+path,{headers})
  assert.equal((await get('/cpu')).status,200)
  assert.deepEqual((await (await get('/api/machines')).json()).items,[pin])
  for (const route of ['/launch.js','/wallet.mjs','/first-model.mjs'])
    assert.equal((await get(route)).status,200)
  assert.equal(await (await get('/vendor/machine/verify.js')).text(),await readFile('client/verify.js','utf8'))
  for (const route of ['/relay/upload/start','/relay//other','/relay/proof','/.cache/','/vendor/machine/tools/secret'])
    assert.equal((await get(route)).status,403)
  assert.equal((await fetch(origin+'/relay/status',{headers:{...headers,origin:'https://other.invalid'}})).status,403)
  assert.equal(sent,0)
  const r=await fetch(origin+'/relay'+path,{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body:packet})
  assert.equal(r.headers.get('x-selora-receipt'),'test')
  assert.deepEqual(await r.json(),{ok:true})
  assert.equal(sent,1)
  const post=(route,body)=>fetch(origin+'/relay'+route,{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body})
  assert.equal((await post(path+'?window=2',packet)).status,200)
  for (const route of [path+'?window=3',path+'?window=2&x=1',path.slice(0,-1)+'finish?window=2'])
    assert.equal((await post(route,packet.subarray(0,1))).status,403)
  assert.equal(sent,2)
})
