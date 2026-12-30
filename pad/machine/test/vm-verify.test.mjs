import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { attest, verify, vmHash } from '../client/verify.js'
import { gpuDevice } from '../client/gpu.js'
import { tdx, tdxFailure } from '../client/cpu.js'
import { base58 } from '../client/wire.js'
import { run as realPolicy } from '../tools/vm-policy.mjs'

const address = 'https://gpu.example.invalid'
const random = () => randomBytes(32).toString('hex')
const digest = (name,...parts) => parts.reduce((h,b) => h.update(b),createHash(name)).digest()
const sha = (...parts) => digest('sha256',...parts).toString('hex')
const browser = process.env.SELORA_GPU_BROWSER === '1'
function sample(name,digest) {
  try {
    const raw = readFileSync(new URL('../.cache/'+name,import.meta.url))
    assert.equal(sha(raw),digest)
    return raw
  } catch (e) {
    if (browser || process.env.SELORA_GPU_FIXTURE === '1' || e.code !== 'ENOENT') throw e
  }
}
const quote = sample('dstack/dstack-0.6.9/sdk/simulator/attestation.bin',
  '555709d537b1bb518f4d4584ec3639c9de96d8383f58542c5868078807babff2')?.subarray(4,5014)
const archive = 'dstack/dstack-0.6.9/dstack/dstack-attest/tests/'
const historical = sample(archive+'tdx_quote.bin','c42f9164325024bca2757bc8819b11879a0a369132ea4e2b7c85df4805ea72db')
const collateral = sample(archive+'tdx_quote_collateral.json','149585524a3b020732bde9929403ed57769bd02dde1953899f1018acb5acdcec')
const atIssue = Date.parse('2025-06-20T04:00:00Z'), expired = Date.parse('2026-12-01T00:00:00Z')
const archiveSkip = !(historical && collateral) && 'Requires the matching archived Intel quote and collateral.'
function archivedResponse(url) {
  const {origin,pathname,search} = new URL(url)
  assert.equal(origin,'https://pccs.phala.network')
  const c = JSON.parse(collateral)
  const headers = {'Access-Control-Allow-Origin':address}
  const body = pathname+search
  if (body==='/sgx/certification/v4/rootcacrl') return {headers,body:c.root_ca_crl}
  if (body==='/sgx/certification/v4/pckcrl?ca=platform&encoding=der') return {headers,body:Buffer.from(c.pck_crl,'hex')}
  const qe = body==='/tdx/certification/v4/qe/identity'
  if (!qe) assert.equal(body,'/tdx/certification/v4/tcb?fmspc=b0c06f000000')
  const field = qe?'qe_identity':'tcb_info', name = qe?'enclaveIdentity':'tcbInfo'
  const header = qe?'sgx-enclave-identity-issuer-chain':'tcb-info-issuer-chain'
  headers[header] = encodeURIComponent(c[field+'_issuer_chain'])
  headers['Access-Control-Expose-Headers'] = header
  return {headers,body:JSON.stringify({[name]:JSON.parse(c[field]),signature:c[field+'_signature']})}
}
const txt = sample('gpu-attest/hopperAttestationReport.txt','6637193a75d34923cbbf5597741818c60e54db01476560f5815e96932179b1f5')
const cert = sample('gpu-attest/hopperCertChain.txt','6aaea7be4a70070c6abdd45cc07184988e7d13c7f2682cb49d049c6f9d232cae')
const skip = !(quote && txt && cert) && 'Requires the cached Intel and NVIDIA samples.'
const report = txt && Buffer.from(txt.toString().trim(),'hex')
const pub = randomBytes(32), machine = base58(pub), box = random(), nonce = random()
const gpuUeid = '509096176156678437554566035365892618958504054724'
const policy = {platform:'tdx-vm',vmHash:quote && sha(quote.subarray(184,568)),gpu:'nvidia',gpuUeid,publicKey:machine}
const expected = {machine,box,platform:'tdx-vm',gpu:'nvidia'}

