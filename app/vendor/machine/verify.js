import { bytes, equal, hash } from './cert.js'
import { tdx } from './cpu.js'
import { gpuChallenge, gpuDevice, gpuReport, verifyGpu } from './gpu.js'
import { hashRE, hex, sha, unbase58, utf8 } from './wire.js'

const check = ok => { if (!ok) throw Error('The machine attestation is invalid.') }
const isHash = x => typeof x === 'string' && hashRE.test(x)
const digest = (...parts) => hash('SHA-384', ...parts)
const local = host => ['localhost','127.0.0.1','[::1]'].includes(host)
export async function vmHash(q) {
  check(q instanceof Uint8Array && q.length >= 568)
  return hex(await sha(q.subarray(184,568)))
}

function vmPolicy(policy) {
  check((policy.simulator === undefined || policy.simulator === false) && policy.simulatorRoot === undefined)
  check(isHash(policy.vmHash))
  if (policy.gpu === undefined) check(policy.gpuUeid === undefined)
  else check(policy.gpu === 'nvidia' && typeof policy.gpuUeid === 'string' && /^[1-9][0-9]{0,49}$/.test(policy.gpuUeid))
}

async function replay(log, quote, policy) {
  check(Array.isArray(log) && log.length <= 4096)
  let reg = new Uint8Array(48), ready = false
  const boot = new Map()
  for (const {imr,event_type,event:name,event_payload:payload,version} of log) {
    check(imr === 3 && event_type === 0x08000001 && typeof name === 'string' &&
      typeof payload === 'string' && !/[^0-9a-f]/.test(payload) && !(payload.length % 2))
    check(version === 1 && !name.includes(':') || version === 2)
    const d = version === 1 ? await digest(bytes('01000008'),utf8(':' + name + ':'),bytes(payload)) :
      await digest(utf8(JSON.stringify({name,payload,type:event_type})))
    reg = await digest(reg,d)
    if (name === 'system-ready') { check(!ready); ready = true }
    if (['app-id','instance-id','compose-hash'].includes(name)) {
      check(!ready && !boot.has(name))
      boot.set(name,payload)
    }
  }
  check(ready && equal(reg,quote.subarray(520,568)))
  check(isHash(policy.composeHash) && policy.composeHash === boot.get('compose-hash'))
  if (quote[232] === 1) check(hex(quote.subarray(233,265)) === policy.composeHash && !quote.subarray(265,280).some(Boolean))
  check(/^[0-9a-f]{40}$/.test(boot.get('instance-id')) && /^[0-9a-f]{40}$/.test(policy.appId) &&
    boot.get('app-id') === policy.appId)
  // 由发布者独立公布 MRTD、MRCONFIGID、MROWNER、MROWNERCONFIG 和 RTMR0–2 的合并指纹。
  check(quote.subarray(184,232).some(Boolean) && policy.bootHash === hex(await sha(quote.subarray(184,520))))
}

export async function verify(proof, nonce, policy = {}) {
  const {machine,box,request_nonce,report_data,intel_quote,event_log,simulator} = proof
  const vm = policy.platform === 'tdx-vm'
  if (vm) {
    vmPolicy(policy)
    check(proof.platform === 'tdx-vm' && Array.isArray(event_log) && !event_log.length && proof.simulatorRoot === undefined)
    check(policy.publicKey === undefined || policy.publicKey === machine)
    check(policy.gpu === 'nvidia' ? proof.gpu?.fresh !== undefined && proof.gpu.boot === undefined : proof.gpu === undefined)
  } else {
    check((policy.platform === undefined || policy.platform === 'dstack') &&
      (proof.platform === undefined || proof.platform === 'dstack'))
  }
  const demo = policy.simulator === true
  check(simulator === demo && isHash(nonce) && nonce === request_nonce && isHash(box))
  if (demo) check(isHash(policy.simulatorRoot) && (typeof location === 'undefined' || local(location.hostname)))
  const gpu = proof.gpu !== undefined
  check(policy.gpu === undefined || policy.gpu === 'nvidia' && gpu)
  check(!gpu || !demo)
  const binding = await hash('SHA-512', utf8('selora/machine/attest/v1\0'),unbase58(machine),bytes(box),bytes(nonce))
  const expected = gpu ? await gpuReport(binding,proof.gpu.fresh) : binding
  check(hex(expected) === report_data && typeof intel_quote === 'string' && intel_quote.length <= 131072)
  const q = bytes(intel_quote)
  check(equal(expected,q.subarray(568,632)))
  if (vm) {
    await tdx(q)
    check(await vmHash(q) === policy.vmHash)
    if (!gpu) return {machine,box,platform:'tdx-vm'}
    const device = await gpuDevice(proof.gpu.fresh,await gpuChallenge(binding))
    check(device.ueid === policy.gpuUeid)
    return {machine,box,platform:'tdx-vm',gpu:'nvidia'}
  }
  await tdx(q,demo ? policy.simulatorRoot : undefined)
  await replay(event_log,q,policy)
  check(gpu === event_log.some(e => e.event === 'gpu-attestation'))
  if (gpu) await verifyGpu(proof.gpu,event_log,await gpuChallenge(binding))
  return gpu ? {machine,box,gpu:'nvidia'} : {machine,box}
}

async function requestProof(base, policy) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)))
  const url = new URL(base.replace(/\/$/,'') + '/attestation', globalThis.location?.href)
  check(policy?.simulator === true ? local(url.hostname) : url.protocol === 'https:')
  url.searchParams.set('nonce',nonce)
  const r = await fetch(url,{cache:'no-store',credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',signal:AbortSignal.timeout(policy?.simulator ? 20000 : 330000)})
  check(r.ok && Number(r.headers.get('content-length')) <= 2 ** 20)
  const reader = r.body.getReader(), decoder = new TextDecoder('utf-8',{fatal:true})
  let size = 0, json = ''
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      check((size += value.byteLength) <= 2 ** 20)
      json += decoder.decode(value,{stream:true})
    }
  } finally { await reader.cancel() }
  return {proof:JSON.parse(json + decoder.decode()),nonce}
}

// 仅取原始证据。登记工具和浏览器均须用本次 nonce 调用 verify。
export function requestVmEvidence(base) {
  const url = new URL(base)
  check(url.protocol === 'https:' && base === url.origin && url.hostname.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname) &&
    !url.hostname.endsWith('.localhost'))
  return requestProof(base)
}

export async function attest(base, policy, onVerified) {
  const vm = policy?.platform === 'tdx-vm'
  if (vm) {
    vmPolicy(policy)
    check(policy.address === undefined || policy.address === base)
  }
  const {proof,nonce} = await (vm ? requestVmEvidence(base) : requestProof(base,policy))
  const peer = await verify(proof,nonce,policy)
  if (policy?.publicKey) check(peer.machine === policy.publicKey)
  if (typeof onVerified === 'function') await onVerified(proof)
  return peer
}
