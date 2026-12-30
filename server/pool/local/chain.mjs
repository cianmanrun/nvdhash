import { randomBytes, createPublicKey, verify } from 'node:crypto'
import { leaf, merkle } from '../../../sol/client/hash.mjs'
import { amounts } from '../../../sol/client/order.mjs'
import { decodeTransaction, base58, unbase58 } from '../../../app/pool/wire.mjs'
import { encodeEvent } from '../index.mjs'
import { bin, check, fault, hash, hex, statement, zero } from '../protocol.mjs'
import { instructions } from './instructions.mjs'
import * as local from './client.mjs'

export const address=()=>base58(randomBytes(32))
const key=x=>createPublicKey({key:Buffer.concat([bin('302a300506032b6570032100'),unbase58(x)]),type:'spki',format:'der'})
const digest=x=>x.replace(/^0x/,'')
export function fake({now=Date.now,programId=address(),ttl=12}={}) {
  const slots=[], statuses=new Map(), blocks=new Map(), log=[], expected=new Map()
  const assets=[{id:1,decimals:9,mint:zero},{id:2,decimals:6,mint:address(),venue:2,pool:address()}]
  const cfg={programId,assets,feeBps:50,minDeposit:'1000',addressCap:'5000000000',totalCap:'100000000000',seloraAsset:2}
  let height=30, slot=10, temp=[], s={leaves:[],roots:[digest(merkle([]).root)],inserted:0,sessions:new Map(),
    spent:new Set(),pins:new Set(),meters:new Map(),paid:new Map(),balances:new Map(),deposits:new Map(),since:null}
  const time=()=>Math.floor(now()/1000)
  const metrics={sends:0,dropped:0,expired:0,throttle:0,replayed:0,finishes:0,queries:0,largest:0,simulated:0}
  const trees=()=>[{treeId:0,count:s.leaves.length,inserted:s.inserted,root:s.roots.at(-1)}]
  const balance=a=>s.balances.get(a)??0n
  const credit=(a,n)=>{check(balance(a)+n>=0n,'REVERT');s.balances.set(a,balance(a)+n)}
  const exists=(id,payer)=>s.sessions.has(payer+id)
  const session=({id},payer)=>{
    const t=s.sessions.get(payer+id)
    return t?{begin:[...t.begin],queries:[...t.queries]}:null
  }
  function validate(j) {
    check(!j.tree && (s.roots.includes(j.root)||s.pins.has(j.root)),'UNKNOWN_ROOT')
    check(!j.nfs.some(n=>s.spent.has(n.slice(0,32))),'ALREADY_SPENT')
    const o=j.o
    if(o.kind==='trade') check(o.pool===assets[1].pool && o.venue===2 && (o.assetIn===2||o.assetOut===2),'REVERT')
    if(o.kind==='meter') check(!s.meters.has(o.root),'REVERT')
  }
  function swap(j) {
    validate(j)
    const {o}=j, p=chain.spot
    check(!o.triggerKind || (o.triggerKind===1?p<=o.triggerPrice:p>=o.triggerPrice),'TRIGGER')
    const buy=o.assetIn===1, gross=buy?(o.amountIn-o.relayFee-o.amountIn*50n/10000n)*10n**12n/p:o.amountIn*p/10n**12n
    const a=amounts(o,gross,50)
    check(a.net>=o.minOut,'MINIMUM')
    return a
  }
  function event(type,...args){ temp.push([type,slot+1,time(),null,...args]) }
  function note(asset,amount,day,memo,part,coin) {
    check(s.leaves.length-s.inserted<64,'REVERT')
    const h=coin??digest(leaf(part,asset,amount,day))
    event(1,0,s.leaves.length,h,asset,day,String(amount),memo)
    s.leaves.push(h)
    s.since??=now()
  }
  function append(n) {
    s.inserted=Math.min(s.inserted+n,s.leaves.length)
    if(s.inserted===s.leaves.length) s.since=null
    const root=digest(merkle(s.leaves.slice(0,s.inserted)).root)
    s.roots.push(root)
    if(s.roots.length>256) s.roots.shift()
    event(4,0,s.inserted,root)
  }
  function finish(t,b,id,payer) {
    check(t?.queries.size===35,'REVERT')
    const size=[0,155,93,163][b[0]], memos=[]
    for(let i=size;i<b.length;i+=60) memos.push(hex(b.subarray(i,i+60)))
    const data={publicInputs:t.p,proof:t.proof,order:hex(b.subarray(0,size)),memos}
    const j=statement(programId,['','trade','exit','meter'][b[0]],data,50,payer,time())
    check(j.id===id,'REVERT')
    validate(j)
    const o=j.o, fill=o.kind==='trade'?swap(j):null
    for(const n of j.nfs) s.spent.add(n.slice(0,32))
    event(2,...j.nfs)
    const day=Number(bin(t.p).readBigUInt64LE(24))
    j.change.forEach((c,i)=>note(o.assetIn??o.asset??1,0n,day,memos[i],null,c))
    if(fill) {
      event(3,o.assetIn,o.assetOut,...[o.amountIn,fill.swapIn,fill.gross,fill.fee,o.relayFee,fill.net].map(String))
      note(o.assetOut,fill.net,0,memos[2],o.partialOut)
    } else if(o.kind==='exit') {
      const paid=o.amount-o.relayFee
      s.paid.set(o.recipient,(s.paid.get(o.recipient)??0n)+paid)
      event(8,o.asset,o.recipient,String(paid))
    } else {
      s.meters.set(o.root,{o,memo:memos[2]})
      event(5,o.root,o.units,String(o.unitLamports),o.payee,o.expiresAt)
    }
    if(!chain.leaveSession) s.sessions.delete(payer+id)
  }
  function apply(ix,payer) {
    const b=Buffer.from(ix.data), v=b.subarray(1), op=b[0], id=ix.keys.length?hex(unbase58(ix.keys[0].pubkey)):''
    const k=payer+id, t=s.sessions.get(k)
    if(ix.programId===zero) {
      check(b.readUInt32LE()===2 && ix.keys[0].pubkey===payer)
      credit(payer,-b.readBigUInt64LE(4));credit(ix.keys[1].pubkey,b.readBigUInt64LE(4))
      return
    }
    check(ix.programId===programId)
    if(op===2) {
      const asset=v.readUInt32LE(), amount=v.readBigUInt64LE(4), lock=v[44]
      check(amount>0n && (lock===1?asset===cfg.seloraAsset:asset===1),'REVERT')
      if(!lock) {
        const n=(s.deposits.get(payer)??0n)+amount
        check(amount>=BigInt(cfg.minDeposit) && n<=BigInt(cfg.addressCap) && !cfg.paused,'REVERT')
        credit(payer,-amount)
        s.deposits.set(payer,n)
      }
      const day=lock?Math.ceil((Math.floor(time()/86400)+30)/7)*7:0
      note(asset,amount,day,hex(v.subarray(45)),hex(v.subarray(12,44)))
    } else if(op===3) {
      if(v.at(-1)===100) {
        check(!t,'REVERT')
        const e=expected.get(id)
        if(e) check(v.equals(e.begin[0]),'INVALID_PROOF')
        s.sessions.set(k,{p:hex(v.subarray(0,328)),begin:[0],queries:new Set()})
      } else {
        check(t?.begin.length===1 && v.at(-1)===101,'REVERT')
        t.proof=hex(v.subarray(0,32))
        const e=expected.get(id)
        if(e) check(v.equals(e.begin[1]),'INVALID_PROOF')
        else if(!chain.real) check(local.verify(t.proof,t.p),'INVALID_PROOF')
        t.begin.push(1)
      }
    } else if(op===4) {
      const i=v.at(-1)
      check(t?.begin.length===2 && i<35 && v.length===3673,'INVALID_PROOF')
      const e=expected.get(id)
      if(e) check(v.equals(e.queries[i]),'INVALID_PROOF')
      else if(!chain.real) check(v.subarray(0,32).equals(hash(Buffer.concat([bin(t.proof),Buffer.of(i)]))) &&
        !v.subarray(32,-1).some(Boolean),'INVALID_PROOF')
      t.queries.add(i)
    } else if(op>=5 && op<=7) finish(t,v,id,payer)
    else if(op===10) append(v[0])
    else if(op===11) { check(s.roots.includes(hex(v)),'UNKNOWN_ROOT');s.pins.add(hex(v)) }
    else if(op===12) s.pins.delete(hex(v))
    else if(op===14) s.sessions.delete(k)
    else throw fault('REVERT')
  }
  function commit(signature) {
    slot++
    if(temp.length) {
      for(const r of temp) r[3]=signature
      slots.unshift({slot,signature,blockTime:time(),err:null,rows:temp})
    }
    temp=[]
  }
  function execute(raw,sim=false) {
    const bytes=Buffer.from(raw,'base64'), t=decodeTransaction(bytes), sig=base58(t.signature), op=t.instructions[0].data[0]
    check(verify(null,t.message,key(t.payer),t.signature),'REVERT')
    if(!sim) {
      metrics.sends++
      metrics.largest=Math.max(metrics.largest,bytes.length)
      if(statuses.has(sig)) {metrics.replayed++;return sig}
      const f=chain.fault?.(op)
      if(f==='expire') height+=ttl+1
      if(f==='drop') {metrics.dropped++;return sig}
    }
    if((blocks.get(t.blockhash)??0)<height) {
      metrics.expired++
      throw fault('RPC_UNAVAILABLE')
    }
    const prev=s
    s=structuredClone(s)
    temp=[]
    let err=null
    try {
      credit(t.payer,-5000n-BigInt(t.priority??0))
      for(const ix of t.instructions) apply(ix,t.payer)
    } catch(e){err=e.code??'REVERT'}
    if(err || sim) {s=prev;temp=[]}
    if(sim) {metrics.simulated++;return {value:{err}}}
    commit(sig)
    log.push({sig,op,err})
    if(!err && op>=5 && op<=7) metrics.finishes++
    if(!err && op===4) metrics.queries++
    statuses.set(sig,{slot,err,confirmationStatus:chain.confirmation??'finalized'})
    if(chain.loseAck?.(op)) throw fault('RPC_UNAVAILABLE')
    return sig
  }
  function meterClose(root,k,preimage,payee,auto=true) {
    const m=s.meters.get(root)
    check(m && !m.closed && k>=0 && k<=m.o.units,'REVERT')
    if(m.o.expiresAt>time()) {
      check(m.o.payee===payee,'REVERT')
      let v=bin(digest(preimage))
      for(let i=0;i<k;i++) v=hash(v)
      check(hex(v)===root,'REVERT')
    } else check(!k,'EXPIRED')
    const paid=BigInt(k)*m.o.unitLamports, refund=BigInt(m.o.units-k)*m.o.unitLamports
    temp=[]
    event(6,root,k,String(paid),String(refund))
    if(refund) {note(1,refund,0,m.memo,m.o.partialRefund);if(auto) append(1)}
    m.closed=true
    credit(m.o.payee,paid)
    commit(base58(randomBytes(64)))
    return String(refund)
  }
  async function rpc(method,params=[]) {
    const [x,opt]=params
    if(chain.delay) await chain.delay(method)
    switch(method) {
      case 'getSlot':return x.commitment==='finalized'?Math.max(0,slot-32):slot
      case 'getSignaturesForAddress': {
        const i=opt.before?slots.findIndex(r=>r.signature===opt.before)+1:0
        return slots.slice(i,i+opt.limit).map(({rows,...r})=>r)
      }
      case 'getBlock':return {blockhash:'slot-'+x,signatures:slots.filter(r=>r.slot===x).map(r=>r.signature)}
      case 'getTransaction': {
        const r=slots.find(t=>t.signature===x)
        return {slot:r.slot,blockTime:r.blockTime,transaction:{signatures:[x],message:{accountKeys:[programId],instructions:[{programIdIndex:0}]}},
          meta:{err:null,innerInstructions:[{index:0,instructions:r.rows.map(row=>({programIdIndex:0,stackHeight:2,data:encodeEvent(row)}))}]}}
      }
      case 'getRecentPrioritizationFees':return [{prioritizationFee:chain.micro??500}]
      case 'getSignatureStatuses':return {value:x.map(sig=>statuses.get(sig)??null)}
      case 'getBalance':return {value:Number(balance(x))}
      case 'getFeeForMessage':return {value:5000}
      case 'getBlockHeight':return ++height
      case 'getLatestBlockhash': {
        const blockhash=address(),lastValidBlockHeight=height+ttl
        blocks.set(blockhash,lastValidBlockHeight)
        return {value:{blockhash,lastValidBlockHeight}}
      }
      case 'simulateTransaction':return execute(x,true)
      case 'sendTransaction':return execute(x)
      default:throw Error(method)
    }
  }
  const chain={programId,rpc,instructions,metrics,log,slots,statuses,credit,meterClose,balance,cfg,trees,
    get state(){return s},spot:10n**12n,shape:{begin:2,queries:35},error:e=>e,
    snapshot:()=>({...cfg,trees:trees()}),price:()=>chain.spot,preview:swap,session,exists,
    check(j) {
      validate(j)
      if(chain.real) expected.set(j.id,chain.real.split(j.body.proof,j.body.publicInputs))
    },
    queue:()=>({count:s.leaves.length-s.inserted,since:s.since}),rent:()=>({session:17695400,trade:82400,meter:600000}),
    pinned:r=>s.pins.has(r),spent:ns=>ns.some(n=>s.spent.has(n.slice(0,32))),
    seed(part,memo,amount,auto=true) {
      temp=[]
      note(1,amount,0,digest(memo),digest(part))
      if(auto) append(1)
      commit(base58(randomBytes(64)))
    }}
  return chain
}
