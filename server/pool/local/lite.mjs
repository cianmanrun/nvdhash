import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempDisposableSync, mkdirSync, readFileSync, copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { signer } from '../sender.mjs'
import { base58, unbase58, decodeTransaction, transaction, message } from '../../../app/pool/wire.mjs'
import { pda } from '../../../app/pool/program.mjs'
import { zero } from '../protocol.mjs'

const swap=resolve(import.meta.dirname,'../../../sol/swap'), vm=join(swap,'target/debug/swap-vm.exe')
const file=resolve(swap,'../program/target/sbpfv3-solana-solana/release/selora.so')
export const available=existsSync(vm) && existsSync(file) && existsSync(join(swap,'fixtures/state.json'))
export async function lite() {
  const tmp=mkdtempDisposableSync(join(import.meta.dirname,'lite-')), cwd=tmp.path
  // 用换币任务已有的 LiteSVM 宿主。它从当前目录读取这两个固定路径。
  for(const folder of ['fixtures','target/sbpfv3-solana-solana/release']) mkdirSync(join(cwd,folder),{recursive:true})
  const json=f=>JSON.parse(readFileSync(join(swap,'fixtures',f)))
  const data=json('state.json')
  for(const name of ['programs.json','state.json',...Object.keys(json('programs.json')).map(x=>x+'.so')])
    copyFileSync(join(swap,'fixtures',name),join(cwd,'fixtures',name))
  copyFileSync(file,join(cwd,'target/sbpfv3-solana-solana/release/swap_probe.so'))
  const programId=base58(randomBytes(32)), w=signer(randomBytes(32)), payer=w.address
  const child=spawn(vm,[programId],{cwd,windowsHide:true,env:{...process.env,RAYON_NUM_THREADS:'2',RUST_LOG:'off'}})
  const closed=new Promise(resolve=>child.once('close',resolve))
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let error='', tail=Promise.resolve()
  child.stderr.on('data',d=>{error+=d.toString().slice(0,350)})
  async function stop(){ child.stdin.end();await closed;tmp.remove() }
  function ask(q) {
    const r=tail.then(async()=>{
      if(q) child.stdin.write(JSON.stringify(q)+'\n')
      const v=await lines.next()
      if(v.done) throw Error('LiteSVM: '+error)
      return JSON.parse(v.value)
    })
    tail=r.catch(()=>{})
    return r
  }
  try {
    const {blockhash}=await ask()
    const status=new Map(), sent=[], sessions=new Set()
    let slot=data.slot
    const rent=n=>data.rentLamportsPerByte*(n+128)
    const read=async keys=>(await ask({get:keys})).accounts.map(a=>a && ({
      owner:a.owner,lamports:Number(a.lamports),data:[a.data,'base64'],executable:false}))
    async function rpc(method,params=[]) {
      const [x]=params
      switch(method) {
        case 'getAccountInfo':return {value:(await read([x]))[0]}
        case 'getMultipleAccounts':return {context:{slot},value:await read(x)}
        case 'getFeeForMessage':return {value:5000}
        case 'getProgramAccounts': {
          const keys=[...sessions], list=await read(keys)
          return list.flatMap((a,i)=>{
            if(!a || a.owner!==x) return []
            const b=Buffer.from(a.data[0],'base64')
            for(const f of params[1].filters) {
              if(f.dataSize && b.length!==f.dataSize) return []
              if(f.memcmp) {
                const p=unbase58(f.memcmp.bytes), at=f.memcmp.offset
                if(!b.subarray(at,at+p.length).equals(p)) return []
              }
            }
            return [{pubkey:keys[i],account:a}]
          })
        }
        case 'getMinimumBalanceForRentExemption':return rent(x)
        case 'getBalance':return {value:(await read([x]))[0]?.lamports??0}
        case 'getLatestBlockhash':return {value:{blockhash,lastValidBlockHeight:slot+150}}
        case 'getSignatureStatuses':return {value:x.map(sig=>status.get(sig)??null)}
        case 'getRecentPrioritizationFees':return [{slot,prioritizationFee:500}]
        case 'getBlockHeight':return slot
        case 'simulateTransaction': {
          const r=await ask({save:true,tx:x})
          await ask({reset:true})
          if(r.error) throw Error('Simulation '+r.error+' '+r.cu+' '+r.logs.slice(-4).join(' '))
          return {value:{err:null}}
        }
        case 'sendTransaction': {
          const buf=Buffer.from(x,'base64'), t=decodeTransaction(buf), sig=base58(t.signature)
          if(status.has(sig)) return sig
          const r=await ask({tx:x})
          if(r.error) throw Error('LiteSVM '+r.error+' '+r.cu+' '+r.logs.slice(-4).join(' '))
          if(t.instructions[0].programId===programId && t.instructions[0].data[0]===3)
            sessions.add(t.instructions[0].keys[1].pubkey)
          status.set(sig,{slot:++slot,confirmationStatus:'finalized',err:null})
          sent.push({op:t.instructions[0].data[0],cu:r.cu,fee:r.fee,size:buf.length})
          return sig
        }
        default:throw Error(method)
      }
    }
    const send=async instructions=>{
      const m=message({instructions,payer,blockhash,heapSize:262144})
      return rpc('sendTransaction',[Buffer.from(transaction(m,w.sign(m))).toString('base64')])
    }
    const account=(n,b=Buffer.alloc(0),owner=programId)=>({owner,lamports:n,data:b.toString('base64')})
    const cfg=Buffer.alloc(112), tree=Buffer.alloc(2712), treasury=base58(randomBytes(32))
    cfg[0]=1;cfg.set(unbase58(payer),8);cfg.set(unbase58(treasury),40);cfg[72]=50;cfg[76]=2
    cfg.writeBigUInt64LE(1000n,88);cfg.writeBigUInt64LE(5000000000n,96);cfg.writeBigUInt64LE(10000000000n,104)
    tree[0]=3
    await ask({set:{[payer]:account(10000000000,undefined,zero),[treasury]:account(1000000,undefined,zero),
      [pda(programId,'config')]:account(rent(112),cfg),[pda(programId,'tree',Buffer.alloc(4))]:account(rent(10904),tree),
      [pda(programId,'vault')]:account(rent(0),undefined,zero)}})
    const seedToken=async(key,mint,token,n)=>{
      const b=Buffer.alloc(165)
      b.set(unbase58(mint));b.set(unbase58(payer),32);b.writeBigUInt64LE(n,64);b[108]=1
      await ask({set:{[key]:account(rent(165),b,token)}})
    }
    return {rpc,send,stop,seedToken,wallet:w,programId,payer,sent,market:data.cases.find(x=>x.venue===3),time:data.time}
  } catch(e) {await stop();throw e}
}
