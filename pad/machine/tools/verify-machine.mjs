import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { attest } from '../client/verify.js'
import { gpuChallenge } from '../client/gpu.js'
import { unbase58 } from '../client/wire.js'

const [address,composeHash,appId,bootHash,dir] = process.argv.slice(2)
if (!dir || !/^https:\/\/[a-z0-9.-]+$/.test(address) || new URL(address).origin!==address ||
    !/^[a-f0-9]{40}$/.test(appId) || ![composeHash,bootHash].every(x=>/^[a-f0-9]{64}$/.test(x)))
  throw Error('Expected an HTTPS origin, approved composeHash, appId, bootHash and a new evidence directory.')
const policy = {composeHash,appId,bootHash,gpu:'nvidia'}
await mkdir(dir,{mode:0o700})
const save = (name,bytes)=>writeFile(join(dir,name),bytes,{flag:'wx',mode:0o600})
let first
for (const prefix of ['01','02']) {
  const peer = await attest(address,policy,async proof=>{
    const instance = p=>p.event_log.find(e=>e.event==='instance-id').event_payload
    if (first && (first.request_nonce===proof.request_nonce || first.machine!==proof.machine || first.box!==proof.box ||
        instance(first)!==instance(proof) || first.gpu.boot[0].evidence!==proof.gpu.boot[0].evidence))
      throw Error('The machine identity or challenge is inconsistent.')
    first ??= proof
    const binding = createHash('sha512').update('selora/machine/attest/v1\0').update(unbase58(proof.machine))
      .update(proof.box,'hex').update(proof.request_nonce,'hex').digest()
    await save(prefix+'-nonce.txt',await gpuChallenge(binding))
    await save(prefix+'-fresh.json',Buffer.from(proof.gpu.fresh[0].evidence,'hex'))
    await save(prefix+'-proof.json',JSON.stringify(proof))
  })
  if (peer.gpu !== 'nvidia') throw Error('GPU proof required.')
}
const status = await fetch(address+'/status',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})
const s = await status.json()
if (!status.ok || s.machine !== first.machine || s.device !== 'cuda' || !(s.vramBudget>0))
  throw Error('Unexpected machine status.')
console.log(JSON.stringify([{publicKey:first.machine,address,...policy,mint:null}]))
