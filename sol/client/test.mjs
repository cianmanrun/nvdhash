import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {check,withProof} from '../circuit/build.mjs'
import {testMemo} from './memo-test.mjs'
import {testSplit} from './split-test.mjs'
import {vectors} from './vectors.mjs'
import * as c from './index.mjs'
import {keccak_256 as hash} from './noble/sha3.js'
import {hex,bytes,join,le} from './codec.mjs'
import {P,pack,unpack,zero} from './hash.mjs'

const file=name=>new URL(name,import.meta.url)
const json=name=>JSON.parse(readFileSync(file(name)))
const time=()=>performance.now()
const ms=t=>Number((time()-t).toFixed(2))
const median=xs=>[...xs].sort((a,b)=>a-b)[xs.length>>1]
const flip=(b,i)=>{const x=Uint8Array.from(b);x[i]^=1;return x}
const no=e=>typeof e.code==='string'
const v=json('vectors.json')
const order=k=>({...v.ext[k].order})
const {programId}=v

// 每种证明单独启动空进程，不把刚出证明的峰值算到验证器上。
async function measure(day){
  const {proof,publicInputs}=JSON.parse(readFileSync(0,'utf8'))
  const verify=day?c.verifyDay:c.verify
  const rss=process.memoryUsage.rss(),start=time()
  assert.equal(await verify(proof,publicInputs),true)
  const coldMs=ms(start),after=process.memoryUsage.rss(),warm=[]
  for(let i=0;i<5;i++){
    const t=time()
    assert.equal(await verify(proof,publicInputs),true)
    warm.push(ms(t))
  }
  console.log(JSON.stringify({coldMs,warmMs:median(warm),warm,firstRssDelta:after-rss,firstRss:after,peakRss:process.resourceUsage().maxRSS*1024}))
}
function profile({proof,publicInputs},day){
  return JSON.parse(withProof(process.execPath,[fileURLToPath(import.meta.url),day?'--day':'--spend'],
    JSON.stringify({proof,publicInputs})))
}
function fixed(){
  assert.deepEqual(vectors(),v)
  assert.equal(c.merkle([]).root,v.emptyRoot)
  assert.equal(hex(hash(new Uint8Array())), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470')
  const sk=v.sk.map(BigInt)
  const ids=[v.nf,v.dayNf,c.dayNf(sk,v.leaf,v.index,v.treeId,0),c.dayNf(sk,v.leaf,v.index,v.treeId,v.day+1)]
  assert.equal(new Set(ids).size,4)
  for(const x of ids)assert.equal(pack(unpack(x)),x)
  assert.throws(()=>unpack(join(le(P,8),new Uint8Array(24))),no)
  for(const {root,x0,units,k,preimage} of v.meter){
    let x=bytes(x0)
    for(let i=0;i<units;i++){
      if(i===units-k)assert.equal(hex(x),preimage)
      x=hash(x)
    }
    assert.equal(hex(x),root)
  }
  const m=c.meter(5)
  assert.equal(m.reveal(0),m.root)
  for(let k=1;k<=5;k++)assert.equal(hex(hash(bytes(m.reveal(k)))),m.reveal(k-1))
  for(const k of [-1,6,1.5])assert.throws(()=>m.reveal(k),no)
  for(const k of [0,-1,4097])assert.throws(()=>c.meter(k),no)
  for(const [type,{order:o,orderBytes,memos,hash:h}] of Object.entries(v.ext)){
    const raw=c.orderBytes(o)
    assert.equal(hex(raw),orderBytes)
    assert.equal(raw.length,{trade:155,exit:93,meter:163}[type])
    assert.equal(c.externalHash(programId,raw,memos),h)
    assert.notEqual(c.externalHash(flip(bytes(programId),0),o,memos),h)
    for(let i=1;i<raw.length;i++)assert.notEqual(c.externalHash(programId,flip(raw,i),memos),h)
    for(let i=0;i<memos.length;i++){
      const changed=memos.slice()
      changed[i]=flip(bytes(memos[i]),10)
      assert.notEqual(c.externalHash(programId,o,changed),h)
    }
  }
  assert.equal(hex(c.orderBytes({...order('exit'),deadline:-1}).subarray(45,53)),'0xffffffffffffffff')
  for(const bad of [{amount:1n<<64n},{deadline:1n<<63n},{asset:0},{amount:2**53}])
    assert.throws(()=>c.orderBytes({...order('exit'),...bad}),no)
  assert.throws(()=>c.orderBytes({...order('trade'),triggerPrice:1n<<128n}),no)
  const buy={...order('trade'),amountIn:10001n,relayFee:10n}
  assert.deepEqual(c.amounts(buy,2033,25),{swapIn:9966n,gross:2033n,fee:25n,net:2033n})
  assert.deepEqual(c.amounts({...buy,assetIn:42,assetOut:1},5033,25),{swapIn:10001n,gross:5033n,fee:12n,net:5011n})
  assert.equal(c.amounts(order('meter')).net,17000n)
  assert.throws(()=>c.amounts({...order('meter'),units:16}),no)
  assert.throws(()=>c.amounts({...order('exit'),amount:5000}),no)
}
async function rejectBad(x,day){
  const p=bytes(x.proof),pv=bytes(x.publicInputs),verify=day?c.verifyDay:c.verify
  let count=0
  const bad=async(a,b)=>{assert.equal(await verify(a,b),false);count++}
  const t=time()
  for(const z of [undefined,null,{},false,1n,[],new Uint32Array(1),'0x0','0xgg','ff'.repeat(2000000),new Uint8Array(2**24)]){
    await bad(z,pv)
    await bad(p,z)
  }
  const oversizedMs=ms(t)
  for(const i of [0,1,95,96,328,3952,5552,p.length>>1,p.length-32,p.length-1])await bad(p.slice(0,i),pv)
  for(const i of [0,32,64,96,256,3864,5232,p.length>>1,p.length-1])await bad(flip(p,i),pv)
  for(let i=0;i<pv.length;i+=8)await bad(p,flip(pv,i))
  for(const i of [0,day?32:128,pv.length-8]){
    const non=pv.slice()
    non.set(le(P,8),i)
    await bad(p,non)
  }
  const non=p.slice()
  non.set(le(P,8),96)
  await bad(non,pv)
  await bad(join(p,new Uint8Array(32)),pv)
  await bad(join(p,new Uint8Array(320)),pv)
  await bad(p,join(pv,new Uint8Array(8)))
  await bad(p,pv.subarray(0,-1))
  await bad(x.proof.slice(0,-1)+'z',pv)
  assert.equal(await verify(p,pv),true)
  return {rejected:count,oversizedMs}
}
async function test(){
  const start=time(),interop=check()
  const info={node:process.version,spend:json('../circuit/spend.json'),day:json('../circuit/day.json'),runs:[]}
  fixed()
  await testMemo()
  const seed=await c.generateSeed(),other=await c.generateSeed()
  const events=[],leaves=[],tree=9
  function add(asset,unlockDay,leaf,amount,memo){
    events.push({type:'Note',tree,index:leaves.length,asset,unlockDay,leaf,amount,memo})
    leaves.push(leaf)
  }
  async function deposit(asset,amount,unlock=0){
    const {part,memo}=await c.prepareDeposit(seed,asset,amount,!!unlock)
    add(asset,unlock,c.leaf(part,asset,amount,unlock),amount,memo)
  }
  const notes=()=>c.recover(seed,events)
  const request=(inputs,order)=>({seed,programId,feeBps:25,inputs,order,leaves})
  async function spend(inputs,o,change0,received){
    const type=o.assetIn?'trade':o.recipient?'exit':'meter',stages=[]
    const t=time()
    const result=await c.prove({...request(inputs,o),change0},s=>stages.push(s))
    const {proof,publicInputs,memos,order}=result
    const run={type: type==='trade'?(o.assetIn===1?'buy':'sell'):type,ms:ms(t),proofBytes:bytes(proof).length}
    info.runs.push(run)
    assert.deepEqual(stages,c.stages)
    assert.equal(bytes(publicInputs).length,328)
    assert.equal(await c.verify(proof,publicInputs),true)
    const pv=bytes(publicInputs),words=unpack(pv,41),digest=i=>hex(pv.slice(8*i,8*i+32))
    const {asset,unlockDay}=inputs[0]
    const amount=BigInt(o.amountIn??o.amount)
    assert.deepEqual(words.slice(0,4),[BigInt(asset),0n,0n,BigInt(unlockDay)])
    assert.equal(words[4]+(words[5]<<32n),amount)
    assert.equal(words[6],0n)
    assert.equal(words[7],25n)
    assert.equal(hex(join(...words.slice(8,16).map(x=>le(x,4)))),c.externalHash(programId,order,memos))
    assert.equal(digest(16),c.merkle(leaves).root)
    assert.equal(words[40],BigInt(tree))
    const spent=[digest(20),digest(24)]
    inputs.forEach((n,i)=>assert.equal(spent[i],n.nf))
    assert.notEqual(spent[0],spent[1])
    const a=c.split(proof,publicInputs),b=c.programSplit(proof,publicInputs)
    interop(join(b.digest,...a.begin,...a.queries,...b.begin,...b.queries))
    for(const m of memos)assert.equal(bytes(m).length,60)
    events.push({type:'Spent',nf:spent})
    for(let j=0;j<2;j++)add(asset,unlockDay,digest(28+4*j),0n,memos[j])
    if(type!=='exit'){
      assert.equal(digest(36),order.partialOut??order.partialRefund)
      add(o.assetOut??1,0,c.leaf(digest(36),o.assetOut??1,received),received,memos[2])
    }
    return result
  }
  await deposit(1,100000000n)
  const input=await notes()
  const trade=order('trade')
  const req=request(input,trade)
  for(const change of [{seed:other},{leaves:[]},{inputs:[...input,...input]},{inputs:[]},{feeBps:10000},
    {inputs:[{...input[0],rho:[0n,0n,0n]}]},{order:{...trade,amountIn:100000001n}},{order:{...trade,assetIn:3}}])
    await assert.rejects(c.prove({...req,...change}),no)
  const x=await spend(input,trade,3000000n,8800000n)
  testSplit(x)
  info.spendVerify={...profile(x,false),...await rejectBad(x,false)}
  const after=await notes()
  assert.deepEqual(after.map(n=>n.amount),[3000000n,7000000n,8800000n])
  const meter=order('meter')
  meter.root=c.meter(meter.units).root
  await spend(after.slice(0,2),meter,undefined,11000n)
  assert.deepEqual((await notes()).map(n=>n.amount),[8800000n,9978000n,11000n])
  await spend([after[2]],{...order('exit'),amount:8800000n})
  assert.deepEqual((await notes()).map(n=>n.amount),[9978000n,11000n])

  const amount=2n**32n+1n,tier=2n**32n-1n,day=v.day
  await deposit(42,amount,v.unlockDay)
  const note=(await notes()).at(-1)
  assert.equal(note.unlockDay,v.unlockDay)
  const claim={seed,note,leaves,tier,day}
  for(const change of [{seed:other},{tier:amount+1n},{day:v.unlockDay},{day:v.unlockDay+1},{tier:1n<<64n},
    {day:2**32},{tier:P},{note:{...note,amount:amount+(1n<<64n)}},{leaves:leaves.map(()=>zero[0])}])
    await assert.rejects(c.proveDay({...claim,...change}),no)
  const stages=[],t=time()
  const y=await c.proveDay(claim,s=>stages.push(s))
  info.runs.push({type:'day',ms:ms(t),proofBytes:bytes(y.proof).length})
  assert.deepEqual(stages,c.stages)
  const k=await c.keys(seed),pv=unpack(y.publicInputs,13)
  const nf=c.dayNf(k.sk,note.leaf,note.index,tree,day)
  assert.deepEqual(pv,[42n,tier,0n,BigInt(day),...unpack(c.merkle(leaves).root),9n,...unpack(nf)])
  assert.notEqual(nf,note.nf)
  assert.equal(await c.verifyDay(y.proof,y.publicInputs),true)
  assert.equal(await c.verifyDay(y.proof,pack([...pv.slice(0,9),...unpack(note.nf)])),false)
  for(const a of [x,y])for(const b of [x,y]){
    assert.equal(await c.verify(a.proof,b.publicInputs),a===x&&b===x)
    assert.equal(await c.verifyDay(a.proof,b.publicInputs),a===y&&b===y)
  }
  info.dayVerify={...profile(y,true),...await rejectBad(y,true)}
  // 同一张已锁叶子的到期卖出。这里仅模拟到期，实际时钟检查在 finish。
  const sell=await spend([note],{...trade,assetIn:42,assetOut:1,amountIn:amount,minOut:1,triggerKind:0,triggerPrice:0},undefined,75000n)
  const sp=unpack(sell.publicInputs,41)
  assert.deepEqual(sp.slice(16,20),pv.slice(4,8))
  assert.equal(pack(sp.slice(20,24)),note.nf)
  sp.splice(20,4,...pv.slice(9,13))
  assert.equal(await c.verify(sell.proof,pack(sp)),false)
  assert.deepEqual((await notes()).map(n=>n.amount),[9978000n,11000n,75000n])
  const elapsed=info.runs.filter(r=>r.type!=='day').map(r=>r.ms).sort((a,b)=>a-b)
  info.medianSpendMs=Number(((elapsed[1]+elapsed[2])/2).toFixed(2))
  info.totalMs=ms(start)
  writeFileSync(file('../circuit/test.json'),JSON.stringify(info,null,2)+'\n')
  console.log(JSON.stringify(info,null,2))
}
if(process.argv[2]==='--day'||process.argv[2]==='--spend')await measure(process.argv[2]==='--day')
else await test()
