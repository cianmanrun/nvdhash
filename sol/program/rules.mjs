import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fixture,bad} from './testlib.mjs'
import {cat,buf,hex,program,pda,sys,r,s,w,ix,u16,u32,u64,rent,makeSession,entry,random,page,
  mintData,token,associated,addr,derive} from './host.mjs'
import {pv,packet,buy,exit,v,memo,now} from './bench.mjs'
import {meter} from '../client/order.mjs'
import {merkle} from '../client/hash.mjs'
import {production} from './market.mjs'

function flip(tx,i){
  const d=buf(tx[0]);d[i]^=1
  return [hex(d),tx[1]]
}
function meta(tx,i,key,flags){
  const a=structuredClone(tx)
  if(key)a[1][i][0]=hex(key)
  if(flags!=null)a[1][i][1]=flags
  return a
}
function reject(f){return (name,tx)=>f.send(name,tx,true)}

async function mints(f){
  const token22=addr('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
  const {snapshot}=await import('./snapshot.mjs')
  const snap=await snapshot(f.p,'TWO')
  assert((await f.call(snap.request)).ok)
  await f.time(now)
  const mint=random(),owner=f.vault
  const test=(data,t=token22)=>f.set(entry(mint,t,rent(data.length),data))
  const tx=t=>ix(cat(1),s(f.p),w(f.config),r(mint),r(t),w(pda('asset',mint)),w(pda('asset-id',u32(3))),
    w(owner),w(derive(associated,owner,t,mint)),r(sys),r(associated),r(f.event),r(program))
  const no=reject(f),freeze=mintData()
  freeze[46]=1;freeze.set(f.p,50)
  await test(freeze,token);await no('freeze',tx(token))
  await test(mintData(),sys);await no('invalid mint owner',tx(token))
  for(const [name,id,len] of [['transfer fee',1,108],['transfer hook',14,64],['delegate',12,32],
    ['nontransferable',9,0],['pausable',26,33],['default frozen',6,1],['unknown TLV',255,0]]){
    const ext=Buffer.alloc(len,2)
    await test(cat(mintData(),Buffer.alloc(83),1,u16(id),u16(len),ext))
    await no(name,tx(token22))
  }
  await test(mintData())
  await f.send('register22',tx(token22))
}

export async function proofChecks(){
  const f=await fixture(true,true,production)
  try{
    await mints(f)
    const no=reject(f)
    await f.deposit(1,50000,v.partial,memo[0])
    const root=(await f.append(1)).events[0].subarray(20)
    const payerBalance=async()=>(await f.read(f.p)).lamports
    const start=await payerBalance()
    await f.send('pin',pinIx(f,root))
    assert.equal(start-await payerBalance(),rent(72))
    await f.send('unpin',pinIx(f,root,12))
    assert.equal(start,await payerBalance())
    await f.send('limits',ix(cat(13,0,u64(1000),u64(100000000),u64(900000000)),s(f.p),w(f.config)))
    await f.send('pause',ix(cat(13,1,1),s(f.p),w(f.config)))
    await f.send('transfer_guardian',ix(cat(13,3,f.payee),s(f.p),w(f.config)))
    await f.send('renounce',ix(cat(13,4),s(f.payee),w(f.config)))
    function sample(id){
      const d=readFileSync('../../试验/Solana验证明/fixtures/'+id+'.bin')
      return f.pieces(d.subarray(328),d.subarray(0,328))
    }
    const a=sample('a'),b=sample('b')
    const [first,second]=a.begin
    await no('begin order',second)
    for(const j of [0,64,128,160,224,288,320,328,360,392,424,2500])
      await no('public or AIR '+j,flip(first,34+j))
    await f.send('begin0',first)
    await no('query before seal',a.queries[0])
    for(const j of [0,1128,1160,1192,2728,2736,2864,2992,3120,3248,3375])
      await no('seal or cap '+j,flip(second,34+j))
    await no('session digest',flip(second,1))
    await no('wrong seal',[b.begin[1][0].slice(0,2)+hex(a.digest)+b.begin[1][0].slice(66),second[1]])
    await f.send('begin1',second)
    const q=a.queries[0]
    for(const j of [0,88,456,1160,1360,1560,2040,2520,3000,3384,3671])await no('FRI or path '+j,flip(q,j+2))
    await no('other query',meta(b.queries[0],1,a.session))
    await no('query index',flip(q,1))
    await no('query extra',[q[0]+'00',q[1]])
    await no('query truncated',[q[0].slice(0,-2),q[1]])
    for(const tx of a.queries.toReversed())await f.send('query',tx)
    const account=await f.read(a.session)
    assert.deepEqual(account.data.subarray(96,128),a.digest)
    assert.equal(account.data.readBigUInt64LE(88),(1n<<35n)-1n)
    await f.send('query',q)
    assert.deepEqual(await f.read(a.session),account)
    await f.send('close_session',end(f,a))
    await f.send('begin0',b.begin[0])
    await f.time(now+3601)
    await f.send('expired_session',end(f,b,1))
    assert.equal(start,await payerBalance())
    await no('production rejects mock instruction',ix(cat(242,v.left,v.right)))
  }finally{await f.stop()}
}
const pinIx=(f,root,op=11)=>ix(cat(op,u32(0),root),s(f.p),w(pda('root',root)),...op===11?[r(f.t),r(sys)]:[])
const end=(f,x,flags=3)=>ix(cat(14,x.digest),[f.p,flags],w(x.session))

async function boundaries(f,root){
  const no=reject(f)
  const state=await f.read(f.t)
  const seed=(count,inserted,batches)=>{
    const d=Buffer.from(state.data)
    d.writeUInt32LE(count,8);d.writeUInt32LE(inserted,12);d.writeUInt32LE(batches,16)
    return f.set(entry(f.t,program,state.lamports,d))
  }
  await seed(320,256,256)
  await no('queue full',f.depositIx(1,1000,v.partial,memo[0]))
  await seed(257,256,256)
  assert.deepEqual(state.data.subarray(2712,2744),root)
  await f.append(1)
  const o=exit(f),x=await packet(f,root,o)
  await no('evicted root',x.tx)
  const pinned=f.finishIx(x.digest,x.b,o,memo,{pin:pda('root',root)})
  await f.send('pinned_exit',pinned)
  await f.send('unpin',pinIx(f,root,12))
  await no('pin stale',pinIx(f,root))
  const full=2**20
  await seed(full-1,full-1,256)
  const newRoot=(await f.read(f.t)).data.subarray(2712,2744)
  const cross=await packet(f,newRoot,o,{next:true})
  await no('missing next tree',[cross.tx[0],cross.tx[1].slice(0,-1)])
  const y=await f.send('cross_tree',cross.tx)
  const positions=y.events.filter(b=>b[7]===1).map(b=>[b.readUInt32LE(8),Number(b.readBigUInt64LE(12))])
  assert.deepEqual(positions,[[0,full-1],[1,0]])
  assert.equal((await f.read(f.config)).data.readUInt32LE(84),1)
  const finalRoot=(await f.append(1)).events[0].subarray(20)
  assert.equal((await f.read(f.t)).data.readUInt32LE(12),full)
  const b=await f.append(1,1)
  assert.deepEqual(b.events[0].subarray(20),buf(merkle([v.node]).root))
  await no('retired tree as current',f.depositIx(1,2000,v.partial,memo[0]))
  await f.send('old_tree_exit',(await packet(f,finalRoot,o,{j:1})).tx)
  await f.append(2,1)
}
async function actors(f){
  const no=reject(f)
  await no('repeat init',f.init)
  await no('duplicate registration',f.register)
  await no('not guardian',ix(cat(13,1,1),s(f.payee),w(f.config)))
  await no('second selora assignment',ix(cat(13,2,u32(2)),s(f.p),w(f.config)))
  await no('guardian transfer zero',ix(cat(13,3,sys),s(f.p),w(f.config)))
  await no('unknown admin',ix(cat(13,6,1),s(f.p),w(f.config)))
  await no('fake event',ix(f.events[0],s(f.event)))
  await no('unsigned event',ix(f.events[0],r(f.event)))
  const dep=(n=1000n,part=v.partial,m=memo[0],lock=0)=>f.depositIx(1,n,part,m,lock)
  for(const [label,tx] of [
    ['zero',dep(0)],['below minimum',dep(999)],['wallet cap',dep(500000001)],
    ['non-canonical',dep(1000,cat(u64(0xffffffff00000001n),Buffer.alloc(24)))],
    ['memo',dep(1000,v.partial,Buffer.alloc(257))],['lock SOL',dep(1000,v.partial,memo[0],1)],
    ['unsigned',meta(dep(),0,null,1)],['readonly tree',meta(dep(),2,null,0)],
    ['readonly vault',meta(dep(),3,null,0)],['readonly dep',meta(dep(),7,null,0)],
    ['duplicate state',meta(dep(),7,f.t)],['payer as vault',meta(dep(),3,f.p)]
  ])await no(label,tx)
  const config=await f.read(f.config)
  await f.set(entry(f.config,token,config.lamports,config.data))
  await no('config wrong owner',dep())
  await f.set(entry(f.config,program,config.lamports,config.data))
  await f.set(entry(f.vault,sys,rent(0)+888888n))
  await f.admin(cat(0,u64(1000),u64(500000000),u64(888889)))
  await no('total cap',dep())
  await f.admin(cat(0,u64(1000),u64(500000000),u64(1000000000)))
  await f.set(entry(f.dep,sys,1))
  await f.deposit(1,100000000,v.partial,memo[0])
  assert.equal((await f.read(f.dep)).data.readBigUInt64LE(8),100000000n)
  assert.equal((await f.read(f.vault)).lamports,rent(0)+100888888n)
  await no('cumulative cap',dep(400000001))
  await no('queue overread',f.appendIx(2))
  await no('wrong tree',flip(f.appendIx(1),1))
  const root=(await f.append(1)).events[0].subarray(20)
  await no('pin unknown',pinIx(f,random()))
  await f.send('pin',pinIx(f,root))
  await no('unpin another',meta(pinIx(f,root,12),0,f.payee))
  return root
}

async function sessions(f,root){
  const no=reject(f),o=exit(f),b=pv(root,o)
  const x=f.pieces(null,b),y=f.pieces(null,pv(root,o))
  const before=(await f.read(f.p)).lamports
  await f.send('begin0',x.begin[0])
  assert.equal(before-(await f.read(f.p)).lamports,rent(6744))
  await no('duplicate begin',x.begin[0])
  await no('payer mismatch',meta(x.queries[0],0,f.payee))
  await no('wrong proof',meta(y.queries[0],1,x.session))
  await no('bit 35',ix(cat(4,35,random()),s(f.p),w(x.session)))
  await f.send('query',x.queries[17])
  await f.send('query',x.queries[17])
  assert.equal((await f.read(x.session)).data.readBigUInt64LE(88),1n<<17n)
  assert((await f.call({ix:x.queries.slice(0,-1)})).ok)
  const tx=f.finishIx(x.digest,b,o,memo)
  await no('missing bit',tx)
  await no('close theft',meta(end(f,x),0,f.payee))
  await no('close early',end(f,x,1))
  await f.time(now+3600);await no('hour boundary',end(f,x,1))
  await f.time(now+3601)
  await f.send('close_session',end(f,x,1))
  assert.equal((await f.read(f.p)).lamports,before)
  await f.time(now)
  await no('closed query',x.queries[34])
  await f.send('begin0',x.begin[0])
  assert.equal((await f.read(x.session)).data.readBigUInt64LE(88),0n)
  const revival=await f.call({ix:[end(f,x),x.queries[34]]})
  assert(!revival.ok&&revival.err.includes('(1,'))
  bad.push(['same transaction revival',revival.err])
  await f.send('payer_close',end(f,x))
}

async function spends(f,root){
  const no=reject(f),o=buy(f),n=random()
  const x=await packet(f,root,o,{n})
  for(const offset of [0,1,5,13,17,25,33,34,66,67,83,115,123,157,219,281])
    await no('trade ext byte '+offset,flip(x.tx,33+offset))
  await no('route pool',meta(x.tx,13,random()))
  await no('route treasury',meta(x.tx,11,f.recipient))
  await no('finish digest',flip(x.tx,1))
  await no('alias nf pages',meta(x.tx,8,f.t))
  await no('finish short',[x.tx[0].slice(0,-2),x.tx[1]])
  await no('finish trailing',[x.tx[0]+'00',x.tx[1]])
  const tagged=await packet(f,root,{...exit(f),recipient:f.treasury})
  await no('session mix',meta(x.tx,7,makeSession(f.p,tagged.digest)))
  const pk=await packet(f,root,exit(f),{n})
  for(const i of [0,1,5,13,45,53,85,95,157])await no('exit ext byte '+i,flip(pk.tx,33+i))
  const prev=(await f.read(f.vault)).lamports
  const saved=await f.read(f.vata)
  const different=random();different.set(n.subarray(0,16))
  for(const [label,over,opts] of [
    ['expired',{deadline:now-1}],['executor',{executor:f.payee}],['tiny',{amountIn:10}],
    ['input overflow',{relayFee:2n**64n-1n}],['pair',{assetOut:1}],['trigger high',{triggerKind:2,triggerPrice:500000000001n}],
    ['trigger low',{triggerKind:1,triggerPrice:490000000000n}],['trigger unknown',{triggerKind:3}],
    ['insufficient net',{minOut:99999999}],['partial debit',{venue:2}],['no output',{venue:3}],
    ['same nf',{}, {n,z:n}],['same prefix',{}, {n,z:different}],['fee',{}, {bps:20}],
    ['unlock',{}, {day:21001}],['treeId',{}, {tree:1}],['wrong partial',{}, {change:b=>b[288]^=1}],
    ['bad limbs',{}, {change:b=>b[48]=1}],['empty change',{}, {change:b=>b.fill(0,224,256)}],
    ['ext high bits',{}, {change:b=>b[68]=1}],['u32 truncation',{}, {change:b=>b[4]=1}],
    ['noncanonical nf',{}, {change:b=>b.fill(255,160,168)}]
  ]){
    const row=await packet(f,root,{...o,...over},opts)
    await no(label,row.tx)
    assert.equal((await f.read(makeSession(f.p,row.digest))).lamports,rent(6744))
  }
  assert.equal((await f.read(f.vault)).lamports,prev)
  assert.deepEqual(await f.read(f.vata),saved)
  await no('exit relay exceeds amount',(await packet(f,root,{...exit(f),relayFee:50000})).tx)
  // 两份独立 Session 同时到达，写锁串行处理，只有一份能占用该 nf。
  await f.send('buy',x.tx,false,{dry:true})
  const [win,lose]=await Promise.all([f.send('buy',x.tx),no('competing finish',pk.tx)])
  assert(win.ok&&lose.err.includes('13001'))
  await no('repeated finish',x.tx)
  await no('replay proof',(await packet(f,root,o,{n,z:x.b.subarray(192,224)})).tx)
  await f.append(3)
  const sell={...o,amountIn:1000000n,assetIn:2,assetOut:1}
  await f.send('sell',(await packet(f,root,sell)).tx)
  await f.append(3)
  const same=random();same.set(n.subarray(0,2))
  const z=random();z.set(n.subarray(0,2))
  const before=(await f.read(page(n))).data.length
  await f.admin(cat(1,1))
  await no('paused',f.depositIx(1,2000,v.partial,memo[0]))
  await f.send('exit',(await packet(f,root,exit(f),{n:same,z})).tx)
  assert.equal((await f.read(page(n))).data.length,before+32)
  await f.append(2)
  await f.admin(cat(1,0))
  await f.deposit(2,2000000,v.partial,memo[0],1)
  await f.append(1)
  await f.send('exit_token',(await packet(f,root,{...exit(f),asset:2})).tx)
  await f.append(2)
}
async function meters(f,root){
  const no=reject(f)
  const chain=meter(4096)
  const o={amount:4097000n,root:chain.root,units:4096,unitLamports:1000,payee:f.payee,
    expiresAt:now+100,executor:f.p,relayFee:1000,partialRefund:v.partial}
  for(const [label,over] of [['too many units',{units:4097}],['zero unit',{unitLamports:0}],
    ['meter overflow',{unitLamports:2n**64n-1n}],['meter mismatch',{amount:4097001}],['expired meter',{expiresAt:now}]])
    await no(label,(await packet(f,root,{...o,...over})).tx)
  const tx=(await packet(f,root,o)).tx
  for(const i of [0,1,9,41,43,51,83,91,123,131,165,227,289])await no('meter ext byte '+i,flip(tx,33+i))
  await f.send('meter_open',tx)
  const close=f.closeIx(o.root,4096,chain.reveal(4096))
  await no('unsigned payee',meta(close,0,null,1))
  await no('wrong payee',meta(close,0,f.p))
  await no('wrong preimage',flip(close,3))
  await no('overclaim',flip(close,1))
  await no('refund too early',f.closeIx(o.root,0,null,true))
  const before=await f.read(f.payee)
  await f.close(o.root,4096,chain.reveal(4096))
  assert.equal((await f.read(f.payee)).lamports-before.lamports,4096000n)
  await no('duplicate close',close)
  await no('same chain reopened',(await packet(f,root,o)).tx)
  const second={...o,root:meter(4096).root}
  await f.send('meter_open',(await packet(f,root,second)).tx)
  await f.time(now+101)
  await no('late payee',f.closeIx(second.root,0,second.root))
  await f.admin(cat(1,1))
  await f.close(second.root,0,null,true)
  await no('second refund',f.closeIx(second.root,0,null,true))
  await f.time(now);await f.admin(cat(1,0))
  await f.append(5)
}
export async function rules(){
  const f=await fixture(false,true)
  try{
    const root=await actors(f)
    await sessions(f,root)
    await spends(f,root)
    await meters(f,root)
    await boundaries(f,root)
    await f.admin(cat(3,f.payee))
    await f.admin(cat(1,0),true)
    await f.admin(cat(4),false,f.payee)
    await f.admin(cat(1,0),true,f.payee)
  }finally{await f.stop()}
}
