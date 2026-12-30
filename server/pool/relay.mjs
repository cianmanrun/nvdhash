import { randomBytes } from 'node:crypto'
import { store } from './store.mjs'
import { sender } from './sender.mjs'
import { bin, check, fault, fixed, hex, parseOrder, statement } from './protocol.mjs'

const finals=new Set(['INVALID_PROOF','EXPIRED','UNKNOWN_ROOT','ALREADY_SPENT','STATEMENT','REVERT','MINIMUM','TRIGGER'])
const matches=(o,p)=>p>0n && (o.triggerKind===1?p<=o.triggerPrice:p>=o.triggerPrice)
const verified=async (client,body)=>{
  try {
    if(await client.verify(body.proof,body.publicInputs)!==true) throw fault('INVALID_PROOF')
    const parts=await client.split(body.proof,body.publicInputs)
    check(parts.begin.length && parts.queries.length && [...parts.begin,...parts.queries].every(b=>b instanceof Uint8Array),'INVALID_PROOF')
    return parts
  } catch {throw fault('INVALID_PROOF')}
}
export function relay({db,chain,wallet,key,client,opts={},now=Date.now,step=()=>{}}) {
  const st=store(db,key), tx=sender(chain,wallet,opts), clock=()=>Math.floor(now()/1000)
  const cache=new Map()
  const quote=async parts=>tx.quote(parts?{...chain.shape,begin:parts.begin.length,queries:parts.queries.length}:undefined)
  function remember(id,parts) {
    if(cache.size>=8) cache.delete(cache.keys().next().value)
    cache.set(id,parts)
  }
  async function accept(kind,body,supplied) {
    check(fixed(body?.publicInputs,328))
    const bps=Number(bin(body.publicInputs).readBigUInt64LE(56))
    check(bps<10000,'STATEMENT')
    const j=statement(chain.programId,kind,body,bps,tx.payer,clock(),chain.memoSize)
    const {o,id}=j, held=!!o.triggerKind
    check(supplied===undefined || held && fixed(supplied,32))
    if(st.exists(id)) return st.status(id)
    check(st.active().length<(opts.maxJobs??256),'BUSY',503)
    const parts=await verified(client,body)
    check((await chain.snapshot()).feeBps===bps,'STATEMENT')
    const q=await quote(parts)
    check(!q.low,'RELAY_LOW',503)
    let paid=o.relayFee
    if(o.asset && o.asset!==1) {
      check(chain.exitValue,'QUOTE')
      paid=BigInt(await chain.exitValue(o.asset,paid,tx.payer))
    }
    check(paid>=BigInt(q.fees[held?'held':kind]),'RELAY_FEE')
    await chain.check(j,tx.payer)
    if(st.exists(id)) return st.status(id)
    const secret=held?(supplied??hex(randomBytes(32))):null
    const r=st.claim(j,secret,q.priority)
    remember(id,parts)
    await step('claimed',id)
    return {...r,...secret && {cancelKey:secret}}
  }
  const routine=async (args,p)=>{
    const t=await tx.prepare(args,p)
    await tx.simulate(t)
    await tx.send(t)
  }
  const terminate=(row,v,code)=>{
    cache.delete(row.id)
    st.finish(row,code==='EXPIRED'?'expired':'failed',code,{root:v.pin,session:v.session})
  }
  async function advance(row,spots) {
    const {id,v}=row, o=parseOrder(v.body.order), held=!!o.triggerKind
    const j=statement(chain.programId,o.kind,v.body,Number(bin(v.body.publicInputs).readBigUInt64LE(56)),
      tx.payer,clock(),chain.memoSize,true)
    let state=row.status
    const save=(next=state,signature=null,slot=null)=>st.save(row,state=next,v,signature,slot)
    const args=(kind,more)=>({kind,id,body:v.body,job:j,...more})
    async function post(kind,more) {
      let t
      try { t=await tx.prepare(args(kind,more),v.priority) }
      catch(e) {
        if(kind!=='finish' || e.code!=='TX_SIZE' || !more.append) throw e
        t=await tx.prepare(args(kind,{append:0}),v.priority)
      }
      if(kind==='finish') {
        try { await tx.simulate(t) }
        catch(e) {
          if(!more.append || e.code!=='REVERT') throw e
          t=await tx.prepare(args(kind,{append:0}),v.priority)
          await tx.simulate(t)
        }
      }
      v.ticket={...t,kind,index:more?.index}
      if(kind==='begin') v.session=chain.sessionKey?.(j)??id
      save()
      const name=kind+(more?.index??'')
      await step(name+':saved',id)
      await tx.send(t)
      await step(name+':sent',id)
    }
    try {
      if(v.ticket) {
        const t=v.ticket, r=await tx.lookup(t)
        if(r.pending) return
        if(r.replay) {
          if(state!=='settled') await tx.send(t)
          return
        }
        if(r.expired) {
          // 已花费但签名历史无法确认时保留原签名，禁止创建第二笔 finish。
          if(t.kind==='finish' && await chain.spent(j.nfs)) return
          delete v.ticket
          save(state==='settled'?'sending':state)
          await step(t.kind+':expired',id)
          return
        }
        if(r.error && !(t.kind==='pin' && await chain.pinned(j.root))) {
          delete v.ticket
          if(t.kind==='finish' && held && ['TRIGGER','MINIMUM'].includes(r.error)) return save('held')
          return terminate(row,v,r.error)
        }
        if(t.kind==='finish') {
          if(state!=='settled') {
            save('settled',t.signature,r.slot)
            cache.delete(id)
            await step('settled',id)
          }
          if(r.final) st.finish(row,'settled',null,{root:v.pin,session:v.session})
          return
        }
        delete v.ticket
        if(t.kind==='pin') { v.pin=j.root; save('held') }
        else save()
        await step(t.kind+(t.index??'')+':confirmed',id)
        if(t.kind==='pin') return
      }
      if((o.expiresAt??o.deadline)<=clock()) return terminate(row,v,'EXPIRED')
      if(state==='queued' && held) {
        if(!await chain.pinned(j.root)) return await post('pin')
        v.pin=j.root
        return save('held')
      }
      if(state==='held') {
        if(await chain.spent(j.nfs)) return terminate(row,v,'ALREADY_SPENT')
        if(!await chain.pinned(j.root)) return save('queued')
        if(!spots.has(o.pool)) spots.set(o.pool,await chain.price(o))
        if(!matches(o,BigInt(spots.get(o.pool)))) return
        await chain.preview(j,tx.payer)
        if(st.status(id).status!=='held') return
        save('sending')
        await step('triggered',id)
      }
      if(state==='queued') {save('sending'); await step('sending',id)}
      const parts=cache.get(id)??await verified(client,v.body)
      remember(id,parts)
      const session=await chain.session(j,tx.payer)
      for(const [i,data] of parts.begin.entries()) if(!session?.begin.includes(i)) return await post('begin',{index:i,data})
      const missing=parts.queries.map((_,i)=>i).filter(i=>!session.queries.includes(i))
      if(missing.length) {
        const block=await tx.latest()
        await step('queries:ready',id)
        const results=await Promise.allSettled(missing.map(async i=>{
          const t=await tx.prepare(args('query',{index:i,data:parts.queries[i]}),v.priority,block)
          await tx.send(t)
          await step('query:'+i,id)
        }))
        await step('queries:sent',id)
        if(results.every(r=>r.status==='rejected')) throw results[0].reason
        return
      }
      await step('bitmap',id)
      const q=await chain.queue(), added=o.kind==='trade'?3:2
      if(q.count+added>64) return
      await post('finish',{append:Math.min(q.count+added,chain.withFinish??3)})
    } catch(e) {
      if(!finals.has(e.code) || v.ticket || st.status(id).status==='cancelled') throw e
      if(held && e.code==='REVERT') {
        // 程序在价格越界时返回通用错误。用当前储备复核，仍在等待价格的单保留撤单权。
        if(!matches(o,BigInt(await chain.price(o)))) return save('held')
        try { await chain.preview(j,tx.payer) }
        catch(err) { if(err.code==='MINIMUM') return save('held'); throw err }
      }
      if(held && (e.code==='MINIMUM' || e.code==='TRIGGER')) {
        if(state!=='held') save('held')
        return
      }
      terminate(row,v,e.code)
    }
  }
  async function maintain() {
    const q=await chain.queue()
    if(!q.count) { if(st.since()) st.time(0) }
    else if(!st.since()) st.time(q.since??now())
    const due=q.count && (q.count>=(opts.batch??8) || now()-st.since()>=20000)
    const clean=st.clean()
    if(!due && !clean.length) return
    const p=(await quote()).priority
    if(due) await routine({kind:'append',append:Math.min(q.count,chain.batch??8)},p)
    for(const [tag,c] of clean) {
      if(c.session && await chain.exists(c.session,tx.payer)) {
        await routine({kind:'close',id:c.session},p)
        continue
      }
      if(c.root && await chain.pinned(c.root) && (!chain.pinInfo || (await chain.pinInfo(c.root))?.payer===tx.payer)) {
        if(st.active().some(({id})=>st.load(id)?.v.pin===c.root)) continue
        await routine({kind:'unpin',root:c.root},p)
        continue
      }
      st.remove(tag)
    }
  }
  let busy
  async function poll() {
    const spots=new Map()
    let error
    for(const {id} of st.active()) {
      try { const row=st.load(id); if(row) await advance(row,spots) } catch(e){error??=e}
    }
    await maintain()
    if(error) throw error
  }
  const tick=()=>busy??=poll().finally(()=>{busy=null})
  const cancel=async(id,key)=>{
    if(busy) await busy.catch(()=>{})
    const result=st.cancel(id,key)
    cache.delete(id)
    return result
  }
  return {accept,status:st.status,cancel,tick,quote,async stop(){await busy?.catch(()=>{}); cache.clear();st.wipe()}}
}
