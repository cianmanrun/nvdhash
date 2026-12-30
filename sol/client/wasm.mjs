import {bytes} from './codec.mjs'
const node=typeof process!=='undefined'&&!!process.versions?.node
export async function load(stage=()=>{},env={}){
  const url=new URL('./prover.wasm',import.meta.url)
  const code=node?await (await import('node:fs/promises')).readFile(url):await (await fetch(url)).arrayBuffer()
  return (await WebAssembly.instantiate(code,{env:{stage,start:()=>0,finish:()=>0,...env}})).instance.exports
}
let verifier
const size=x=>typeof x==='string'&&x.length<=295410?(x.length-(x.startsWith('0x')?2:0))/2:x instanceof Uint8Array?x.byteLength:0
async function check(day,proof,publicInputs){
  try{
    const m=day?104:328,n=size(proof)
    // 定长头和行之外，剩余部分只能是完整的多路径摘要。
    const base=day?83896:59832
    if(size(publicInputs)!==m||n<base||n>(day?147704:115992)||(n-base)%32!==0)return false
    const pv=bytes(publicInputs,m),p=bytes(proof,n)
    const w=await (verifier??=load())
    const ptr=w.buffer(m+n)
    if(!ptr)return false
    const view=new Uint8Array(w.memory.buffer,ptr,m+n)
    view.set(pv)
    view.set(p,m)
    return w.verify(+day)===1
  }catch{
    return false
  }
}
export const verify=(proof,publicInputs)=>check(false,proof,publicInputs)
export const verifyDay=(proof,publicInputs)=>check(true,proof,publicInputs)
