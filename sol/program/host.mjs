import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {ed25519} from '@noble/curves/ed25519'
import {address,bytes,le} from '../client/codec.mjs'

const b=Buffer.from.bind(Buffer)
export const buf=x=>b(bytes(x)), hex=x=>b(x).toString('hex')
export const cat=(...a)=>Buffer.concat(a.map(x=>typeof x==='number'?b([x]):buf(x)))
export const u16=x=>b(le(x,2)),u32=x=>b(le(x,4)),u64=x=>b(le(x,8))
export const sys=Buffer.alloc(32),program=Buffer.alloc(32,41),market=Buffer.alloc(32,77)
export const addr=x=>b(address(x))
export const token=addr('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const associated=addr('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const loader=addr('BPFLoaderUpgradeab1e11111111111111111111111')
export const random=()=>randomBytes(32)
export const wallet=()=>generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).subarray(-32)
export const rent=n=>2575n*BigInt(n+128)
export function derive(id,...seeds){
  for(let i=255;i>=0;i--){
    const h=createHash('sha256')
    for(const x of seeds)h.update(x)
    const k=h.update(b([i])).update(id).update('ProgramDerivedAddress').digest()
    try{ed25519.ExtendedPoint.fromHex(k)}catch{return k}
  }
  throw Error('PDA')
}
export const pda=(...s)=>derive(program,...s)
export const ataKey=(owner,mint)=>derive(associated,owner,token,mint)
export const page=n=>pda('nf',u16(buf(n).readUInt16BE()>>6))
export const w=k=>[k,1],s=k=>[k,3],r=k=>[k,0]
export const entry=(k,owner=sys,lamports=0n,d=[])=>[hex(k),hex(owner),String(lamports),hex(d)]
export const ix=(d,...accounts)=>[hex(d),accounts.map(([k,v])=>[hex(k),v])]
export function mintData(){
  const d=Buffer.alloc(82)
  d[44]=6;d[45]=1;d.writeBigUInt64LE(100000000000n,36)
  return d
}
export function tokenData(mint,owner,n){
  const d=Buffer.alloc(165)
  d.set(mint);d.set(owner,32);d.writeBigUInt64LE(BigInt(n),64);d[108]=1
  return d
}
export const makeSession=(p,digest)=>pda('session',p,buf(digest))
export function vm(path){
  const child=spawn('target/debug/pool-vm.exe',[path,'target/sbpfv3-solana-solana/debug/pool_fixture.so'],
    {windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env,RUST_LOG:'off',RAYON_NUM_THREADS:'2'}})
  const q=[]
  const closed=new Promise(resolve=>child.on('close',resolve))
  let done=false
  child.on('exit',code=>{done=true;for(const x of q)x.reject(Error('Mollusk exit '+code))})
  createInterface({input:child.stdout}).on('line',line=>{
    const z=q.shift()
    try{
      const a=JSON.parse(line)
      a.events=a.events.map(buf);a.ret=buf(a.ret)
      z.resolve(a)
    }catch(e){z.reject(e)}
  })
  const call=msg=>new Promise((resolve,reject)=>{
    if(done)return reject(Error('Mollusk closed'))
    q.push({resolve,reject});child.stdin.write(JSON.stringify(msg)+'\n')
  })
  const read=async key=>{
    const out=await call({get:[hex(key)]})
    assert.ok(out.ok,out.err)
    const [[,owner,lamports,data]]=out.accounts
    return {owner:buf(owner),lamports:BigInt(lamports),data:buf(data)}
  }
  const set=async(...rows)=>{const out=await call({set:rows});assert.ok(out.ok,out.err)}
  return {call,read,set,time:time=>call({time}),async stop(){child.stdin.end();await closed}}
}
