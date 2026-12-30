import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname, basename } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { identity } from '../identity.mjs'
import { vmKeys } from '../vm-identity.mjs'
import { configfsQuote, quoteServer, socketQuote, tsm } from '../vm-tsm.mjs'
import { checkMode, gpuBundles, gpuMode, collectGpu } from '../vm-gpu.mjs'
import { startupChecks } from '../server.mjs'
import { authentic, unbase58 } from '../client/wire.js'
import { simulator } from '../tools/simulator.mjs'
import { verify } from '../client/verify.js'

const linux = {skip:process.platform !== 'linux' && 'Requires POSIX file ownership and Unix sockets.'}
const nonce = () => randomBytes(32).toString('hex')
const fixture = new URL('../.cache/dstack/dstack-0.6.9/sdk/simulator/attestation.bin',import.meta.url)
async function temp(t) {
  const dir = await fs.mkdtempDisposable(join(process.platform==='linux'?'/tmp':import.meta.dirname,'selora-vm-'))
  t.after(()=>dir.remove())
  return dir.path
}

// 用真实临时文件模拟 configfs 的自动属性、写入后生成 quote 和 rmdir 行为。
async function reports(t) {
  const root = await temp(t), seen = new Set()
  const {mkdir,writeFile,rmdir,readFile,unlink} = fs
  const state = {root,seen,busy:0,peak:0,change:()=>{},slow:0}
  const original = await readFile(fixture)
  assert.equal(createHash('sha256').update(original).digest('hex'),
    '555709d537b1bb518f4d4584ec3639c9de96d8383f58542c5868078807babff2')
  t.mock.method(fs,'mkdir',async (dir,options)=>{
    await mkdir(dir,options)
    if (dirname(dir)!==root || !basename(dir).startsWith('selora-')) return
    assert.ok(!seen.has(dir))
    seen.add(dir)
    state.peak = Math.max(state.peak,++state.busy)
    await writeFile(join(dir,'generation'),'0\n')
  })
  t.mock.method(fs,'writeFile',async (path,data,options)=>{
    await writeFile(path,data,options)
    const d = dirname(path)
    if (!seen.has(d) || basename(path)!=='inblob') return
    if (state.slow) await delay(state.slow)
    assert.equal((await readFile(path)).length,64)
    const q = Buffer.concat([original.subarray(4,4944),Buffer.alloc(307)])
    data.copy(q,568)
    state.change(q)
    await writeFile(join(d,'outblob'),q)
    await writeFile(join(d,'generation'),state.generation ?? '1\n')
  })
  t.mock.method(fs,'rmdir',async path=>{
    if (seen.has(path)) {
      for (const f of await fs.readdir(path)) await unlink(join(path,f))
      state.busy--
    }
    return rmdir(path)
  })
  return state
}

test('VM routing rejects unknown platforms, simulation, CUDA mismatch and production path overrides',async()=>{
  for (const platform of ['',null,'vm','TDX']) await assert.rejects(identity({MACHINE_PLATFORM:platform}),/platform/)
  const env = {MACHINE_PLATFORM:'tdx-vm',SELORA_TSM_DIR:'test'}
  assert.throws(()=>tsm({...env,NODE_ENV:'production'}),/overridden/)
  await assert.rejects(identity({...env,SELORA_SIM_SOCKET:'test'}),/configuration/)
  await assert.rejects(identity({...env,INFERENCE_DEVICE:'cuda'}),/configuration/)
  await assert.rejects(identity({...env,NODE_ENV:'production'}),/configuration/)
  await assert.rejects(identity({...env,NODE_ENV:'production',INFERENCE_DEVICE:'cuda',SELORA_GPU_ATTEST:'1'}),/overridden/)
})

test('VM keys persist on a private volume and sign with Ed25519',linux,async t=>{
  const dir = await temp(t), home = join(dir,'.vm-keys')
  const a = await vmKeys(dir), b = await vmKeys(dir), message = randomBytes(64)
  assert.equal(a.machine,b.machine)
  assert.equal(a.box,b.box)
  assert.equal(a.privateBox.asymmetricKeyType,'x25519')
  assert.deepEqual(a.seal,b.seal)
  assert.equal(a.seal.length,32)
  assert.ok(await authentic(a.machine,message,b.sign(message)))
  assert.equal((await fs.stat(home)).mode & 0o777,0o700)
  assert.deepEqual((await fs.readdir(home)).sort(),['seal','sign','upload'])
  for (const role of await fs.readdir(home))
    assert.equal((await fs.stat(join(home,role))).mode & 0o777,0o600)
})

