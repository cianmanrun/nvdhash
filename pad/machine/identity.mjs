import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'
import { request } from 'node:http'
import { base58, hashRE } from './client/wire.js'
import { gpuChallenge, gpuReport, verifyGpu } from './client/gpu.js'

const valid = ok => { if (!ok) throw Error('The dstack guest response is invalid.') }
const isHash = x => typeof x === 'string' && hashRE.test(x)
const raw = key => createPublicKey(key).export({format:'der', type:'spki'}).subarray(-32)
function secret(seed, oid) {
  const der = Buffer.concat([Buffer.from('302e020100300506032b65' + oid + '04220420','hex'), seed])
  try { return createPrivateKey({key:der,format:'der',type:'pkcs8'}) }
  finally { seed.fill(0); der.fill(0) }
}

// 仅访问容器内 guest socket，严禁把 GetKey 转发到 HTTP 服务或输出原始错误。
function rpc(socketPath, method, body) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error('The dstack guest request failed.'))
    const req = request({socketPath, method:'POST', path:'/v1/' + method,
      headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(method === 'AttestGpu' ? 300000 : 15000)}, res => {
      let data = ''
      res.setEncoding('utf8').on('error', fail).on('data', chunk => {
        data += chunk
        if (data.length > 4 * 1024 ** 2) res.destroy(Error())
      }).on('end', () => {
        if (res.statusCode !== 200) return fail()
        try { resolve(JSON.parse(data)) } catch { fail() }
      })
    })
    req.on('error', fail).end(JSON.stringify(body))
  })
}

// v1 Attest 只返回具名 MessagePack。仅解析证明涉及的类型，不猜偏移。
function unpack(b) {
  let p = 0
  const take = n => { valid(p+n <= b.length); p += n; return b.subarray(p-n,p) }
  const uint = n => take(n).readUIntBE(0,n)
  function read(depth = 0) {
    valid(depth < 16)
    const t = uint(1), child = () => read(depth+1)
    if (t < 128) return t
    if (t >= 204 && t <= 206) return uint(1 << (t-204))
    if (t >= 196 && t <= 198) return take(uint(1 << (t-196)))
    if ((t & 224) === 160 || (t >= 217 && t <= 219)) {
      const n = t < 192 ? t & 31 : uint(1 << (t-217))
      return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(take(n))
    }
    if ((t & 240) === 144 || t === 220 || t === 221) {
      const n = t < 192 ? t & 15 : uint(t === 220 ? 2 : 4)
      valid(n <= b.length-p)
      return Array.from({length:n}, child)
    }
    valid((t & 240) === 128 || t === 222)
    const n = t === 222 ? uint(2) : t & 15, obj = Object.create(null)
    for (let i = 0; i < n; i++) {
      const k = child()
      valid(typeof k === 'string' && !Object.hasOwn(obj,k))
      obj[k] = child()
    }
    return obj
  }
  const out = read()
  valid(p === b.length)
  return out
}

function evidence(attestation, report) {
  valid(typeof attestation === 'string' && /^(?:[a-f0-9]{2})+$/.test(attestation))
  const {version,platform,stack} = unpack(Buffer.from(attestation,'hex'))
  valid(version === 1 && platform.kind === 'tdx' && stack.kind === 'dstack')
  const q = Buffer.from(platform.data.quote), data = stack.data
  valid(Buffer.from(data.report_data).equals(report) && q.subarray(568,632).equals(report))
  const event_log = data.runtime_events.map(({event,payload,version = 1}) =>
    ({imr:3,event_type:0x08000001,event,event_payload:Buffer.from(payload,'base64').toString('hex'),version}))
  return {intel_quote:q.toString('hex'),event_log}
}

export async function identity(env = process.env) {
  if (env.NODE_ENV === 'production' && env.SELORA_SIM_SOCKET)
    throw Error('Simulator access is disabled in production.')
  const gpu = env.SELORA_GPU_ATTEST === '1'
  if (gpu && env.SELORA_SIM_SOCKET || ![undefined,'0','1'].includes(env.SELORA_GPU_ATTEST) ||
    env.NODE_ENV === 'production' && gpu !== (env.INFERENCE_DEVICE === 'cuda'))
    throw Error('The GPU attestation configuration is invalid.')
  if (env.MACHINE_PLATFORM === 'tdx-vm') return (await import('./vm-identity.mjs')).vmIdentity(env)
  if (env.MACHINE_PLATFORM !== undefined && env.MACHINE_PLATFORM !== 'dstack')
    throw Error('The machine platform is invalid.')
  const socket = env.SELORA_SIM_SOCKET || '/var/run/dstack.sock'
  const epoch = (value = '0') => {
    valid(/^(0|[1-9][0-9]{0,9})$/.test(value) && Number(value) <= 0xffffffff)
    return Number(value)
  }
  const root_epoch = epoch(env.DSTACK_ROOT_EPOCH), app_epoch = epoch(env.DSTACK_APP_EPOCH)
  const getKey = async role => {
    const result = await rpc(socket,'GetKey',{domain:'selora/machine/v1/' + role,algorithm:'ed25519',root_epoch,app_epoch})
    valid(isHash(result.key) && result.root_epoch === root_epoch && result.app_epoch === app_epoch)
    return result
  }
  const [sig,enc,disk] = await Promise.all(['sign','upload','seal'].map(getKey))
  valid(new Set([sig.key,enc.key,disk.key]).size === 3)
  const signer = secret(Buffer.from(sig.key,'hex'),'70'), privateBox = secret(Buffer.from(enc.key,'hex'),'6e')
  const pub = raw(signer), peer = raw(privateBox), machine = base58(pub), box = peer.toString('hex')
  valid(pub.toString('hex') === sig.public_key)
  let pending = 0
  const id = {
    machine, box, privateBox, seal:Buffer.from(disk.key,'hex'),
    sign:bytes => sign(null,bytes,signer).toString('base64'),
    async attest(nonce) {
      if (!isHash(nonce)) throw Error('The attestation nonce is invalid.')
      const binding = createHash('sha512').update('selora/machine/attest/v1\0')
        .update(pub).update(peer).update(nonce,'hex').digest()
      // guest-agent 串行采集，避免大量请求排队启动 nvattest。
      if (gpu && pending >= 2) throw Error('GPU attestation is busy.')
      pending++
      try {
        const challenge = gpu && await gpuChallenge(binding)
        const fresh = gpu && (await rpc(socket,'AttestGpu',{nonce:challenge})).bundles
        const report = gpu ? Buffer.from(await gpuReport(binding,fresh)) : binding
        const report_data = report.toString('hex')
        const {attestation,boottime_gpu_evidence:boot} = await rpc(socket,'Attest',
          gpu ? {report_data,include_boottime_gpu_evidence:true} : {report_data})
        const proof = {machine,box,request_nonce:nonce,report_data,simulator:!!env.SELORA_SIM_SOCKET,
          ...evidence(attestation,report)}
        if (gpu) {
          proof.gpu = {boot,fresh}
          await verifyGpu(proof.gpu,proof.event_log,challenge)
        }
        return proof
      } finally { pending-- }
    }
  }
  if (gpu) await id.attest(randomBytes(32).toString('hex'))
  return id
}
