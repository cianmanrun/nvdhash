// 只读 finalized，保留程序部署 slot、字节摘要和完整账户。
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {getAddressDecoder, getProgramDerivedAddress} from '@solana/kit'
import {DAMM_V2_MIGRATION_FEE_ADDRESS, DAMM_V2_PROGRAM_ID, deriveDbcPoolAuthority} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {derivePoolAuthority} from '@meteora-ag/cp-amm-sdk'
import {fileURLToPath} from 'node:url'
import settings from '../../config.json' with {type:'json'}

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
mkdirSync('fixtures',{recursive:true})
const pump='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'
const [global] = await getProgramDerivedAddress({programAddress:pump,seeds:['global']})
const rent='SysvarRent111111111111111111111111111111111'
const clock='SysvarC1ock11111111111111111111111111111111'
const programs=[settings.dbcProgram,DAMM_V2_PROGRAM_ID,'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL','MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr']
const hash=b=>createHash('sha256').update(b).digest('hex')
const bytes=a=>Buffer.from(a.data[0],'base64')
const save=(file,o)=>writeFileSync(file,JSON.stringify(o,null,2)+'\n')
let next=0
async function get(ids) {
  for(let i=0;i<5;i++) {
    await sleep(Math.max(0,next-Date.now()))
    next=Date.now()+650
    try {
      const r=await fetch('https://api.mainnet-beta.solana.com',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',params:[ids,{encoding:'base64',commitment:'finalized'}]}),
        signal:AbortSignal.timeout(45000)})
      if(!r.ok) throw Error('HTTP '+r.status)
      const {error,result}=await r.json()
      if(error) throw Error(error.message)
      return result
    } catch(e) {
      if(i===4) throw e
      console.warn(e.message)
      await sleep(11500)
    }
  }
}
const authorities=[await deriveDbcPoolAuthority(),await derivePoolAuthority()]
const keys=[global,rent,clock,settings.quote,...authorities,...DAMM_V2_MIGRATION_FEE_ADDRESS,...programs]
const {context:{slot},value}=await get(keys)
const accounts=Object.fromEntries(keys.map((k,i)=>[k,value[i]&&{...value[i],rentEpoch:undefined}]))
if(accounts[global].owner!==pump) throw Error('Unexpected pump.fun global account.')
const b=bytes(accounts[global])
const [tokens,sol,real,supply,feeBps]=[73,81,89,97,105].map(i=>b.readBigUInt64LE(i))
const pumpGlobal={global,tokens:String(tokens),sol:String(sol),real:String(real),supply:String(supply),feeBps:String(feeBps),
  startSol:Number(sol*supply)/Number(tokens)/1e9,graduationSol:Number(sol*real)/Number(tokens-real)/1e9}
console.log(slot,pumpGlobal)
const rentLamportsPerByte=Number(bytes(accounts[rent]).readBigUInt64LE(0))
const time=Number(bytes(accounts[clock]).readBigInt64LE(32))
const state={slot,time,rentLamportsPerByte,pumpGlobal,accounts}
save('fixtures/state.json',state)
const records={}
for(const id of programs) {
  const f='fixtures/'+id+'.so',p=accounts[id]
  if(!p?.executable) throw Error(id)
  let elf=bytes(p),address=id,deployed=0,readSlot=slot
  if(p.owner==='BPFLoaderUpgradeab1e11111111111111111111111') {
    address=getAddressDecoder().decode(elf.subarray(4))
    const {value:[a],context}=await get([address])
    readSlot=context.slot
    const raw=bytes(a)
    if(a.owner!==p.owner||raw.readUInt32LE()!==3) throw Error(address)
    deployed=Number(raw.readBigUInt64LE(4))
    if(deployed>slot) throw Error('The program changed after the snapshot.')
    elf=raw.subarray(45)
  }
  if(elf.readUInt32BE()!==0x7f454c46) throw Error('Invalid ELF for '+id)
  const sha256=hash(elf)
  records[id]={address,deployed,readSlot,sha256}
  if(!existsSync(f)||hash(readFileSync(f))!==sha256) writeFileSync(f,elf)
  console.log(id,deployed,elf.length)
}
save('fixtures/programs.json',records)
