import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { gpuBoot, gpuChallenge, gpuDevice, gpuReport, verifyGpu } from '../client/gpu.js'
import { verify } from '../client/verify.js'
import { identity } from '../identity.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const encode = obj => Buffer.from(JSON.stringify(obj))
const bundle = (kind,raw) => [{vendor:'nvidia',format:'nvidia-nvattest-'+kind+'-json-v1',evidence:raw.toString('hex')}]
const fresh = rows => bundle('collect-evidence',encode(rows))
const boot = raw => bundle('boottime',raw)
function log(raw,delta={}) {
  const event = {version:3,provider:'nvidia',devices:1,cc_mode:'on',devtools:false,dbgstat:'disabled',
    secboot:true,evidence_sha256:sha(raw),...delta}
  return [{event:'gpu-policy-hash',event_payload:sha('{}')},
    {event:'gpu-attestation',event_payload:encode(event).toString('hex')},{event:'system-ready'}]
}

test('CUDA refuses a missing policy, a simulator and a CPU-only proof',async ()=>{
  await assert.rejects(identity({NODE_ENV:'production',INFERENCE_DEVICE:'cuda'}),/configuration/)
  await assert.rejects(identity({SELORA_GPU_ATTEST:'1',SELORA_SIM_SOCKET:'test'}),/configuration/)
  const nonce = 'aa'.repeat(32), proof = {request_nonce:nonce,simulator:false,box:nonce}
  for (const gpu of ['nvidia',true,false,'unknown'])
    await assert.rejects(verify(proof,nonce,{gpu}),/machine attestation/)
  await assert.rejects(verify({...proof,gpu:{},simulator:true},nonce,
    {gpu:'nvidia',simulator:true,simulatorRoot:nonce}),/machine attestation/)
})

test('GPU challenge and TDX report bind both keys, the caller nonce and exact evidence bytes',async ()=>{
  const binding = Buffer.alloc(64,1), payload = encode([{a:1}])
  const challenge = await gpuChallenge(binding)
  assert.equal(challenge,sha(Buffer.concat([Buffer.from('selora/gpu/nonce/v1\0'),binding])))
  const report = await gpuReport(binding,bundle('collect-evidence',payload))
  assert.equal(Buffer.from(report).toString('hex'),createHash('sha512').update('selora/machine/attest/gpu/v1\0')
    .update(binding).update(sha(payload),'hex').digest('hex'))
  assert.notDeepEqual(report,await gpuReport(binding,bundle('collect-evidence',Buffer.concat([payload,Buffer.from(' ')]))))
  assert.notEqual(challenge,await gpuChallenge(Buffer.alloc(64,2)))
  for (const invalid of [[],boot(payload),[...fresh([]),...fresh([])]]) await assert.rejects(gpuReport(binding,invalid))
})

const base = 'https://raw.githubusercontent.com/'
const nvidia = 'NVIDIA/attestation-sdk/a67d0552f640d286d458bd30e56bff29bd96ecf1/'
const samples = nvidia+'nv-attestation-sdk-cpp/unit-tests/testdata/'
const dstack = 'dstack/dstack-util/tests/fixtures/gpu_attestation_h100.json'
const files = [
  ['dstack/dstack-0.6.9/'+dstack,'Dstack-TEE/dstack/v0.6.9/'+dstack,
    'b969d546cc3781816167264cccaeff4b720d08012546a7fbd8f00f29e49fd4d7'],
  ['gpu-attest/hopperAttestationReport.txt',samples+'hopperAttestationReport.txt',
    '6637193a75d34923cbbf5597741818c60e54db01476560f5815e96932179b1f5'],
  ['gpu-attest/hopperCertChain.txt',samples+'hopperCertChain.txt',
    '6aaea7be4a70070c6abdd45cc07184988e7d13c7f2682cb49d049c6f9d232cae'],
  ['gpu-attest/hopper_evidence.json',nvidia+'common-test-data/serialized_test_evidence/hopper_evidence.json',
    'd51f850c6647841c2051f621d6bf29c96f6391848c5b0b809e479c53f5e0cd8d']
]
const browser = process.env.SELORA_GPU_BROWSER === '1'
async function fixture([file,url,digest]) {
  let raw
  try { raw = await readFile(new URL('../.cache/'+file,import.meta.url)) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
    if (!browser && process.env.SELORA_GPU_FIXTURE !== '1') return
    const r = await fetch(base+url,{redirect:'error',signal:AbortSignal.timeout(20000)})
    assert.equal(r.status,200)
    raw = Buffer.from(await r.arrayBuffer())
  }
  assert.equal(sha(raw),digest)
  return raw
}
const [record,txt,cert,ppcie] = await Promise.all(files.map(fixture))
const skip = !(record && txt && cert && ppcie) && 'Set SELORA_GPU_FIXTURE=1 to read the official fixtures.'
const report = txt && Buffer.from(txt.toString().trim(),'hex')
const nonce = report?.subarray(4,36).toString('hex')
const row = {nonce,arch:'HOPPER',certificate:cert?.toString('base64'),evidence:report?.toString('base64')}
const expected = {ueid:'509096176156678437554566035365892618958504054724',
  driver:'580.159.03',vbios:'96.00.74.00.20',mode:'mpt'}