test('VM key loss, byte damage, unsafe permissions, symlinks and old data cannot rotate identity',linux,async t=>{
  for (const change of ['sign','upload','seal','bit','mode','folder','symlink','marker','missing','old']) {
    const dir = await temp(t), home = join(dir,'.vm-keys'), file=join(home,'seal')
    if (change==='old') await fs.mkdir(join(dir,nonce()))
    else await vmKeys(dir)
    switch (change) {
      case 'old': break
      case 'bit': {
        const bytes = await fs.readFile(file)
        bytes[0] ^= 1
        await fs.writeFile(file,bytes)
        break
      }
      case 'mode': await fs.chmod(file,0o644); break
      case 'folder': await fs.chmod(home,0o755); break
      case 'symlink': await fs.rename(file,file+'-test'); await fs.symlink(file+'-test',file); break
      case 'marker': await fs.unlink(join(dir,'.vm-identity')); break
      case 'missing': await fs.rename(home,home+'-test'); break
      default: await fs.unlink(join(home,change))
    }
    const before = await fs.readdir(dir,{recursive:true})
    await assert.rejects(vmKeys(dir),/identity/)
    assert.deepEqual(await fs.readdir(dir,{recursive:true}),before)
  }
})

test('TSM serializes writes, strips only zero padding and rejects races, wrong headers and report data',async t=>{
  const state = await reports(t), data = randomBytes(64)
  const get = () => configfsQuote(state.root,data)
  const [q,r] = await Promise.all([get(),get()])
  assert.equal(q.length,4940)
  assert.deepEqual(q,r)
  assert.deepEqual(q.subarray(568,632),data)
  assert.equal(state.peak,1)
  assert.equal(state.seen.size,2)
  for (const g of ['0','2','not a number']) {
    state.generation = g
    await assert.rejects(get())
  }
  state.generation = '1'
  for (const offset of [0,2,4,168,568,631,635,4940]) {
    state.change = q=>{q[offset]^=1}
    await assert.rejects(get(),/TDX/)
  }
  assert.deepEqual(await fs.readdir(state.root),[])
  await assert.rejects(configfsQuote(state.root,randomBytes(63)))
})

test('TSM timeout retains the serialization lock through cleanup',async t=>{
  const state = await reports(t), data = randomBytes(64)
  state.slow = 100
  await assert.rejects(configfsQuote(state.root,data,30),/timed out/)
  state.slow = 0
  await configfsQuote(state.root,data)
  assert.equal(state.peak,1)
  assert.deepEqual(await fs.readdir(state.root),[])
})

test('dedicated quote socket validates lengths, echo and generation',linux,async t=>{
  const state = await reports(t), path = join(state.root,'quote.sock')
  const service = quoteServer(state.root).listen(path)
  await once(service,'listening')
  t.after(()=>service.close())
  const data = randomBytes(64)
  assert.deepEqual((await socketQuote(path,data)).subarray(568,632),data)
  state.generation = '2'
  await assert.rejects(socketQuote(path,data))
  await assert.rejects(socketQuote(path,randomBytes(65)))
  state.generation = '1'
  state.change = q=>q[568]^=1
  await assert.rejects(socketQuote(path,data))
})

test('VM identity uses fresh TSM requests and binds both public keys to each nonce',linux,async t=>{
  const data = await temp(t), state = await reports(t)
  const env = {MACHINE_PLATFORM:'tdx-vm',DATA_DIR:data,SELORA_TSM_DIR:state.root}
  const id = await identity(env), again = await identity(env)
  assert.equal(id.machine,again.machine)
  assert.equal(id.box,again.box)
  await assert.rejects(id.attest('abc'))
  const a = nonce(), b = nonce()
  const jobs = [id.attest(a),id.attest(b)]
  await assert.rejects(id.attest(nonce()),/busy/)
  const proofs = await Promise.all(jobs)
  for (const [i,n] of [a,b].entries()) {
    const report = createHash('sha512').update('selora/machine/attest/v1\0').update(unbase58(id.machine))
      .update(id.box,'hex').update(n,'hex').digest('hex')
    const proof = proofs[i]
    assert.deepEqual(proof,{machine:id.machine,box:id.box,request_nonce:n,report_data:report,
      simulator:false,event_log:[],platform:'tdx-vm',intel_quote:proof.intel_quote})
    assert.equal(proof.intel_quote.slice(1136,1264),report)
  }
  assert.equal(state.seen.size,4)
})

