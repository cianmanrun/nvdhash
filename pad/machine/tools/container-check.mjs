// WSL 主机只运行模拟器与客户端。被测服务、试载和聊天均在同一 OCI 内执行。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { readFile, writeFile, chown, chmod, mkdtemp } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { simulator } from './simulator.mjs'
import { renderPhala } from './compose-hash.mjs'
import { base58, verifyCard, BLOCK } from '../client/wire.js'
import { attest } from '../client/verify.js'
import { upload, cancel, preflight } from '../client/upload.js'
import { chat } from '../client/chat.js'
import { verifyReceipt } from '../client/receipt.js'

const docker = (args,input) => execFileSync('docker',args,{input,encoding:'utf8',timeout:150000}).trim()
const base='http://127.0.0.1:41240', origin='https://seloradark.com', GiB=2**30
const commitment='b9a4410ca4a898609684229850179394e42a287ece3975feceea12bac755830c', params='1543714304'
const file=await openAsBlob('../../models/SeloraX1.0/weights/selorax-1.0.gguf')
assert.equal(file.size,986045568)
const dir=process.argv[2], image=(await readFile(dir+'/tag.txt','utf8')).trim()
const digest=(await readFile(dir+'/digest.txt','utf8')).trim(), repo=image.split(':')[0]
const [local]=JSON.parse(docker(['image','inspect',image]))
const config=JSON.parse(await readFile(dir+'/build.json','utf8'))
assert.equal(config['containerimage.digest'],digest)
assert.equal(local.Id,digest)
assert.ok(local.RepoDigests.includes(repo+'@'+digest))
assert.equal(local.Os+'/'+local.Architecture,'linux/amd64')
const out=await mkdtemp('.cache/cpu31/check-')
console.log('Evidence:',out)
const get=async path=>{
  const r=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(5000)})
  assert.equal(r.status,200)
  assert.equal(r.headers.get('access-control-allow-origin'),origin)
  assert.equal(r.headers.get('access-control-expose-headers'),'X-Selora-Receipt')
  return r.json()
}
const ms=start=>Math.round(performance.now()-start)
const round=n=>Math.round(n*100)/100
const {privateKey,publicKey}=generateKeyPairSync('ed25519')
const owner=base58(publicKey.export({format:'der',type:'spki'}).subarray(-32))
const signMessage=b=>sign(null,b,privateKey)
const sim=await simulator({docker:true})
try {
  const socket=sim.env.SELORA_SIM_SOCKET
  await chown(socket,1000,1000)
  await chmod(socket,0o600)
  for (const ram of [16,8]) await run(ram,socket)
} finally { await sim.close() }

