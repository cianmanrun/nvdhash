import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const ds='Dstack-TEE/dstack/v0.6.9/'
const nv='NVIDIA/attestation-sdk/a67d0552f640d286d458bd30e56bff29bd96ecf1/'
const samples=nv+'nv-attestation-sdk-cpp/unit-tests/testdata/'
for (const [base,path,remote,want] of [
  ['dstack/dstack-0.6.9/','dstack/dstack-attest/tests/tdx_quote.bin',ds,'c42f9164325024bca2757bc8819b11879a0a369132ea4e2b7c85df4805ea72db'],
  ['dstack/dstack-0.6.9/','dstack/dstack-attest/tests/tdx_quote_collateral.json',ds,'149585524a3b020732bde9929403ed57769bd02dde1953899f1018acb5acdcec'],
  ['dstack/dstack-0.6.9/','sdk/simulator/attestation.bin',ds,'555709d537b1bb518f4d4584ec3639c9de96d8383f58542c5868078807babff2'],
  ['dstack/dstack-0.6.9/','dstack/dstack-util/tests/fixtures/gpu_attestation_h100.json',ds,'b969d546cc3781816167264cccaeff4b720d08012546a7fbd8f00f29e49fd4d7'],
  ['gpu-attest/','hopperAttestationReport.txt',samples,'6637193a75d34923cbbf5597741818c60e54db01476560f5815e96932179b1f5'],
  ['gpu-attest/','hopperCertChain.txt',samples,'6aaea7be4a70070c6abdd45cc07184988e7d13c7f2682cb49d049c6f9d232cae'],
  ['gpu-attest/','hopper_evidence.json',nv+'common-test-data/serialized_test_evidence/','d51f850c6647841c2051f621d6bf29c96f6391848c5b0b809e479c53f5e0cd8d']
]){
  const loc=fileURLToPath(new URL('../pad/machine/.cache/'+base+path,import.meta.url))
  let raw=await readFile(loc).catch(()=>null)
  const missing=!raw
  if(missing){
    const r=await fetch('https://raw.githubusercontent.com/'+remote+path,{signal:AbortSignal.timeout(24000)})
    if(!r.ok) throw Error(path+' HTTP '+r.status)
    raw=Buffer.from(await r.arrayBuffer())
  }
  if(createHash('sha256').update(raw).digest('hex')!==want) throw Error('Wrong digest for '+path)
  if(missing){await mkdir(dirname(loc),{recursive:true});await writeFile(loc,raw)}
  console.log('Verified',path)
}
