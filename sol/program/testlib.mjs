import assert from 'node:assert/strict'
import {orderBytes} from '../client/order.mjs'
import {mock,split} from './proof.mjs'
import {snapshot} from './snapshot.mjs'
import {buf,hex,cat,u16,u32,u64,sys,program,market,token,associated,loader,random,rent,derive,pda,
  ataKey,page,w,s,r,entry,ix,mintData,tokenData,makeSession,vm,addr,wallet} from './host.mjs'

export const stats=[],bad=[],eventsByType={},substitutions=[]
const tree=n=>pda('tree',u32(n)),event=pda('event'),cfg=pda('config'),vault=pda('vault')
export async function fixture(real=false,probe=false,path='target/local.so',symbol){
  const host=vm(path)
  const {read,set,call}=host
  const [p,treasury,recipient,payee]=Array.from({length:4},wallet)
  const snap=symbol?await snapshot(p,symbol):null
  const mint=snap?.mint??random()
  const pd=derive(loader,program),pool=snap?.pool??derive(market,'pool',mint)
  const ata=ataKey(p,mint),vata=snap?.ata??ataKey(vault,mint),poolAta=ataKey(pool,mint),dst=ataKey(recipient,mint)
  const rev=pda('asset-id',u32(2)),reg=pda('asset',mint)
  const dep=pda('dep',p)
  const events=[],seen=new Set(),records=[]
  const q=(actor=p,j=0)=>[s(actor),w(cfg),w(tree(j)),w(vault),r(sys),r(event),r(program)]
  const f={...host,snap,p,treasury,recipient,payee,pool,mint,vault,ata,t:tree(0),program,vata,config:cfg,
    q,events,records,dep,rev,pd,poolAta,dst,reg,tree,event}
  const send=async(label,tx,fail=false,opts={})=>{
    f.last=tx
    if(probe&&!fail&&!seen.has(label)){
      seen.add(label)
      for(let i=0;i<tx[1].length;i++){
        const fake=structuredClone(tx)
        fake[1][i][0]=hex(random())
        if(label==='meter_refund'&&i===0){
          assert((await call({ix:[fake],dry:true})).ok)
          fake[1][0][1]=1
        }
        const out=await call({ix:[fake],dry:true})
        substitutions.push([label,i,out.err||'accepted'])
        assert(!out.ok&&out.err!=='Invalid transaction',label+' accepted a fake account '+i+' '+out.err)
      }
    }
    const out=await call({ix:[tx],...opts})
    assert.equal(out.ok,!fail,label+' '+out.err+' CU '+out.cu)
    if(fail){
      assert(out.cu>0&&!out.err.includes('Invalid transaction'),label+' '+out.err)
      bad.push([label,out.err])
    }else if(!opts.dry){
      assert(out.bytes>0&&out.bytes<=4096,label+' '+out.bytes)
      for(const ev of out.events){
        assert.equal(hex(ev.subarray(0,7)),'53454c4f524101')
        eventsByType[ev[7]]=(eventsByType[ev[7]]??0)+1
        events.push(ev)
      }
      const record={label,real,cu:out.cu,accounts:tx[1].length,data:tx[0].length/2,bytes:out.bytes}
      stats.push(record)
      records.push(record)
    }
    return out
  }
  const admin=(d,fail=false,g=p)=>send('admin',ix(cat(13,d),s(g),w(cfg)),fail)
  const depositIx=(asset,amount,part,memo,lock=0,j=0,next=false)=>ix(
    cat(2,u32(asset),u64(amount),part,lock,memo),...q(p,j),
    ...asset===1?[w(dep)]:[r(rev),r(mint),r(token),w(ata),w(vata)],...next?[w(tree(j+1))]:[])
  const deposit=(asset,...args)=>send(asset===1?'deposit':'lock',depositIx(asset,...args))
  const appendIx=(n,j=0)=>ix(cat(10,u32(j),n),w(tree(j)),r(event),r(program))
  const append=(n,j=0)=>send('append'+n,appendIx(n,j))
  const pieces=(proof,pub)=>{
    const packet=real?split(proof,pub):mock(pub)
    const {digest}=packet,session=makeSession(p,digest)
    const keys=[s(p),w(session)]
    const begin=packet.begin.map((data,i)=>ix(cat(3,digest,data),...keys,...i?[]:[r(sys)]))
    const queries=packet.queries.map(data=>ix(cat(4,data),...keys))
    return {digest:buf(digest),session,begin,queries}
  }
  const begin=async(proof,pub)=>{
    const pack=pieces(proof,pub)
    for(const [i,tx] of pack.begin.entries())await send('begin'+i,tx)
    if(!real){
      const batch=await call({ix:pack.queries})
      assert(batch.ok,batch.err)
    }else for(const tx of pack.queries)await send('query',tx)
    return pack.digest
  }
  const finishIx=(digest,pub,o,memos,{pin,j=0,next=false,route}={})=>{
    const b=buf(pub),order=buf(orderBytes(o)),kind=order[0]
    const data=cat(kind+4,digest,order,...memos.slice(0,kind===2?2:3).map(m=>cat(u16(buf(m).length),m)))
    let tail
    if(kind===1)tail=[w(treasury),r(rev),...route??[w(pool),r(mint),w(vault),w(vata),s(p),r(token),w(poolAta),r(sys),r(market)]]
    if(kind===2){
      tail=[w(addr(o.recipient))]
      if(Number(o.asset)!==1)tail.push(r(rev),r(mint),r(token),w(vata),w(dst),...BigInt(o.relayFee??0)?[w(ata)]:[])
    }
    if(kind===3)tail=[w(pda('meter',buf(o.root)))]
    return ix(data,...q(p,j),w(makeSession(p,digest)),w(page(b.subarray(160,192))),w(page(b.subarray(192,224))),
      r(pin??tree(b.readUInt32LE(320))),...tail,...next?[w(tree(j+1))]:[])
  }
  const finish=(d,pub,o,m,fail=false,params)=>send(o.assetIn!=null?(Number(o.assetIn)===1?'buy':'sell'):
    o.recipient!=null?(Number(o.asset)===1?'exit':'exit_token'):'meter_open',finishIx(d,pub,o,m,params),fail)
  const closeIx=(root,k,preimage,refund=false)=>ix(refund?cat(9,root):cat(8,u16(k),preimage),
    ...q(refund?p:payee),w(pda('meter',buf(root))))
  const close=(root,k,preimage,refund=false)=>send(refund?'meter_refund':'meter_close'+k,closeIx(root,k,preimage,refund))
  Object.assign(f,{send,admin,deposit,depositIx,append,appendIx,begin,pieces,finish,finishIx,close,closeIx})
  try{
    await host.time(1814400000)
    await set(...[p,treasury,recipient,payee].map(k=>entry(k,sys,20000000000n)),
      entry(pd,loader,1000000,cat(u32(3),u64(0),1,p)))
    if(snap){
      const loaded=await call(snap.request)
      assert(loaded.ok,loaded.err)
    }else await set(entry(pool,sys,20000000000n),entry(mint,token,rent(82),mintData()),
      ...[[ata,p,2000000000],[poolAta,pool,40000000000],[dst,recipient,0]].map(([k,h,n])=>entry(k,token,rent(165),tokenData(mint,h,n))))
    f.init=ix(cat(0,p,treasury,u16(25),u64(1000),u64(500000000),u64(1000000000)),s(p),w(cfg),w(f.t),w(vault),r(sys),r(pd))
    await send('init',f.init)
    f.register=ix(cat(1),s(p),w(cfg),r(mint),r(snap?.token??token),w(reg),w(rev),w(vault),w(vata),r(sys),r(associated),r(event),r(program))
    await send('register',f.register)
    await admin(cat(2,u32(2)))
    assert.equal((await read(cfg)).data.readUInt32LE(80),2)
    return f
  }catch(e){await host.stop();throw e}
}
