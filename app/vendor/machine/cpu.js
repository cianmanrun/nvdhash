import { bytes, chain, crl, ecdsa, equal, fields, hash, hex, oid, one, pem } from './cert.js'
const intelRoot = 'a0af031289f5d5d4132f9186068a7fc13628633ba235777472e29b6b6c67a49e'

// 本地诊断按异常对象查阶段，不改浏览器原有的异常、返回字节或验证策略。
const failures = new WeakMap()
export const tdxFailure = error => failures.get(error)
function fail(error, stage, status) {
  if (error instanceof Error && stage && !failures.has(error)) failures.set(error, Object.freeze({stage, status}))
  throw error
}
const require = (x, stage, status) => { if (!x) fail(Error('Invalid platform evidence.'), stage, status) }
const text = b => new TextDecoder('utf-8', { fatal: true }).decode(b)
const utf = s => new TextEncoder().encode(s)
const zero = b => !b.some(Boolean)
const view = b => new DataView(b.buffer, b.byteOffset, b.length)
const num = b => parseInt(hex(one(b, 2)), 16)
const pccs = 'https://pccs.phala.network/'
const cache = new Map()

// 只缓存厂商签发的公开材料，每次验签并核对有效期。
async function download(url) {
  const get = u => fetch(u, { signal: AbortSignal.timeout(9000), credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  let r
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await get(url)
    if (r.ok || attempt === 2 || r.status !== 429 && r.status < 500) break
    const delay = Number(r.headers.get('retry-after')) || (r.status === 429 ? 10 : 1)
    if (delay > 15) break
    await new Promise(resolve => setTimeout(resolve, delay * 1000))
  }
  require(r.ok)
  const b = new Uint8Array(await r.arrayBuffer())
  require(b.length > 0 && b.length < 2 ** 20)
  return { b, headers: r.headers }
}
function collateral(url) {
  const item = cache.get(url)
  if (item && item.until > Date.now()) return item.job
  if (cache.size >= 64) cache.delete(cache.keys().next().value)
  const job = download(url).catch(e => { cache.delete(url); fail(e, 'PCCS download') })
  cache.set(url, { until: Date.now() + 300000, job })
  return job
}

// Intel PCS 的签名覆盖 JSON 的原字节，不能信任缓存服务返回的解析结果。
async function intel(path, name, rootCrl) {
  const { b, headers } = await collateral(pccs + 'tdx/certification/v4/' + path)
  const key = name === 'tcbInfo' ? 'tcb-info-issuer-chain' : 'sgx-enclave-identity-issuer-chain'
  const signers = pem(decodeURIComponent(headers.get(key)))
  require(signers.length === 2 && signers[0].cn === 'Intel SGX TCB Signing')
  await chain(signers, intelRoot)
  await crl(await rootCrl, ...signers)
  const json = text(b), env = JSON.parse(json), info = env[name], data = JSON.stringify(info)
  require(json === '{"' + name + '":' + data + ',"signature":"' + env.signature + '"}')
  require(await ecdsa(signers[0].spki, bytes(env.signature), utf(data), 'P-256'))
  require(Date.parse(info.issueDate) <= Date.now() && Date.now() < Date.parse(info.nextUpdate))
  return info
}
function extMap(b) {
  return new Map(fields(one(b, 48)).map(x => {
    const [id, data] = fields(one(x.raw, 48))
    return [oid(id), data.raw]
  }))
}
const masked = (b, expected, mask) => equal(b.map((x, i) => x & mask[i]), bytes(expected))
function current(x, n, stage) {
  const status = x.tcbLevels.find(y => y.tcb.isvsvn <= n)?.tcbStatus
  return status === 'UpToDate' || fail(Error('Invalid platform evidence.'), stage, status)
}
async function platform(path, qe, q) {
  const [leaf, ca, root] = path, id = '1.2.840.113741.1.13.1', ext = extMap(leaf.ext.get(id))
  const fmspc = hex(one(ext.get(id + '.4'), 4)), pce = hex(one(ext.get(id + '.3'), 4))
  const c = extMap(ext.get(id + '.2')), level = n => num(c.get(id + '.2.' + n))
  const base = pccs + 'sgx/certification/v4/', type = ca.cn.includes('Platform') ? 'platform' : 'processor'
  const rootCrl = collateral(base + 'rootcacrl').then(x => bytes(text(x.b)))
  const [identity, tcb] = await Promise.all([
    intel('qe/identity', 'enclaveIdentity', rootCrl).catch(e => fail(e, 'QE collateral')),
    intel('tcb?fmspc=' + fmspc, 'tcbInfo', rootCrl).catch(e => fail(e, 'TCB collateral')),
    rootCrl.then(b => crl(b, ca, root)).catch(e => fail(e, 'root CRL')),
    collateral(base + 'pckcrl?ca=' + type + '&encoding=der').then(x => crl(x.b, leaf, ca)).catch(e => fail(e, 'PCK CRL')),
  ])
  require(identity.id === 'TD_QE' && identity.version === 2 && hex(qe.subarray(128, 160)) === identity.mrsigner.toLowerCase() &&
    view(qe).getUint16(256, true) === identity.isvprodid && current(identity, view(qe).getUint16(258, true), 'QE TCB') &&
    masked(qe.subarray(16, 20), identity.miscselect, bytes(identity.miscselectMask)) &&
    masked(qe.subarray(48, 64), identity.attributes, bytes(identity.attributesMask)), 'QE identity')
  require(tcb.id === 'TDX' && tcb.version === 3 && tcb.fmspc.toLowerCase() === fmspc && tcb.pceId.toLowerCase() === pce, 'TCB identity')
  const mod = tcb.tdxModuleIdentities.find(x => x.id === 'TDX_' + hex([q[49]]).toUpperCase())
  require(mod && current(mod, q[48], 'TDX module TCB') && hex(q.subarray(112, 160)) === mod.mrsigner.toLowerCase() &&
    masked(q.subarray(160, 168), mod.attributes, bytes(mod.attributesMask)), 'TDX module identity')
  const status = tcb.tcbLevels.find(({ tcb: t }) => t.pcesvn <= level(17) && t.sgxtcbcomponents.length === 16 &&
    t.sgxtcbcomponents.every((x, i) => x.svn <= level(i + 1)) && t.tdxtcbcomponents.length === 16 &&
    t.tdxtcbcomponents.every((x, i) => i < 2 || x.svn <= q[48 + i]))
  require(status?.tcbStatus === 'UpToDate', 'platform TCB', status?.tcbStatus)
}

export async function tdx(q, mockRoot) {
  const v = view(q), u16 = i => v.getUint16(i, true), u32 = i => v.getUint32(i, true)
  const end = u32(632) + 636, o = 1220 + u16(1218)
  // 官方 SDK 的原始 TDX 样本在有效数据后补了 70 字节零。
  require(u16(0) === 4 && u16(2) === 2 && u32(4) === 129 && hex(q.subarray(12, 28)) === '939a7233f79c4ca9940a0db3957f0607' &&
    (end === q.length || end + 70 === q.length && zero(q.subarray(end))) && u16(764) === 6 && u32(766) + 770 === end &&
    u16(o) === 5 && o + 6 + u32(o + 2) === end, 'quote v4 structure')
  const qe = q.subarray(770, 1154), ak = q.subarray(700, 764)
  require(!(q[168] & 1) && !(qe[48] & 2), 'TD or QE debug flags')
  const certs = text(q.subarray(o + 6, end)), path = pem(certs)
  require(path.length === 3 && (mockRoot ?
    path[0].cn === 'Mock Intel SGX PCK Certificate' && path[1].cn === 'Mock Intel SGX PCK Platform CA' :
    path[0].cn === 'Intel SGX PCK Certificate' && /^Intel SGX PCK (Platform|Processor) CA$/.test(path[1].cn)), 'PCK identity')
  require(!certs.replace(/-----BEGIN CERTIFICATE-----[a-z0-9+/=\s]+-----END CERTIFICATE-----/gi, '').replace(/\0$/, '').trim(), 'PCK encoding')
  await chain(path, mockRoot || intelRoot).catch(e => fail(e, 'PCK chain'))
  require(await ecdsa(path[0].spki, q.subarray(1154, 1218), qe, 'P-256'), 'QE signature')
  const keyHash = await hash('SHA-256', ak, q.subarray(1220, o))
  require(equal(keyHash, qe.subarray(320, 352)) && zero(qe.subarray(352)), 'attestation key binding')
  const pub = bytes('3059301306072a8648ce3d020106082a8648ce3d03010703420004' + hex(ak))
  require(await ecdsa(pub, q.subarray(636, 700), q.subarray(0, 632), 'P-256'), 'quote signature')
  if (!mockRoot) await platform(path, qe, q).catch(e => fail(e, 'platform collateral'))
  return q.subarray(568, 632)
}
