import { setTimeout as wait } from 'node:timers/promises'
import { Fault } from '../../server/common.mjs'

const unavailable = () => new Fault('RPC_UNAVAILABLE', 'The Solana RPC endpoint is unavailable.', 503)
export const slippage = err => err?.InstructionError?.[1]?.Custom===6002
async function limitedJson(response,limit) {
  if (+response.headers.get('content-length')>limit) {
    await response.body.cancel()
    throw unavailable()
  }
  const parts=[]
  let size=0
  for await (const part of response.body) {
    size+=part.length
    if (size>limit) throw unavailable()
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts,size).toString())
}
export function reader(env, { signal, fetch = globalThis.fetch, rpc: upstream, clock = Date.now, sleep = wait }) {
  const url = env.RPC_URL, interval = url && /(^|\.)solana\.com$/i.test(new URL(url).hostname) ? 500 : 125
  const helius = url && /(^|\.)(helius-rpc\.com|helius\.xyz)$/i.test(new URL(url).hostname)
  let sendGate=Promise.resolve(), nextSend=0, sending=0, fees, validUntil=0
  let gate = Promise.resolve(), next = 0, queued = 0, count = 0, retries = 0
  const methods = Object.create(null)
  // 只记住节点签发过的高度，供浏览器组装的交易查验。每次取 blockhash 仍要现查。
  const heights=new Map()
  // 只串行放行，不等上一笔响应。计时器晚醒时按实际放行时间重新计算间距。
  async function take() {
    if (queued >= 96) throw unavailable()
    queued++
    const ticket = gate.then(async () => {
      signal.throwIfAborted()
      while (next > clock()) await sleep(next - clock(), undefined, { signal })
      next = clock() + interval
    })
    gate = ticket.catch(() => {})
    try { await ticket } finally { queued-- }
  }
  // 免费档的广播配额单独计。等发送窗口时仍可读取前一笔签名的状态。
  async function takeSend() {
    if (!helius) return take()
    if (sending>=4) throw unavailable()
    sending++
    const ticket=sendGate.then(async()=>{
      while (nextSend>clock()) await sleep(nextSend-clock(),undefined,{signal})
      await take()
      nextSend=clock()+1050
    })
    sendGate=ticket.catch(()=>{})
    try {await ticket} finally {sending--}
  }
  async function request(method,params,write=false,limit=0,active) {
    if (!(upstream || url)) throw unavailable()
    const quote=method==='getRecentPrioritizationFees'
    for (let attempt = 0; ; attempt++) {
      if (write) await takeSend()
      else await take()
      signal.throwIfAborted()
      if(active && !active()) throw unavailable()
      const controller=new AbortController(), abort=controller.signal
      const timeout=+env.RPC_TIMEOUT_MS || 9000
      const stop=()=>controller.abort(), timer=setTimeout(stop,quote?Math.min(timeout,2000):timeout)
      signal.addEventListener('abort',stop,{once:true})
      count++; methods[method] = (methods[method] || 0) + 1
      try {
        if (upstream) return await Promise.race([upstream(method,params,abort),new Promise((_,reject)=>{
          abort.addEventListener('abort',()=>reject(unavailable()),{once:true})
        })])
        const r = await fetch(url, { method: 'POST', redirect: 'error', signal: abort, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: count, method, params }) })
        if (!r.ok) {
          await r.body?.cancel()
          if (r.status === 429) next = Math.max(next, clock() + Math.max(500, (+r.headers.get('retry-after') || 0) * 1000))
          throw Object.assign(unavailable(), { permanent: r.status < 500 && ![408, 429].includes(r.status) })
        }
        const j = limit ? await limitedJson(r,limit) :
          ['getBalance','getTransaction','simulateTransaction'].includes(method) ? JSON.parse(await r.text(),(key,v,ctx)=>
            typeof v==='number' && (method==='getBalance' && key==='value' || !Number.isSafeInteger(v) && /^\d+$/.test(ctx.source)) ? ctx.source:v) : await r.json()
        if (write && j.error) {
          const err=j.error.data?.err
          if (slippage(err)) throw new Fault('SLIPPAGE','The trade exceeds the selected slippage tolerance.',422)
          // 节点限流、落后或已收到原签名都不能当成确定的预检失败。
          if (!err || ['BlockhashNotFound','AlreadyProcessed','AccountInUse'].includes(err)) throw unavailable()
          throw new Fault('FAILED','Transaction preflight failed.',422)
        }
        if (j.error || !('result' in j)) throw Object.assign(unavailable(), { permanent: [-32601, -32602].includes(j.error?.code) })
        return j.result
      } catch (e) {
        signal.throwIfAborted()
        if (write) throw e instanceof Fault ? e : new Fault('TIMEOUT','The RPC endpoint did not confirm submission.',504)
        if (quote || limit || attempt >= 2 || e.permanent) throw unavailable()
        retries++
      } finally { clearTimeout(timer); signal.removeEventListener('abort',stop) }
      await sleep(300 * 2 ** attempt, undefined, { signal })
    }
  }
  async function rpc(method,params=[]) {
    if (!/^(get[A-Za-z]+|isBlockhashValid|simulateTransaction)$/.test(method)) throw unavailable()
    if(method==='getRecentPrioritizationFees' && Array.isArray(params) && !params.length) {
      if(!fees || clock()>=validUntil) {
        validUntil=Infinity
        fees=request(method,params,false,65536).finally(()=>{validUntil=clock()+10000})
      }
      return fees
    }
    const result=await request(method,params)
    if(method==='getLatestBlockhash') {
      const {blockhash,lastValidBlockHeight}=result?.value??{}
      const height=Number(lastValidBlockHeight)
      if(typeof blockhash==='string' && Number.isSafeInteger(height) && height>0) {
        if(heights.size>=512) heights.delete(heights.keys().next().value)
        heights.set(blockhash,height)
      }
    }
    return result
  }
  // 首发与重播共用配额。排队期间原签名可能已经确认。
  const broadcast=(tx,active)=>request('sendTransaction',[tx,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:helius?2:0}],true,0,active)
  const scanHolders=(program,mint)=>request('getProgramAccounts',[program,{encoding:'base64',commitment:'confirmed',
    filters:[{dataSize:165},{memcmp:{offset:0,bytes:mint}}],dataSlice:{offset:32,length:40}}],false,2*1024*1024)
  return Object.assign(rpc, { broadcast,scanHolders,validUntil:hash=>heights.get(hash),info: () => ({ count, retries, queued, methods: { ...methods } }) })
}
