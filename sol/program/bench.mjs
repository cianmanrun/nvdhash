import assert from 'node:assert/strict'
import fs from 'node:fs'
import {externalHash,orderBytes,chain} from '../client/order.mjs'
import {merkle,owner,partial,nf,dayNf,pack,zero} from '../client/hash.mjs'
import {buf,cat,u16,u32,u64,program,random,rent,page,entry,ix} from './host.mjs'
import {fixture} from './testlib.mjs'
import {production} from './market.mjs'
export const v=JSON.parse(fs.readFileSync(new URL('../client/vectors.json',import.meta.url)))
export const memo=v.ext.trade.memos
export const now=1814400000
export const exit=f=>({asset:1,amount:50000n,recipient:f.recipient,deadline:now+1000,executor:f.p,relayFee:1000})
export const buy=f=>({assetIn:1,assetOut:2,amountIn:1000000n,minOut:1,deadline:now+1000,venue:1,pool:f.pool,
  triggerKind:0,triggerPrice:0,executor:f.p,relayFee:1000,partialOut:v.partial})
export function pv(root,o,opts={}){
  const {m=memo.slice(0,o.recipient?2:3),n=random(),z=random(),day=0,tree=0,bps=25}=opts
  const ext=buf(externalHash(program,o,m))
  const a=BigInt(o.amount??o.amountIn)
  return cat(...[o.asset??o.assetIn??1,0,0,day,a&0xffffffffn,a>>32n,0,bps,...Array.from({length:8},(_,i)=>ext.readUInt32LE(i*4))].map(u64),
    root,n,z,v.leaf,v.node,o.partialOut??o.partialRefund??v.partial,u64(tree))
}
export async function packet(f,root,o,opts={}){
  const b=pv(root,o,opts)
  if(opts.change)opts.change(b)
  const digest=await f.begin(null,b)
  const tx=f.finishIx(digest,b,o,opts.m??memo,opts)
  return {tx,b,digest}
}
async function vectors(f){
  const sk=v.sk.map(BigInt)
  assert.equal(pack(owner(sk)),v.pk)
  assert.equal(partial(owner(sk),v.rho.map(BigInt)),v.partial)
  assert.equal(nf(sk,v.leaf,v.index,v.treeId),v.nf)
  assert.equal(dayNf(sk,v.leaf,v.index,v.treeId,v.day),v.dayNf)
  assert.deepEqual(zero,v.zero)
  for(const x of Object.values(v.ext)){
    assert.deepEqual(buf(orderBytes(x.order)),buf(x.orderBytes))
    assert.equal(externalHash(v.programId,x.order,x.memos),x.hash)
  }
  for(const x of v.meter){
    const m=chain(x.units,x.x0)
    assert.equal(m.root,x.root)
    assert.equal(m.reveal(x.k),x.preimage)
  }
  const measure=async d=>{
    const x=await f.call({ix:[ix(d)],dry:true})
    assert(x.ok,x.err);return x
  }
  const node=await measure(cat(240,v.left,v.right)),base=await measure(cat(242,v.left,v.right))
  assert.deepEqual(node.ret,buf(v.node))
  assert.deepEqual((await measure(cat(241,v.partial,u32(v.assetId),u32(v.unlockDay),u64(v.amount)))).ret,buf(v.leaf))
  return {node:node.cu,baseline:base.cu,diff:node.cu-base.cu}
}
async function batch(f){
  const rows=[]
  for(const start of [0,524287]){
    const d=Buffer.alloc(10904);d[0]=3;d.writeUInt32LE(start+64,8);d.writeUInt32LE(start,12)
    for(let j=0;j<20;j++)d.set(buf(v.left),24+32*j)
    for(let j=0;j<64;j++)d.set(buf(v.leaf),664+j*32)
    await f.set(entry(f.t,program,rent(d.length),d))
    const tryN=n=>f.call({ix:[f.appendIx(n)],dry:true})
    const one=await tryN(1)
    assert(one.ok,one.err)
    let lo=1,hi=65
    while(hi-lo>1){
      const i=(lo+hi)>>1
      if((await tryN(i)).ok)lo=i
      else hi=i
    }
    const best=await tryN(lo)
    if(!start)assert.deepEqual(best.events[0].subarray(20),buf(merkle(Array(lo).fill(v.leaf)).root))
    const more=lo===64?null:await f.call({ix:[f.appendIx(lo+1)],dry:true,limit:4000000})
    if(more)assert(more.ok&&more.cu>1400000,JSON.stringify(more))
    rows.push({start,one:one.cu,max:lo,cu:best.cu,next:more?.cu})
  }
  return rows
}
async function pages(f,root){
  const n=random(),z=random()
  z[0]=n[0]^128
  const {tx}=await packet(f,root,exit(f),{n,z})
  const init=await f.call({ix:[tx],dry:true})
  assert(init.ok,init.err)
  const rows=[]
  for(const count of [1,1000,5000,10000]){
    const fill=x=>{
      const d=Buffer.alloc(8+count*16)
      d[0]=7;d.set(u16(x.readUInt16BE()>>6),2)
      for(let i=0;i<count;i++){
        const pos=8+16*i
        d.set(x.subarray(0,2),pos)
        d.writeUInt32LE(i,pos+2)
      }
      return entry(page(x),program,rent(d.length),d)
    }
    await f.set(fill(n),fill(z))
    const res=await f.call({ix:[tx],dry:true})
    assert(res.ok,res.err)
    rows.push({count,both:res.cu,perPageIncrement:(res.cu- (rows[0]?.both??res.cu))/2})
  }
  await f.send('large_page_exit',tx)
  for(const x of [n,z]){
    const a=await f.read(page(x))
    assert.equal(a.data.length,160024)
    assert.equal(a.lamports,rent(160024))
    assert.deepEqual(a.data.subarray(-16),x.subarray(0,16))
  }
  return {first:init.cu,rows}
}
export async function benchmark(){
  const f=await fixture()
  const release=await fixture(true,false,production)
  try{
    const perm=await vectors(f)
    await f.deposit(1,50000000,v.partial,memo[0])
    const root=(await f.append(1)).events[0].subarray(20)
    const pagesResult=await pages(f,root)
    return {perm,nf:pagesResult,append:await batch(release)}
  }finally{await Promise.all([f.stop(),release.stop()])}
}