// 样本没有本轮挑战的签名。仅在隔离的测试模块替换两把报告验签公钥、隔离在线 PCCS。
// 原始证书链、QE、调试位、SPDM 与重签后的两个报告签名仍由客户端检查。
const ak = generateKeyPairSync('ec',{namedCurve:'P-256'}), device = generateKeyPairSync('ec',{namedCurve:'P-384'})
const key = pair => "bytes('"+pair.publicKey.export({format:'der',type:'spki'}).toString('hex')+"')"
function isolated(file) {
  const source = readFileSync(new URL('../client/'+file,import.meta.url),'utf8')
  if (file === 'cpu.js') {
    assert.match(source,/ecdsa\(pub, q\.subarray/)
    assert.match(source,/if \(!mockRoot\) await platform\(/)
    return source.replace('ecdsa(pub, q.subarray','ecdsa('+key(ak)+', q.subarray')
      .replace(/if \(!mockRoot\) await platform\(.*/, 'require(!mockRoot)')
  }
  if (file === 'gpu.js') {
    assert.match(source,/ecdsa\(leaf\.spki,/)
    return source.replace('ecdsa(leaf.spki,','ecdsa('+key(device)+',')
  }
  return source
}
const hook = registerHooks({
  resolve(spec,ctx,next) {
    if (ctx.parentURL?.endsWith('?vmFixture') && /\/(?:verify|cpu|gpu)\.js$/.test(spec))
      return next(spec+'?vmFixture',ctx)
    return next(spec,ctx)
  },
  load(url,ctx,next) {
    if (url.endsWith('.js?vmFixture')) return {shortCircuit:true,format:'module',source:isolated(new URL(url).pathname.split('/').at(-1))}
    return next(url,ctx)
  }
})
let client, run
try {
  client = await import('../client/verify.js?vmFixture')
  ;({run} = await import('../tools/vm-policy.mjs?vmFixture'))
} finally { hook.deregister() }

function fresh(data,challenge) {
  const row = {arch:'HOPPER',nonce:challenge,certificate:cert.toString('base64'),evidence:data.toString('base64')}
  return [{vendor:'nvidia',format:'nvidia-nvattest-collect-evidence-json-v1',
    evidence:Buffer.from(JSON.stringify([row])).toString('hex')}]
}
function proof(nonce,{cpu=false,peer=box,offset,stale=false,badGpu=false}={}) {
  const binding = digest('sha512','selora/machine/attest/v1\0',pub,Buffer.from(peer+nonce,'hex'))
  const q = Buffer.from(quote)
  if (offset !== undefined) q[offset] ^= offset === 818 ? 2 : 1
  const output = {machine,box:peer,request_nonce:nonce,platform:'tdx-vm',event_log:[],simulator:false}
  let bytes = binding
  if (!cpu) {
    const challenge = sha('selora/gpu/nonce/v1\0',binding), spdm = Buffer.from(report)
    if (!stale) spdm.write(challenge,4,'hex')
    sign('sha384',spdm.subarray(0,-96),{key:device.privateKey,dsaEncoding:'ieee-p1363'}).copy(spdm,spdm.length-96)
    if (badGpu) spdm[spdm.length-1] ^= 1
    output.gpu = {fresh:fresh(spdm,challenge)}
    bytes = digest('sha512','selora/machine/attest/gpu/v1\0',binding,digest('sha256',Buffer.from(output.gpu.fresh[0].evidence,'hex')))
  }
  bytes.copy(q,568)
  sign('sha256',q.subarray(0,632),{key:ak.privateKey,dsaEncoding:'ieee-p1363'}).copy(q,636)
  return {...output,report_data:bytes.toString('hex'),intel_quote:q.toString('hex')}
}

test('TDX VM refuses invalid HTTPS origins and partial registration pins before any request',async t=>{
  const requests = t.mock.method(globalThis,'fetch',async()=>{ throw Error('Unexpected request') })
  const pins = {...policy,vmHash:random()}
  for (const base of ['http://gpu.example.invalid',address+'/',address+'/a',address+'?abc',address+'#',
    'https://a@b.example','https://127.0.0.1','https://localhost','https://x.localhost','//gpu.example.invalid',
    'https://gpu.example-','https://gpu..example']) {
    await assert.rejects(attest(base,pins))
    await assert.rejects(realPolicy(['--address',base,'--vm-hash',pins.vmHash,'--gpu-ueid',gpuUeid,'--key',machine]))
  }
  for (const args of [[],[address,'--key',machine],[address,'--vm-hash',pins.vmHash,'--gpu-ueid',gpuUeid],
    [address,'--address',address],[address,'--simulator'],['--address',address,'--address',address]])
    await assert.rejects(realPolicy(args))
  await assert.rejects(attest(address,{...pins,address:'https://other.invalid'}))
  await assert.rejects(attest(address,{...pins,simulator:true}))
  assert.equal(requests.mock.callCount(),0)
})

test('production checks signed NVIDIA sample and rejects re-signed fixtures and debug quotes offline',{skip},async t=>{
  const requests = t.mock.method(globalThis,'fetch',async()=>{ throw Error('Unexpected request') })
  const original = report.subarray(4,36).toString('hex'), p = proof(nonce)
  assert.equal((await gpuDevice(fresh(report,original),original)).ueid,gpuUeid)
  const [row] = JSON.parse(Buffer.from(p.gpu.fresh[0].evidence,'hex'))
  await assert.rejects(gpuDevice(p.gpu.fresh,row.nonce),/NVIDIA GPU/)
  await assert.rejects(verify(p,nonce,policy),e => tdxFailure(e)?.stage === 'quote signature')
  for (const offset of [168,818]) {
    const q = new Uint8Array(quote)
    q[offset] |= offset === 168 ? 1 : 2
    await assert.rejects(tdx(q),e => tdxFailure(e)?.stage === 'TD or QE debug flags')
  }
  assert.equal(requests.mock.callCount(),0)
  // 原始 Intel 样本通过本地签名检查后，到取吊销和 TCB 材料才被离线拦截。
  await assert.rejects(tdx(new Uint8Array(quote)),e => tdxFailure(e)?.stage === 'PCCS download')
  assert.ok(requests.mock.callCount() > 0)
})

test('unmodified Intel v4 quote, real archived CRLs, QE, TCB and expiry checks',{skip:archiveSkip},async t=>{
  const cpu = await import('../client/cpu.js?archive')
  const q = new Uint8Array(historical)
  const calls = t.mock.method(globalThis,'fetch',async url=>{
    const {body,headers} = archivedResponse(url)
    return new Response(body,{headers})
  })
  let now = atIssue
  t.mock.method(Date,'now',()=>now)
  assert.deepEqual(await cpu.tdx(q),q.subarray(568,632))
  assert.equal(calls.mock.callCount(),4)
  now = expired
  await assert.rejects(cpu.tdx(q),e=>/CRL|collateral/.test(cpu.tdxFailure(e)?.stage))
})

test('TDX VM test signatures, CPU and GPU, all eight measurements including RTMR3',{skip},async()=>{
  assert.equal(await vmHash(quote),policy.vmHash)
  assert.deepEqual(await client.verify(proof(nonce),nonce,policy),expected)
  const cpu = proof(nonce,{cpu:true})
  assert.deepEqual(await client.verify(cpu,nonce,{platform:'tdx-vm',vmHash:policy.vmHash}),{machine,box,platform:'tdx-vm'})
  await assert.rejects(client.verify(cpu,nonce,policy))
  for (const offset of [184,232,280,328,376,424,472,520,567])
    await assert.rejects(client.verify(proof(nonce,{offset}),nonce,policy),/machine attestation/)
})

test('TDX VM rejects cross-platform proofs, simulation, missing GPU pins, wrong UEID, boot and event logs',{skip},async()=>{
  const p = proof(nonce)
  for (const delta of [{platform:'dstack'},{platform:undefined},{platform:'other'},{event_log:[{}]},{event_log:undefined},
    {simulator:true},{simulatorRoot:random()},{gpu:undefined},{gpu:{}},{gpu:{...p.gpu,boot:[]}}])
    await assert.rejects(client.verify({...p,...delta},nonce,policy))
  for (const delta of [{platform:'dstack'},{platform:undefined},{platform:'unknown'},{simulator:true},{simulatorRoot:random()},
    {gpu:undefined},{gpu:undefined,gpuUeid:undefined},{gpu:'other'},{gpuUeid:'1'},{gpuUeid:undefined},
    {vmHash:random()},{vmHash:undefined},{publicKey:base58(randomBytes(32))}])
    await assert.rejects(client.verify(p,nonce,{...policy,...delta}))
  await assert.rejects(client.verify({...p,simulator:true},nonce,{...policy,simulator:true,simulatorRoot:random()}))
})

test('TDX VM rejects replay, report_data, keys, quote signature and stale signed SPDM challenge',{skip},async()=>{
  const p = proof(nonce), next = random()
  await assert.rejects(client.verify(p,next,policy))
  await assert.rejects(client.verify({...p,request_nonce:next},next,policy))
  for (const delta of [{box:random()},{report_data:random()+random()},{gpu:proof(next).gpu}])
    await assert.rejects(client.verify({...p,...delta},nonce,policy))
  for (const offset of [168,568,636,818]) {
    const q = Buffer.from(p.intel_quote,'hex')
    q[offset] ^= offset === 818 ? 2 : 1
    await assert.rejects(client.verify({...p,intel_quote:q.toString('hex')},nonce,policy))
  }
  for (const config of [{stale:true},{badGpu:true}])
    await assert.rejects(client.verify(proof(nonce,config),nonce,policy),/NVIDIA GPU/)
})

test('VM policy uses two independent challenges, pinned or candidate, and refuses changes',{skip},async t=>{
  const args = ['--address',address,'--vm-hash',policy.vmHash,'--gpu-ueid',gpuUeid,'--key',machine]
  const seen = new Set(), warnings = t.mock.method(console,'error',()=>{})
  let count = 0, second, prior
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url.origin+url.pathname,address+'/attestation')
    assert.equal(init.redirect,'error')
    const n = url.searchParams.get('nonce')
    assert.match(n,/^[0-9a-f]{64}$/)
    assert.ok(!seen.has(n))
    seen.add(n)
    const p = ++count === 2 && second === 'replay' ? prior : proof(n,count === 2 ? second : undefined)
    prior = p
    return Response.json(p)
  })
  for (const input of [args,[address],['--address',address]]) {
    count = 0
    assert.deepEqual(await run(input),{...policy,address,mint:null})
    assert.equal(count,2)
  }
  assert.equal(warnings.mock.callCount(),2)
  for (second of [{peer:random()},{offset:520},{badGpu:true},'replay']) {
    count = 0
    await assert.rejects(run(args))
    assert.equal(count,2)
  }
  for (const pin of [policy.vmHash,gpuUeid,machine]) {
    count = 0
    await assert.rejects(run(args.map(x => x !== pin ? x : x === machine ? base58(randomBytes(32)) : x === gpuUeid ? '1' : random())))
    assert.equal(count,1)
  }
  count = 0
  await assert.rejects(realPolicy(args),e => tdxFailure(e)?.stage === 'quote signature')
  assert.equal(count,1)
})

if (browser) test('Chrome validates the original archived Intel chain and rejects expired collateral',async t=>{
  const {chromium} = createRequire(import.meta.url)('G:/Build/BJF DEV助手/node_modules/playwright-core')
  const chrome = await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  t.after(()=>chrome.close())
  const page = await chrome.newPage()
  const seen = new Set()
  await page.route('**/*',async route=>{
    const url = new URL(route.request().url())
    if (url.origin==='https://pccs.phala.network') {
      seen.add(url.href)
      return route.fulfill(archivedResponse(url))
    }
    if (url.origin!==address) return route.abort()
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    if (!/^\/client\/[a-z]+\.js$/.test(url.pathname)) return route.abort()
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('..'+url.pathname,import.meta.url))})
  })
  await page.clock.setFixedTime(atIssue)
  await page.goto(address+'/')
  const check = () => page.evaluate(async data=>{
    const {tdx,tdxFailure} = await import('/client/cpu.js')
    const {bytes,hex} = await import('/client/cert.js')
    try {return hex(await tdx(bytes(data)))} catch (e) {return tdxFailure(e)?.stage}
  },historical.toString('hex'))
  assert.equal(await check(),historical.subarray(568,632).toString('hex'))
  assert.equal(seen.size,4)
  await page.clock.setFixedTime(expired)
  assert.match(await check(),/CRL|collateral/)
})

