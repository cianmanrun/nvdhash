import http from 'node:http'
import { totalmem } from 'node:os'
import { readFile, statfs } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { BLOCK, hashRE, unbase58 } from './client/wire.js'
import { createPool, cost, detectRuntime, maxModelBytes } from './inference.mjs'
import { createVault, requireThat } from './vault.mjs'
import { identity as machineIdentity } from './identity.mjs'

const GiB = 1024 ** 3
const json = (res,body) => {
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}
async function input(req,binary=false) {
  const max = binary ? BLOCK+28 : 32768
  requireThat(req.headers['content-type']?.split(';')[0] === (binary ? 'application/octet-stream' : 'application/json'),415,
    'unsupported_media_type','The request content type is unsupported.')
  const size = Number(req.headers['content-length'])
  requireThat(Number.isSafeInteger(size) && size > 0 && size <= max,413,'invalid_length','The request length is missing or invalid.')
  const data = Buffer.allocUnsafe(size)
  let p = 0
  for await (const b of req) {
    requireThat(p+b.length <= size)
    b.copy(data,p); p += b.length
  }
  requireThat(p === size)
  if (binary) return data
  try {
    const value = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  requireThat(false)
}
function rateLimit() {
  const ips = new Map()
  return (ip,kind) => {
    const minute = Math.floor(Date.now()/60000)
    if (ips.size >= 8192) for (const [k,r] of ips) if (r.minute !== minute) ips.delete(k)
    if (ips.get(ip)?.minute !== minute && ips.size < 8192) ips.set(ip,{minute,chat:0,start:0,attest:0,block:0,read:0})
    const row = ips.get(ip)
    requireThat(row && ++row[kind] <= {chat:20,start:12,attest:30,block:2400,read:180}[kind],
      429,'rate_limited','The request rate limit has been exceeded.')
  }
}
async function alias(mint,path) {
  if (!path) return
  try { unbase58(mint) } catch { return }
  const aliases = JSON.parse(await readFile(path,'utf8').catch(e=>{
    if (e.code === 'ENOENT') return '{}'
    throw e
  }))
  return Object.hasOwn(aliases,mint) && hashRE.test(aliases[mint]) ? aliases[mint] : undefined
}
export function backend(env) {
  const mode = env.INFERENCE_DEVICE ?? 'auto', cpu = mode === 'cpu'
  // 自动探测也要用带 CUDA 后端的程序。纯 CPU 镜像路径不会加载驱动。
  if (!env.LLAMA_SERVER && !cpu) env.LD_LIBRARY_PATH = '/opt/cuda:/opt/deps:/usr/local/nvidia/lib64'
  return {binary:env.LLAMA_SERVER || (cpu ? '/opt/llama/llama-server' : '/opt/cuda/llama-server'),mode,vramGiB:env.VRAM_GIB}
}
export function proofPolicy(env,device) {
  const expected = device === 'cuda' ? '1' : '0'
  const auto = (env.INFERENCE_DEVICE ?? 'auto') === 'auto'
  const flag = env.SELORA_GPU_ATTEST ?? (auto ? expected : '0')
  if (env.NODE_ENV === 'production' && flag !== expected)
    throw Error('The production inference and attestation policies disagree.')
  return {...env,INFERENCE_DEVICE:device,SELORA_GPU_ATTEST:flag}
}
export async function serve({identity,dir,binary,ram=8*GiB,aliases,host='127.0.0.1',port=41240,
    device='auto',vramGiB,diskBytes=100*GiB}) {
  const budget = ram-2*GiB, guard = rateLimit()
  const origin = process.env.CORS_ORIGIN || '*'
  if (origin !== '*' && (new URL(origin).origin !== origin || !origin.startsWith('https://')))
    throw Error('An HTTPS origin is required.')
  requireThat(Number.isSafeInteger(ram) && budget > cost(BLOCK))
  const runtime = await detectRuntime({binary,mode:device,vramGiB})
  const policy = proofPolicy(process.env,runtime.device)
  identity ??= await machineIdentity(policy.MACHINE_PLATFORM === 'tdx-vm' ? {...policy,DATA_DIR:dir} : policy)
  const limit = maxModelBytes(budget,runtime)
  const vault = await createVault({dir,identity,limit,diskBytes,trial:(...args)=>pool.trial(...args)})
  const pool = createPool({budget,runtime,binary,materialize:vault.materialize,sign:identity.sign})
  let incoming = 0, canceling = 0
  async function handle(req,res) {
    const {pathname:path,searchParams:q} = new URL(req.url,'http://localhost')
    const get = req.method === 'GET', post = req.method === 'POST', ip = req.socket.remoteAddress
    res.setHeader('Access-Control-Allow-Origin',origin)
    res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization')
    res.setHeader('Access-Control-Expose-Headers','X-Selora-Receipt')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cache-Control','no-store')
    if (req.method === 'OPTIONS') { res.statusCode=204; return res.end() }
    const block = path.match(/^\/upload\/([a-f0-9]{64})\/(resume|cancel|finish|0|[1-9]\d{0,3})$/)
    guard(ip,block ? 'block' : path === '/upload/start' ? 'start' : path === '/v1/chat/completions' ? 'chat' :
      path === '/attestation' ? 'attest' : 'read')
    if (get && path === '/health') return json(res,{ok:true})
    if (get && path === '/attestation') {
      const nonce = q.get('nonce')
      requireThat(q.getAll('nonce').length === 1 && hashRE.test(nonce))
      return json(res,await identity.attest(nonce))
    }
    if (get && path === '/status') return json(res,{
      machine:identity.machine,...pool.status(vault.models.keys()),uptime:Math.floor(process.uptime()),
      models:[...vault.models.keys()],uploadEpoch:vault.uploadEpoch,disk:{reserved:vault.reserved(),limit:diskBytes},
      memory:{total:ram,budget,rss:process.memoryUsage.rss()},maxBytes:await vault.capacity()
    })
    if (get && path === '/v1/models') {
      const data = Array.from(vault.models,([id,r])=>({id,object:'model',created:r.result.card.at,owned_by:r.m.owner}))
      return json(res,{object:'list',data})
    }
    if (get && /^\/card\/[a-f0-9]{64}$/.test(path)) {
      const item = vault.models.get(path.slice(6))
      if (item) { const {card,signature} = item.result; return json(res,{card,signature}) }
    }
    if (post && (block || path === '/upload/start')) {
      if (block?.[2] === 'cancel') {
        // 四个上传都在试载时也必须留出取消通道。
        requireThat(canceling < 4,429,'busy','Too many cancellations are in progress.')
        canceling++
        try { return json(res,await vault.upload(block[1],'cancel',await input(req))) }
        finally { canceling-- }
      }
      requireThat(incoming < 4,429,'busy','Too many upload requests are in progress.')
      incoming++
      try {
        const body = await input(req,!!block && block[2] !== 'resume')
        const numbered = block && /^\d+$/.test(block[2])
        const window = numbered && q.get('window') === '2' ? new AbortController() : null
        if (window) {
          if (res.destroyed) return
          res.once('close',()=>window.abort())
        }
        const reply = await vault.upload(block?.[1],block?.[2],body,window?.signal)
        return json(res,numbered && incoming <= 2 ? {...reply,uploadWindow:2} : reply)
      } finally { incoming-- }
    }
    if (post && path === '/v1/chat/completions') {
      const body = await input(req)
      requireThat(typeof body.model === 'string')
      const id = hashRE.test(body.model) ? body.model : await alias(body.model,aliases)
      const row = vault.models.get(id)
      requireThat(row,404,'unknown_model','The requested model is unavailable.')
      return pool.chat(req,res,body,id,row.m.size)
    }
    requireThat(false,404,'not_found','The requested resource is unavailable.')
  }
  const server = http.createServer({requestTimeout:60000,headersTimeout:10000},(req,res)=>{
    handle(req,res).catch(e=>{
      if (res.headersSent || res.destroyed) return res.destroy()
      const status = e.code === 'INVALID_GGUF' ? 422 : e.status
      res.statusCode = status || 500
      const error = status ? {code:e.code,message:e.message,...e.duplicate} :
        {code:'internal_error',message:'The machine could not complete the request.'}
      json(res,{error})
    })
  })
  server.maxConnections = 128
  await new Promise((ok,no)=>server.once('error',no).listen(port,host,ok))
  const timer = setInterval(()=>vault.sweep().catch(()=>console.error('Upload cleanup failed.')),60000).unref()
  return {server,close:async()=>{clearInterval(timer);server.close(); server.closeAllConnections(); await pool.close()}}
}
// 对外只返回白名单项、计数或固定状态。不能转发路径、环境变量、挂载信息和异常文本。
export async function startupChecks(mem,io={readFile,statfs,totalmem},env=process.env) {
  const checks=[]
  function check(name,actual,required,comparison='=') {
    if (comparison==='>=' ? Number.isSafeInteger(actual) && actual>=required : actual===required) return
    checks.push({check:name,actual,required,comparison})
  }
  const number=n=>Number.isSafeInteger(n) && n>=0 ? n : 'unavailable'
  const text=async path=>{try {return (await io.readFile(path,'utf8')).trim()} catch {return ''}}
  const swaps=await text('/proc/swaps')
  const fs=await io.statfs('/dev/shm').catch(()=>null)
  const limits=await text('/proc/self/limits')
  const core=limits.match(/^Max core file size\s+(\d+|unlimited)\s+(\d+|unlimited)\s/m)
  const cgroup=await text('/sys/fs/cgroup/memory.max')
  const threshold=2*GiB+cost(BLOCK)+1
  check('configured_memory_bytes',number(mem),threshold,'>=')
  check('swap_devices',/^Filename\s/.test(swaps)?swaps.split('\n').length-1:'unavailable',0)
  check('shm_tmpfs',fs?fs.type===0x01021994:'unavailable',true)
  if (Number.isSafeInteger(mem) && mem>=threshold) {
    check('shm_bytes',number(fs?.blocks*fs?.bsize),mem-2*GiB,'>=')
    check('host_memory_bytes',number(io.totalmem()),mem-GiB,'>=')
    check('cgroup_memory_bytes',cgroup==='max'?'unlimited':number(cgroup?Number(cgroup):NaN),mem)
  }
  for (const [i,key] of ['core_soft_bytes','core_hard_bytes'].entries())
    check(key,core?.[i+1]==='unlimited'?'unlimited':number(Number(core?.[i+1])),0)
  if (env.MACHINE_PLATFORM === 'tdx-vm') {
    check('vm_cuda_policy',env.INFERENCE_DEVICE === 'cuda' && env.SELORA_GPU_ATTEST === '1' && !env.SELORA_SIM_SOCKET,true)
    const { tsm } = await import('./vm-tsm.mjs')
    const { gpuMode } = await import('./vm-gpu.mjs')
    try { await tsm(env)(Buffer.from(crypto.getRandomValues(new Uint8Array(64)))) }
    catch { check('configfs_tsm',false,true) }
    try { await gpuMode() }
    catch { check('h100_cc_on_devtools_off',false,true) }
  }
  return checks
}
export async function diagnosticServer(checks,host,port=41240) {
  const server=http.createServer({headersTimeout:3000,requestTimeout:5000},(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Connection','close')
    if (req.method!=='GET' || req.url!=='/health') {res.statusCode=404;return res.end()}
    res.statusCode=503
    json(res,{ok:false,error:{code:'startup_check_failed',checks}})
  })
  server.maxConnections=16
  await new Promise((ok,no)=>server.once('error',no).listen(port,host,ok))
  return server
}
async function start(env) {
  const mem=Number(env.MEMORY_GIB ?? 8)*GiB
  if (env.NODE_ENV==='production') {
    const failures=await startupChecks(mem,undefined,env)
    if (failures.length) {
      // 在打开 KMS、模型盘和推理后端之前停止，给网关留出一个可观测的重启窗口。
      const server=await diagnosticServer(failures,env.HOST || '127.0.0.1')
      process.exitCode=1
      setTimeout(()=>{server.close();server.closeAllConnections()},60000)
      return
    }
  }
  const {binary,mode,vramGiB} = backend(env)
  const app = await serve({dir:env.DATA_DIR || './data',binary,aliases:env.MINTS_FILE,ram:mem,
    host:env.HOST || '127.0.0.1',device:mode,vramGiB,diskBytes:Number(env.DISK_GIB ?? 100)*GiB})
  const stop = async()=>{await app.close();process.exit(0)}
  process.once('SIGINT',stop); process.once('SIGTERM',stop)
  process.send?.('ready')
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await start(process.env)