test('GPU modes require exact output and only successful single-GPU JSON is wrapped',()=>{
  assert.ok(checkMode('CC status: ON\n','DevTools Mode: OFF\n'))
  for (const cc of ['','CC status: OFF','CC status: ON\nCC status: OFF','CC status: ON (DevTools)'])
    assert.throws(()=>checkMode(cc,'DevTools Mode: OFF'))
  for (const dev of ['','DevTools Mode: ON','DevTools Mode: N/A','DevTools Mode: OFF\nerror'])
    assert.throws(()=>checkMode('CC status: ON',dev))
  for (const row of [null,{}, {result_code:1,evidences:[{}]}, {result_code:0,evidences:[]},
    {result_code:'0',evidences:[{}]}, {result_code:0,evidences:[{},{}]}])
    assert.throws(()=>gpuBundles(JSON.stringify(row)))
})

test('VM startup checks query CC via nvidia-smi and refuse failed or stale nvattest collection',linux,async t=>{
  const dir = await temp(t), state = await reports(t), old = process.env.PATH
  const executable = (name,script) => fs.writeFile(join(dir,name),'#!/bin/sh\n'+script+'\n',{mode:0o700})
  t.after(()=>{process.env.PATH=old})
  process.env.PATH = dir
  const hw = async dev => executable('nvidia-smi',[
    'case "$*" in',
    '"--query-gpu=name --format=csv,noheader") echo "NVIDIA H100 80GB HBM3" ;;',
    '"conf-compute -f") echo "CC status: ON" ;;',
    '"conf-compute -d") echo "DevTools Mode: '+dev+'" ;;',
    '*) exit 1 ;; esac'
  ].join('\n'))
  const env = {MACHINE_PLATFORM:'tdx-vm',SELORA_TSM_DIR:state.root,SELORA_GPU_ATTEST:'1',INFERENCE_DEVICE:'cuda'}
  const io = {totalmem:()=>16*2**30,statfs:async()=>({type:0x01021994,bsize:4096,blocks:2**22}),
    readFile:async path=>({'/proc/swaps':'Filename Type Size Used Priority\n',
      '/proc/self/limits':'Max core file size 0 0 bytes\n','/sys/fs/cgroup/memory.max':String(8*2**30)})[path]}
  await hw('OFF')
  assert.deepEqual(await startupChecks(8*2**30,io,env),[])
  await hw('ON')
  await assert.rejects(gpuMode(),/DevTools/)
  state.generation='2'
  assert.deepEqual((await startupChecks(8*2**30,io,env)).map(x=>x.check),['configfs_tsm','h100_cc_on_devtools_off'])
  await assert.rejects(identity({...env,DATA_DIR:dir}),/DevTools/)
  const n=nonce()
  await executable('nvattest','echo "private-test-error" >&2; exit 1')
  await assert.rejects(collectGpu(n),/unavailable or invalid/)
  await executable('nvattest','[ "$*" = "collect-evidence --device gpu --nonce '+n+' --format json" ] || exit 1\necho \'{"result_code":0,"evidences":[{"nonce":"old"}]}\'')
  await assert.rejects(collectGpu(n),/GPU attestation is invalid/)
})

