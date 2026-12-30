// 一次 finalized 只读快照。程序和 ProgramData 在同一 slot 读取，不覆盖 VM 夹具。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { getAddressDecoder } from '@solana/kit'
import programs from '../fixtures/programs.json' with {type:'json'}

const output=process.argv[2]
if (!output || existsSync(output)) throw Error('Specify an unused snapshot path.')
const ids=['dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN','cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG']
const endpoint='https://api.mainnet-beta.solana.com'
const loader='BPFLoaderUpgradeab1e11111111111111111111111'
const hash=b=>createHash('sha256').update(b).digest('hex')
const data=account=>Buffer.from(account.data[0],'base64')
const keys=ids.flatMap(id=>[id,programs[id].address])
const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
  headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',
    params:[keys,{encoding:'base64',commitment:'finalized'}]})})
if(!response.ok) throw Error('RPC HTTP '+response.status)
const {result,error}=await response.json()
if(error) throw Error('RPC '+error.code)
const records=ids.map((id,i)=>{
  const [program,account]=result.value.slice(2*i,2*i+2),snapshot=programs[id]
  const header=data(program), raw=data(account)
  if(!program.executable || program.owner!==loader || header.readUInt32LE()!==2 ||
    getAddressDecoder().decode(header.subarray(4))!==snapshot.address || account.owner!==loader ||
    account.executable || raw.readUInt32LE()!==3 || raw.readUInt32BE(45)!==0x7f454c46) throw Error('Unexpected program account '+id)
  const local=readFileSync(new URL('../fixtures/'+id+'.so',import.meta.url)),live=raw.subarray(45)
  const deployed=Number(raw.readBigUInt64LE(4)),sha256=hash(live),localSha256=hash(local)
  return {id,snapshot,localSha256,localBytes:local.length,deployed,sha256,bytes:live.length,
    programDataSha256:hash(raw),same:sha256===localSha256 && localSha256===snapshot.sha256 && snapshot.deployed===deployed}
})
const report={endpoint,at:new Date().toISOString(),commitment:'finalized',slot:result.context.slot,records}
writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(report)
if(records.some(r=>!r.same)) process.exitCode=1
