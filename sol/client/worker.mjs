import {bytes} from './codec.mjs'
import {load} from './wasm.mjs'
const node=typeof process!=='undefined'&&!!process.versions?.node
const threads=node?await import('node:worker_threads'):null
const port=node?threads.parentPort:self
const size=196608

// 在独立实例里处理 Merkle 树的批量哈希。缓冲只传批量哈希输入和输出，不共享证明器线性内存。
async function helper(shared){
  const flag=new Int32Array(shared,0,4),buf=new Uint8Array(shared,16)
  try{
    const w=await load()
    Atomics.store(flag,0,0)
    Atomics.notify(flag,0)
    for(;;){
      while(Atomics.load(flag,0)===0)Atomics.wait(flag,0,0)
      const n=flag[1],count=flag[2]
      const p=w.buffer(n+32*count)
      const data=new Uint8Array(w.memory.buffer,p,n+32*count)
      data.set(buf.subarray(0,n))
      if(!w.hashes(n,count))throw Error()
      buf.set(data.subarray(n))
      Atomics.store(flag,0,0)
      Atomics.notify(flag,0)
    }
  }catch{
    Atomics.store(flag,0,-1)
    Atomics.notify(flag,0)
  }
}
function parallel(){
  const WorkerClass=node?threads.Worker:Worker
  const shared=new SharedArrayBuffer(size+16),flag=new Int32Array(shared,0,4),buf=new Uint8Array(shared,16)
  const worker=new WorkerClass(new URL('./worker.mjs',import.meta.url),{type:'module',execArgv:[]})
  flag[0]=2
  worker.postMessage({shared})
  let active=true
  const stop=()=>{if(active)worker.terminate();active=false}
  if(node)worker.on('error',stop)
  else worker.onerror=stop
  const wait=state=>{
    if(Atomics.load(flag,0)===state)Atomics.wait(flag,0,state,1000)
    if(Atomics.load(flag,0)!==0)stop()
    return active
  }
  const env={
    start(p,n,count){
      if(!active||n+count*32>size||!wait(2))return 0
      buf.set(new Uint8Array(env.w.memory.buffer,p,n))
      flag[1]=n
      flag[2]=count
      Atomics.store(flag,0,1)
      Atomics.notify(flag,0)
      return 1
    },
    finish(p,n){
      if(!wait(1))return 0
      new Uint8Array(env.w.memory.buffer,p,n).set(buf.subarray(0,n))
      return 1
    }
  }
  return {stop,env}
}
async function run({day,data,leaves,shared}){
  if(shared)return helper(shared)
  let pool
  try{
    if(!day&&typeof SharedArrayBuffer==='function'&&(node||globalThis.crossOriginIsolated)){
      try{pool=parallel()}catch{}
    }
    const w=await load(n=>port.postMessage({stage:n}),pool?.env)
    if(pool)pool.env.w=w
    const p=w.leaves(leaves.length)
    if(!p)throw Error()
    const buf=new Uint8Array(w.memory.buffer,p,32*leaves.length)
    for(let i=0;i<leaves.length;i++)buf.set(bytes(leaves[i],32),32*i)
    const ptr=w.input()
    crypto.getRandomValues(new Uint8Array(w.memory.buffer,ptr,32))
    new BigUint64Array(w.memory.buffer,ptr+32,data.length).set(data)
    data.fill(0n)
    if(!w.paths(+day))throw Error()
    const len=w.run(+day)
    if(!len||len>(day?size:116320))throw Error()
    const result=new Uint8Array(w.memory.buffer,w.output(),len).slice()
    port.postMessage({data:result},[result.buffer])
  }catch{port.postMessage({error:'PROVER'})}
  finally{pool?.stop()}
}
if(node)port.on('message',run)
else port.onmessage=e=>run(e.data)