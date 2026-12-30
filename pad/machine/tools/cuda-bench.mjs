// 只在本机使用私有首模和原生计时字段。生产代理不转发这些字段。
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { detectRuntime } from '../inference.mjs'

const dir = resolve('.cache/cuda'), binary = dir+'/llama-server'
process.env.LD_LIBRARY_PATH = dir
const model = resolve('../../models/SeloraX1.0/weights/selorax-1.0.gguf')
const smi = spawn('nvidia-smi',['--id=0','--query-gpu=memory.used','--format=csv,noheader,nounits','-lms','100'])
const samples = []
smi.stdout.setEncoding('utf8')
let buffer = ''
smi.stdout.on('data',chunk=>{
  const lines = (buffer+chunk).split('\n')
  buffer = lines.pop()
  for (const line of lines) if (Number(line)>0) samples.push(Number(line))
})
const key = randomBytes(32).toString('hex'), alias = randomUUID()
const url = 'http://127.0.0.1:41249/v1/'
const options = {headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},redirect:'error'}
let server,exited,log=''
try {
  const name = execFileSync('nvidia-smi',['--id=0','--query-gpu=name,driver_version,memory.total','--format=csv,noheader'],{encoding:'utf8'}).trim()
  assert(name.includes('4070 Ti'))
  const runtime = await detectRuntime({binary,mode:'cuda'})
  assert.equal(runtime.device,'cuda')
  await delay(400)
  const baseline = samples.at(-1)
  assert(baseline)
  const args = ['--verbosity','4','--log-colors','off','--model',model,'--alias',alias,'--device','CUDA0','-ngl','all','--split-mode','none','--fit','off',
    '--host','127.0.0.1','--port','41249','--threads','2','--threads-batch','2','--threads-http','2',
    '--parallel','1','--ctx-size','2048','-b','128','-ub','128','--cache-ram','0',
    '--no-cache-prompt','--no-slots','--no-webui','--no-agent','--no-jinja','--chat-template','chatml']
  const start = performance.now()
  server = spawn(binary,args,{stdio:['ignore','pipe','pipe'],env:{LD_LIBRARY_PATH:dir,PATH:process.env.PATH,
    LLAMA_API_KEY:key,OMP_NUM_THREADS:'2',CUDA_CACHE_DISABLE:'1'}})
  exited = once(server,'exit')
  for (const out of [server.stdout,server.stderr]) out.on('data',b=>{log=(log+b).slice(-262144)})
  const signal = AbortSignal.timeout(90000)
  for (;;) {
    signal.throwIfAborted()
    if (server.exitCode !== null || server.signalCode) throw Error('CUDA server startup failed.')
    const r = await fetch(url+'models',{...options,signal}).catch(()=>null)
    if (r?.ok) {
      assert.equal((await r.json()).data[0].id,alias)
      break
    }
    await r?.body?.cancel()
    await delay(100)
  }
  const loadMs = performance.now()-start, loaded = samples.at(-1), runs=[]
  for (let i=0;i<3;i++) {
    const t = performance.now()
    const r = await fetch(url+'chat/completions',{...options,method:'POST',signal,
      body:JSON.stringify({model:alias,messages:[{role:'user',content:'用中文写一篇五百字的科普短文，解释水循环的各个环节。'}],
        max_tokens:128,temperature:0,stream:false})})
    const {usage,timings,choices} = await r.json()
    assert(r.ok && choices[0].message.content && usage.completion_tokens===timings.predicted_n)
    runs.push({tokens:usage.completion_tokens,tps:timings.predicted_per_second,ms:timings.predicted_ms,
      endToEndTps:usage.completion_tokens*1000/(performance.now()-t)})
  }
  console.log({runs,baseline,loaded,peak:Math.max(...samples)})
  const layers = log.match(/offloaded\s+(\d+)\/(\d+) layers to GPU/)
  assert(layers && layers[1]===layers[2] && Number(layers[1])>0)
  assert(loaded-baseline>800)
  const peak = Math.max(...samples)
  const result = {name,device:runtime.device,loadMs,layers:layers?.[0],baseline,loaded,peak,deltaMiB:peak-baseline,
    samples:samples.length,buffers:log.split('\n').filter(l=>/CUDA0.*buffer size/.test(l)),runs}
  await writeFile('.cache/cuda-bench.json',JSON.stringify(result,null,2))
  console.log(result)
} catch(e) {
  console.error(log.split('\n').filter(l=>/CUDA|layers|offload|error|invalid argument/.test(l) && !l.includes(key)).slice(-18))
  throw e
} finally {
  smi.kill()
  if (server?.pid) {server.kill('SIGKILL');await exited}
}
