// Local CPU and dstack simulator only. Run from pad/machine in WSL with the cached artifacts.
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { binary, model } from './assets.mjs'
import { simulator } from './simulator.mjs'
import { identity } from '../identity.mjs'
import { serve } from '../server.mjs'
import { upload } from '../client/upload.js'
import { BLOCK, base58, verifyCard } from '../client/wire.js'

const port = 41246, base = 'http://127.0.0.1:' + port
const file = await openAsBlob(model)
assert.equal(file.size,105454432)
const rounds = Number(process.argv[2] ?? 3)
assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 5)
const root = await mkdtemp('.cache/upload33-')
console.log(root)
const wallet = await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
const owner = base58(new Uint8Array(await crypto.subtle.exportKey('raw',wallet.publicKey)))
const signMessage = async b=>new Uint8Array(await crypto.subtle.sign('Ed25519',wallet.privateKey,b))
const sim = await simulator()
const rows = []
process.env.LLAMA_THREADS = '2'
async function run(machine,round,lag,window) {
  const dir = root + '/' + rows.length
  const app = await serve({identity:machine,port,binary,device:'cpu',dir})
  const original = globalThis.fetch
  let first, last, endStart, pending = 0, peak = 0, blocks = 0, progress = 0
  try {
    // Delay only each block acknowledgement. This does not simulate a bandwidth limit.
    globalThis.fetch = async (url,options)=>{
      const target = new URL(url)
      if (target.origin !== base) {
        assert.equal(target.origin,'http://127.0.0.1:41241')
        return original(url,options)
      }
      if (/^\/upload\/[a-f0-9]{64}\/\d+$/.test(target.pathname)) {
        first ??= performance.now()
        blocks++
        peak = Math.max(peak,++pending)
        try {
          const response = await original(url,options)
          if (lag) await delay(lag)
          return response
        } finally { pending-- }
      }
      const response = await original(url,options)
      if (target.pathname === '/upload/start') endStart = performance.now()
      return response
    }
    const start = performance.now()
    const result = await upload(base,file,{policy:sim.policy,owner,signMessage,uploadWindow:window,
      onProgress:n=>{
        assert.equal(n,Math.min(++progress*BLOCK,file.size))
        last = performance.now()
      }})
    const end = performance.now()
    const card = await verifyCard(result,machine.machine)
    assert.equal(card.params,'134515008')
    assert.equal(card.owner,owner)
    assert.equal(blocks,26)
    assert.equal(progress,blocks)
    assert.equal(peak,window)
    const status = await (await original(base+'/status')).json()
    assert.equal(status.disk.reserved,file.size+28*blocks+65536)
    assert.deepEqual(status.models,[card.commitment])
    const ms = x=>Math.round(x*10)/10
    const row = {round,lag,window,peak,blocks,bytes:file.size,setupMs:ms(endStart-start),
      uploadMs:ms(last-endStart),httpMs:ms(last-first),finishMs:ms(end-last),totalMs:ms(end-start),
      commitment:card.commitment}
    rows.push(row)
    console.log(JSON.stringify(row))
  } finally {
    globalThis.fetch = original
    await app.close()
  }
}
try {
  const machine = await identity(sim.env)
  for (let i=1;i<=rounds;i++) for (const lag of [0,200]) {
    for (const window of process.argv.includes('--serial') ? [1] : i%2 ? [1,2] : [2,1])
      await run(machine,i,lag,window)
  }
  assert.equal(new Set(rows.map(x=>x.commitment)).size,1)
} finally {
  await sim.close()
  await writeFile(root+'/metrics.json',JSON.stringify({node:process.version,rows},null,2))
}
