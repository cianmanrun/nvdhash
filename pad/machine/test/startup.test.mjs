import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diagnosticServer, startupChecks } from '../server.mjs'

const GiB=2**30
const state=mem=>({
  totalmem:()=>15757512704,
  statfs:async()=>({type:0x01021994,blocks:(mem-2)*GiB/4096,bsize:4096}),
  readFile:async path=>({
    '/proc/swaps':'Filename Type Size Used Priority\n',
    '/proc/self/limits':'Max core file size 0 0 bytes\n',
    '/sys/fs/cgroup/memory.max':String(mem*GiB)
  })[path]
})

test('production memory guard exposes only the failing limits before restart',async t=>{
  assert.deepEqual(await startupChecks(13*GiB,state(13)),[])
  assert.deepEqual(await startupChecks(6*GiB,{...state(6),totalmem:()=>7*GiB}),[])
  const checks=await startupChecks(16*GiB,state(16))
  assert.deepEqual(checks,[{check:'host_memory_bytes',actual:15757512704,required:15*GiB,comparison:'>='}])
  const server=await diagnosticServer(checks,'127.0.0.1',41248)
  t.after(()=>server.close())
  const base='http://127.0.0.1:41248'
  const health=await fetch(base+'/health')
  assert.equal(health.status,503)
  assert.equal(health.headers.get('cache-control'),'no-store')
  assert.deepEqual(await health.json(),{ok:false,error:{code:'startup_check_failed',checks}})
  for (const [path,method] of [['/status','GET'],['/attestation','GET'],['/upload/start','POST'],['/health','POST']]) {
    const res=await fetch(base+path,{method})
    assert.equal(res.status,404)
    assert.equal(await res.text(),'')
  }
})
test('unavailable kernel files, swap, core and tmpfs failures never reflect raw strings',async()=>{
  const io={...state(13),readFile:async path=>{
    if (path.includes('swaps')) return 'Filename Type Size Used Priority\n/private-key-file partition 1 2 3'
    if (path.includes('limits')) return 'Max core file size 2048 unlimited bytes'
    throw Error('private-secret')
  },statfs:async()=>({type:1,blocks:2,bsize:4096})}
  const rows=await startupChecks(13*GiB,io)
  assert.deepEqual(rows.map(r=>r.actual),[1,false,8192,'unavailable',2048,'unlimited'])
  assert.doesNotMatch(JSON.stringify(rows),/private/)
  assert.equal((await startupChecks(NaN,io))[0].check,'configured_memory_bytes')
})