if (browser) test('Chrome verifies the isolated VM chain and rejects it with production roots',async t=>{
  const {chromium} = createRequire(import.meta.url)('G:/Build/BJF DEV助手/node_modules/playwright-core')
  const chrome = await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  t.after(()=>chrome.close())
  const page = await chrome.newPage()
  await page.route('**/*',async route=>{
    const {origin,pathname,searchParams} = new URL(route.request().url())
    if (origin !== address) return route.abort()
    if (pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    if (pathname === '/attestation') return route.fulfill({json:proof(searchParams.get('nonce'))})
    const match = pathname.match(/^\/(client|fixture)\/([a-z]+\.js)$/)
    if (!match) return route.abort()
    const body = match[1] === 'fixture' ? isolated(match[2]) : readFileSync(new URL('..'+pathname,import.meta.url))
    return route.fulfill({contentType:'text/javascript',body})
  })
  await page.goto(address+'/')
  const result = await page.evaluate(async policy=>{
    const real = await import('/client/verify.js'), fixture = await import('/fixture/verify.js')
    const rejected = promise => promise.then(()=>false,()=>true)
    return [await fixture.attest(location.origin,policy),await rejected(real.attest(location.origin,policy)),
      await rejected(fixture.attest(location.origin,{...policy,gpuUeid:'1'})),
      await rejected(fixture.attest(location.origin,{...policy,vmHash:'00'.repeat(32)}))]
  },policy)
  assert.deepEqual(result,[expected,true,true,true])
})