test('read-only probe produces bounded fixture files, reports missing CLI and refuses to reuse output',linux,async t=>{
  const root = await temp(t), bin = join(root,'bin'), tsm = join(root,'tsm')
  await fs.mkdir(bin)
  await fs.mkdir(tsm)
  for (const tool of ['mkdir','tee','date','timeout','mv','python3','ls'])
    await fs.symlink('/usr/bin/'+tool,join(bin,tool))
  const script = await fs.readFile(new URL('../tools/vm-probe.sh',import.meta.url),'utf8')
  const probe = join(root,'probe.sh')
  // 只在测试副本模拟内核的自动文件。PATH 中不放真实 GPU、Docker 或联网工具。
  const q = (await fs.readFile(fixture)).subarray(4,4944)
  await fs.writeFile(join(root,'q'),q)
  await fs.writeFile(probe,script.replaceAll('/sys/kernel/config/tsm/report',tsm)
    .replace('d.mkdir()', "d.mkdir()\n(d/'generation').write_text('0')")
    .replace("    with (d/'outblob')", [
      "    q = bytearray(Path('../q').read_bytes())",
      "    q[568:632] = (d/'inblob').read_bytes()",
      "    (d/'generation').write_text('1')",
      "    (d/'outblob').write_bytes(q + bytes(307))",
      "    with (d/'outblob')"
    ].join('\n'))
    .replace('    d.rmdir()', '    for f in d.iterdir(): f.unlink()\n    d.rmdir()'))
  const run = name=>promisify(execFile)('/bin/bash',[probe,name],{cwd:root,env:{PATH:bin},timeout:10000})
  const first = await run('first')
  assert.match(first.stdout,/MISSING nvattest/)
  assert.match(first.stdout,/PUBLIC INBOUND UNKNOWN/)
  await assert.rejects(run('first'))
  await fs.writeFile(join(bin,'nvattest'),[
    '#!/bin/sh','if [ "$1" = version ]; then echo 1; exit; fi',
    '[ "$1 $2 $3 $4 $6 $7" = "collect-evidence --device gpu --nonce --format json" ] || exit 1',
    'printf \'{"result_code":0,"evidences":[{"nonce":"%s"}]}\\n\' "$5"'
  ].join('\n'),{mode:0o700})
  await run('second')
  const data = Buffer.from(Array.from({length:64},(_,i)=>i))
  const hex = await fs.readFile(join(root,'second','quote.hex'),'utf8')
  data.copy(q,568)
  assert.equal(hex,q.toString('hex')+'\n')
  const gpu = JSON.parse(await fs.readFile(join(root,'second','gpu.json'),'utf8'))
  assert.equal(gpu.evidences[0].nonce,data.subarray(0,32).toString('hex'))
  assert.deepEqual(await fs.readdir(tsm),[])
  assert.equal((await fs.stat(join(root,'second'))).mode & 0o777,0o700)
})

test('default and explicit dstack serialize identical evidence for identical guest bytes',linux,async t=>{
  const {env,policy,close} = await simulator()
  t.after(close)
  // 模拟器每次会重签。对完全相同的请求只复用第一次的 Attest 回包，GetKey 始终直通。
  let first,reply
  const socket = join(await temp(t),'guest.sock')
  const proxy = createServer(async (req,res)=>{
    const body = []
    for await (const chunk of req) body.push(chunk)
    const data = Buffer.concat(body)
    const attest = req.url === '/v1/Attest'
    if (attest && first) {
      assert.deepEqual(data,first)
      return res.end(reply)
    }
    request({socketPath:env.SELORA_SIM_SOCKET,path:req.url,method:req.method,
      headers:{'Content-Type':'application/json'}},async r=>{
      if (!attest) return r.pipe(res)
      const response = []
      for await (const chunk of r) response.push(chunk)
      first = data
      reply = Buffer.concat(response)
      res.end(reply)
    }).end(data)
  }).listen(socket)
  await once(proxy,'listening')
  t.after(()=>proxy.close())
  const config = {SELORA_SIM_SOCKET:socket}
  const a = await identity(config), b = await identity({...config,MACHINE_PLATFORM:'dstack'})
  const n = nonce(), proof = await a.attest(n), other = await b.attest(n)
  assert.equal(JSON.stringify(proof),JSON.stringify(other))
  assert.deepEqual(Object.keys(proof),['machine','box','request_nonce','report_data','simulator','intel_quote','event_log'])
  assert.equal(JSON.stringify(await verify(proof,n,policy)),
    JSON.stringify(await verify(other,n,{...policy,platform:'dstack'})))
  await assert.rejects(verify(proof,n,{platform:'tdx-vm',vmHash:nonce()}))
  await assert.rejects(verify({...proof,platform:'tdx-vm'},n,policy))
})
