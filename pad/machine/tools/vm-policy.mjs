import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { bytes, hash } from '../client/cert.js'
import { gpuChallenge, gpuDevice } from '../client/gpu.js'
import { requestVmEvidence, verify, vmHash } from '../client/verify.js'
import { hashRE, unbase58, utf8 } from '../client/wire.js'

const usage = 'Expected an HTTPS origin or --address ORIGIN [--vm-hash HEX --gpu-ueid DECIMAL --key BASE58].'
function options(args) {
  const names = ['address','vm-hash','gpu-ueid','key']
  const {values,positionals,tokens} = parseArgs({args,tokens:true,allowPositionals:true,
    options:Object.fromEntries(names.map(k => [k,{type:'string'}]))})
  if (tokens.length !== Object.keys(values).length + positionals.length ||
      positionals.length !== (values.address === undefined ? 1 : 0)) throw Error(usage)
  const address = values.address ?? positionals[0]
  const {'vm-hash':vmHash,'gpu-ueid':gpuUeid,key:publicKey} = values
  if ([vmHash,gpuUeid,publicKey].every(v => v === undefined)) return {address}
  if (!hashRE.test(vmHash) || !/^[1-9][0-9]{0,49}$/.test(gpuUeid)) throw Error(usage)
  unbase58(publicKey)
  return {address,pins:{vmHash,gpuUeid,publicKey}}
}

// 仅构造待复核的候选值。首轮也要用同一验证器核验整份证明。
async function candidate({machine,box,gpu,intel_quote},nonce) {
  if (!hashRE.test(box) || typeof intel_quote !== 'string' || intel_quote.length > 131072) throw Error('Invalid VM evidence.')
  const binding = await hash('SHA-512',utf8('selora/machine/attest/v1\0'),unbase58(machine),bytes(box),bytes(nonce))
  const {ueid} = await gpuDevice(gpu.fresh,await gpuChallenge(binding))
  return {vmHash:await vmHash(bytes(intel_quote)),gpuUeid:ueid,publicKey:machine}
}

export async function run(args) {
  const {address,pins} = options(args)
  let policy, first
  for (let i = 0; i < 2; i++) {
    const {proof,nonce} = await requestVmEvidence(address)
    policy ??= {platform:'tdx-vm',gpu:'nvidia',...(pins ?? await candidate(proof,nonce))}
    const peer = await verify(proof,nonce,policy)
    if (first && (first.box !== peer.box || first.nonce === nonce ||
        first.evidence === proof.gpu.fresh[0].evidence)) throw Error('The VM changed or repeated a challenge.')
    first = {box:peer.box,nonce,evidence:proof.gpu.fresh[0].evidence}
  }
  if (!pins) console.error('Candidate only. Independently confirm vmHash, gpuUeid and publicKey before registration.')
  const {publicKey,platform,vmHash,gpu,gpuUeid} = policy
  return {publicKey,address,platform,vmHash,gpu,gpuUeid,mint:null}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await run(process.argv.slice(2)))) }
  catch {
    console.error('VM policy verification failed. ' + usage)
    process.exitCode = 1
  }
}