test('dstack H100 boot record, event order, original bytes and local policy',{skip},async ()=>{
  const b = boot(record), events = log(record)
  assert.deepEqual(await gpuBoot(b,events),{ueid:'457723480349051719100670602112458195243836813799',
    driver:'580.159.03',vbios:'96.00.D9.00.01',mode:undefined})
  await assert.rejects(gpuBoot(boot(encode(JSON.parse(record))),events))
  for (const delta of [{devices:2},{cc_mode:'off'},{devtools:true},{dbgstat:'enabled'},{secboot:false},{version:4}])
    await assert.rejects(gpuBoot(b,log(record,delta)))
  for (const invalid of [events.slice(1),[...events,events[1]],[events[0],events[2],events[1]],
    [{...events[0],event_payload:sha('{"attest_gpu":false}')},...events.slice(1)]])
    await assert.rejects(gpuBoot(b,invalid))
  for (const delta of [{secboot:false},{measres:'failure'},{'x-nvidia-gpu-attestation-report-nonce-match':false},
    {'x-nvidia-gpu-driver-rim-signature-verified':false},{'x-nvidia-gpu-vbios-rim-cert-chain':{}}]) {
    const copy = JSON.parse(record)
    Object.assign(copy.claims[0],delta)
    await assert.rejects(gpuBoot(boot(encode(copy)),log(encode(copy))))
  }
})

test('NVIDIA signed Hopper SPDM, wrong nonce, signature, certificate, architecture and PPCIe',{skip},async ()=>{
  assert.deepEqual(await gpuDevice(fresh([row]),nonce),expected)
  const wrong = '00'.repeat(32)
  await assert.rejects(gpuDevice(fresh([{...row,nonce:wrong}]),wrong))
  for (const offset of [45,report.length-1]) {
    const data = Buffer.from(report)
    data[offset] ^= 1
    await assert.rejects(gpuDevice(fresh([{...row,evidence:data.toString('base64')}]),nonce))
  }
  const [other] = JSON.parse(ppcie)
  for (const rows of [[],[row,row],[{...row,certificate:other.certificate}],[{...row,arch:'BLACKWELL'}]])
    await assert.rejects(gpuDevice(fresh(rows),nonce))
  await assert.rejects(gpuDevice(fresh([other]),other.nonce),/NVIDIA GPU/)
})

test('different official devices cannot pair, synthetic matching claims exercise the join only',{skip},async ()=>{
  const evidence = fresh([row])
  await assert.rejects(verifyGpu({boot:boot(record),fresh:evidence},log(record),nonce))
  const copy = JSON.parse(record)
  copy.claims[0].ueid = expected.ueid
  copy.claims[0]['x-nvidia-gpu-vbios-version'] = expected.vbios
  const mock = encode(copy)
  await verifyGpu({boot:boot(mock),fresh:evidence},log(mock),nonce)
})

if (browser) test('Chrome Web Crypto, official boot and SPDM samples independently',async t=>{
  const {chromium} = createRequire(import.meta.url)('G:/Build/BJF DEV助手/node_modules/playwright-core')
  const chrome = await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  t.after(()=>chrome.close())
  const page = await chrome.newPage()
  await page.route('**/*',async route=>{
    const {pathname} = new URL(route.request().url())
    if (pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    if (!/^\/client\/[a-z]+\.js$/.test(pathname)) return route.abort()
    return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('..'+pathname,import.meta.url))})
  })
  await page.goto('https://fixtures.invalid/')
  const result = await page.evaluate(async ({boot,fresh,events,nonce})=>{
    const {gpuBoot,gpuDevice} = await import('/client/gpu.js')
    const prior = await gpuBoot(boot,events)
    return {prior:prior.ueid,device:await gpuDevice(fresh,nonce)}
  },{boot:boot(record),fresh:fresh([row]),events:log(record),nonce})
  assert.deepEqual(result,{prior:'457723480349051719100670602112458195243836813799',device:expected})
})
