import {createHash} from 'node:crypto'
import {writeFile,readFile} from 'node:fs/promises'
import manifest from '../pad/launch/fixtures/programs.json' with {type:'json'}
const entries=Object.entries(manifest)
const response=await fetch('https://api.mainnet-beta.solana.com',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(45000),
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',params:[entries.map(([,m])=>m.address),{commitment:'finalized',encoding:'base64'}]})})
if(!response.ok) throw Error('Mainnet read failed: '+response.status)
const {result}=await response.json()
for (const [i,[id,expected]] of entries.entries()) {
  const account=result.value[i]
  const bytes=Buffer.from(account.data[0],'base64').subarray(expected.deployed?45:0)
  const hash=buf=>createHash('sha256').update(buf).digest('hex')
  if(hash(bytes)!==expected.sha256) throw Error('Program has changed: '+id)
  const path=new URL('../pad/launch/fixtures/'+id+'.so',import.meta.url)
  const prev=await readFile(path).catch(()=>null)
  if(prev){ if(hash(prev)!==expected.sha256) throw Error('Existing fixture mismatch: '+id) }
  else await writeFile(path,bytes,{flag:'wx'})
  console.log(id,'verified at finalized slot',result.context.slot)
}