async function run(profile,socket) {
  const project='selora31-'+randomBytes(5).toString('hex'), cpus=profile/2, ram=profile===16?13:6
  const yaml=renderPhala(repo,profile)
  assert.ok(yaml.includes(repo+'@'+digest))
  const localYaml=yaml.replace('restart: unless-stopped','restart: "no"')
    .replace('    environment:', '    environment:\n      NODE_ENV: test\n      SELORA_SIM_SOCKET: /var/run/dstack.sock')
    .replace('- /var/run/dstack.sock:', '- '+socket+':').replace('"41240:41240"','"127.0.0.1:41240:41240"')
    .replace('selora-machine-v1',project+'-sealed')
  const compose=(...args)=>docker(['compose','--env-file','/dev/null','-p',project,'-f','-',...args],localYaml)
  const result={project,image,digest,config:config['containerimage.config.digest'],profile,ram,cpus,bytes:file.size,simulator:true}
  const save=()=>writeFile(out+'/'+profile+'.json',JSON.stringify(result,null,2)+'\n')
  let cid, started=false
  const inspect=()=>JSON.parse(docker(['inspect',cid]))[0]
  async function cgroup() {
    const info=inspect()
    assert.equal(info.Config.Image,repo+'@'+digest)
    assert.ok([local.Id,result.config].includes(info.Image))
    assert.equal(info.Config.User,'1000:1000')
    assert.equal(info.HostConfig.Memory,ram*GiB)
    assert.equal(info.HostConfig.MemorySwap,ram*GiB)
    assert.equal(info.HostConfig.NanoCpus,cpus*1e9)
    assert.equal(info.HostConfig.ReadonlyRootfs,true)
    assert.equal(info.HostConfig.ShmSize,(ram-2)*GiB)
    assert.deepEqual(Object.keys(info.NetworkSettings.Ports),['41240/tcp'])
    const cg=(await readFile('/proc/'+info.State.Pid+'/cgroup','utf8')).match(/^0::(\/.*)$/m)[1]
    assert.ok(cg.includes(cid))
    const stat=async k=>(await readFile('/sys/fs/cgroup'+cg+'/'+k,'utf8')).trim()
    const [quota,period]=(await stat('cpu.max')).split(' ').map(Number)
    assert.equal(quota/period,cpus)
    assert.equal(Number(await stat('memory.max')),ram*GiB)
    assert.equal(Number(await stat('memory.swap.max')),0)
    return {quota,period,peakBytes:Number(await stat('memory.peak')),events:await stat('memory.events')}
  }
  async function ready() {
    const start=performance.now()
    while (ms(start)<25000) {
      if (await get('/health').then(r=>r.ok).catch(()=>false)) return
      await wait(50)
    }
    throw Error('Container did not become healthy.')
  }
  const policy=sim.policy
  try {
    compose('config','--quiet')
    let start=performance.now()
    started=true
    compose('up','-d','--pull','never','--no-build')
    await ready()
    result.composeToHealthMs=ms(start)
    cid=compose('ps','-q','machine')
    assert.match(cid,/^[a-f0-9]{64}$/)
    result.limits=await cgroup()
    const options=await fetch(base+'/upload/start',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST'}})
    assert.equal(options.status,204)
    assert.equal(options.headers.get('access-control-allow-origin'),origin)
    const peer=await attest(base,policy)
    await assert.rejects(attest(base,{...policy,composeHash:'1'.repeat(64)}))
    const {machine}=peer, opts={owner,signMessage,policy:{...policy,publicKey:machine}}
    const status=await get('/status')
    assert.equal(status.memory.total,ram*GiB)
    assert.equal(status.memory.budget,(ram-2)*GiB)
    assert.equal(status.machine,machine)
    assert.equal(status.device,'cpu')
    assert.deepEqual(status.models,[])
    const meta=await preflight(base,file)
    assert.ok(meta.fits && meta.params===params)
    let session, blocks=0, sent
    const ac=new AbortController()
    await assert.rejects(upload(base,file,{...opts,signal:ac.signal,onSession:s=>{session=s},
      onProgress:n=>{assert.equal(n,BLOCK);ac.abort()}}),{name:'AbortError'})
    assert.ok((await get('/status')).disk.reserved>file.size)
    assert.ok((await cancel(base,{...opts,session})).canceled)
    assert.equal((await get('/status')).disk.reserved,0)
    const after=await fetch(base+'/upload/'+session.id+'/resume',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
    result.canceledAfter=BLOCK
    assert.equal(result.resumeStatus=after.status,404)
    console.log(ram,'GiB: ready, resource limits, CORS, attestation and cancellation OK')
    start=performance.now()
    const signed=await upload(base,file,{...opts,onProgress:n=>{blocks++;if(n===file.size) sent=performance.now()}})
    result.uploadTotalMs=ms(start)
    result.finishMs=ms(sent)
    result.blocks=blocks
    assert.equal(blocks,Math.ceil(file.size/BLOCK))
    assert.equal(signed.card.params,params)
    assert.equal(signed.card.commitment,commitment)
    result.signed=signed
    const checkCard=async()=>{
      const card=await get('/card/'+commitment)
      assert.deepEqual(card,signed)
      await verifyCard(card,machine)
      const state=await get('/status')
      assert.equal(state.calls24h[commitment],0)
      assert.deepEqual(state.loaded,[])
      assert.deepEqual(state.models,[commitment])
    }
    await checkCard()
    await save()
    console.log(ram,'GiB: encrypted transfer, trial and card OK',result.uploadTotalMs,'ms')
    const question=async(stream=true)=>{
      const before=performance.now()
      let first
      const body={model:commitment,messages:[{role:'user',content:'用中文详细介绍太阳系的八大行星，每个行星写一段。'}],
        temperature:0,max_tokens:128,stream}
      const r=await chat(base,body,{machine,commitment,onDelta:()=>{first??=ms(before)}})
      const total=ms(before)
      assert.ok(r.text.trim() && (!stream || first!==undefined))
      await assert.rejects(verifyReceipt(r.receipt,{machine,commitment,body,text:r.text+'!'}))
      return {firstMs:first,totalMs:total,finish:r.finishReason,receipt:r.receipt}
    }
    result.cold=await question()
    result.hot=[await question(),await question(),await question()]
    result.json=await question(false)
    assert.equal((await get('/status')).calls24h[commitment],5)
    result.beforeRestart=await cgroup()
    await save()
    start=performance.now()
    compose('restart','machine')
    await ready()
    result.restartToHealthMs=ms(start)
    assert.notEqual((await get('/status')).uploadEpoch,status.uploadEpoch)
    assert.deepEqual(await attest(base,policy),peer)
    await checkCard()
    result.recovered=await question()
    assert.equal((await get('/status')).calls24h[commitment],1)
    result.afterRestart=await cgroup()
    result.peakMiB=round(Math.max(result.beforeRestart.peakBytes,result.afterRestart.peakBytes)/2**20)
    const logs=docker(['logs',cid]).split('\n').filter(s=>s.startsWith('{"predicted_n"')).map(s=>JSON.parse(s))
    result.timings=logs
    await save()
    const rows=[result.cold,...result.hot,result.json,result.recovered]
    assert.equal(logs.length,rows.length)
    rows.forEach((r,i)=>{
      const {predicted_n:n,predicted_ms:t}=logs[i]
      assert.ok(n>0 && n<=128 && t>0)
      Object.assign(r,{tokens:n,decodeTPS:round(n*1000/t),endToEndTPS:round(n*1000/r.totalMs)})
    })
    result.passed=true
    await save()
    console.log(JSON.stringify({ram,peakMiB:result.peakMiB,first:rows.map(r=>r.firstMs),decode:rows.map(r=>r.decodeTPS)}))
  } catch(e) {
    if (started) compose('logs','--tail','20','machine').split('\n').forEach(s=>console.error(s))
    throw e
  } finally {
    // 只回收本轮带随机工程名的容器和网络，保留加密卷。
    if (started) compose('down','--timeout','10')
  }
}
