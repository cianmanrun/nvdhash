import { Fault } from '../../server/common.mjs'

const confirmed={commitment:'confirmed'}
const interval=3200
const unavailable=()=>new Fault('RPC_UNAVAILABLE','The transaction submission could not be verified.',503)
const terminal=s=>s==='confirmed' || s==='finalized'

// 三笔每轮各发一次，仍留在 Helius 每 1,050 ms 放行一笔的额度内。
export function rebroadcast({rpc,signal}) {
  const jobs=new Map()
  function stop(signature) {
    clearTimeout(jobs.get(signature)?.timer)
    jobs.delete(signature)
  }
  signal?.addEventListener('abort',()=>{for(const key of jobs.keys()) stop(key)},{once:true})
  async function submit({signature,blockhash,valid},tx,prepare,canRepeat) {
    signal?.throwIfAborted()
    const previous=jobs.get(signature)
    if(previous) {
      if(!previous.accepted) throw unavailable()
      return {signature}
    }
    if(jobs.size>=3) throw new Fault('BUSY','The transaction relay is at capacity.',503)
    const job={start:Date.now()}
    jobs.set(signature,job)
    const active=()=>jobs.get(signature)===job
    async function send() {
      if(!active() || await rpc.broadcast(tx,active)!==signature) throw unavailable()
      job.accepted=true
    }
    async function repeat() {
      try {
        const {value}=await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:false}])
        if(!active()) return
        if(!Array.isArray(value) || value.length!==1) throw unavailable()
        if(terminal(value[0]?.confirmationStatus)) return stop(signature)
        if(valid) {
          const height=Number(await rpc('getBlockHeight',[confirmed]))
          if(!Number.isSafeInteger(height) || height<=0) throw unavailable()
          if(height>valid) return active() && stop(signature)
        } else {
          const check=await rpc('isBlockhashValid',[blockhash,confirmed])
          if(check?.value===false) return active() && stop(signature)
          if(check?.value!==true) throw unavailable()
        }
        if(!active()) return
        if(canRepeat && !await canRepeat()) return active() && stop(signature)
        await send()
      } catch {
        // RPC 暂时不可用时保留原签名，下一轮先重新查状态和有效期。
      }
      schedule()
    }
    function schedule() {
      // 按首发时刻对齐。上一轮未结束的时间片直接跳过，避免补发挤占队列。
      const delay=interval-(Date.now()-job.start)%interval
      if(active()) job.timer=setTimeout(repeat,delay).unref()
    }
    let ready=false
    try {
      ready=await prepare()
      if(ready) await send()
    } catch(e) {
      if(active()) {
        if(ready && ['TIMEOUT','RPC_UNAVAILABLE'].includes(e.code)) schedule()
        else stop(signature)
      }
      throw e
    }
    schedule()
    return {signature}
  }
  return {submit,stop,has:signature=>jobs.has(signature),full:()=>jobs.size>=3}
}
