import {merkle,unpack} from './hash.mjs'
const node=typeof process!=='undefined'&&!!process.versions?.node
const port=node?(await import('node:worker_threads')).parentPort:self
async function run({data,leaves}){
  try{
    // 大树重建也留在 Worker，避免阻塞交互。
    for(const off of [24,118])if(!data[off]){
      const path=merkle(leaves,Number(data[off+1])).path.flatMap(unpack)
      data.set(path,off+8)
    }
    const url=new URL('./prover.wasm',import.meta.url)
    const code=node?await (await import('node:fs/promises')).readFile(url):await (await fetch(url)).arrayBuffer()
    const {instance:{exports:w}}=await WebAssembly.instantiate(code,{env:{stage:n=>port.postMessage({stage:n})}})
    const ptr=w.input()
    crypto.getRandomValues(new Uint8Array(w.memory.buffer,ptr,32))
    new BigUint64Array(w.memory.buffer,ptr+32,data.length).set(data)
    data.fill(0n)
    const size=w.run()
    if(!size||size>116320)throw Error()
    const result=new Uint8Array(w.memory.buffer,w.output(),size).slice()
    port.postMessage({data:result},[result.buffer])
  }catch{port.postMessage({error:'WASM 加载失败或证明未通过自检'})}
}
if(node)port.on('message',run)
else port.onmessage=e=>run(e.data)
