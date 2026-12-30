import { createCounter } from '../vendor/tensor-counter.js'
self.onmessage = async ({data:file}) => {
  try {
    const counter=createCounter(file.size)
    const chunk=4*1024*1024
    for(let start=0;start<file.size;start+=chunk){
      const bytes=new Uint8Array(await file.slice(start,start+chunk).arrayBuffer())
      counter.push(bytes)
      self.postMessage({received:start+bytes.length})
    }
    self.postMessage({result:counter.finish()})
  } catch (e) {
    self.postMessage({error:e.code==='INVALID_GGUF'?e.message:'Failed to read the entire model.'})
  }
}
