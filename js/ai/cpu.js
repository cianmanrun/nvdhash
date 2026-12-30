import { bytes, cert, chain, crl, ecdsa, equal, fields, hash, hex, oid, one, pem } from './cert.js'
import { roots } from './roots.js'

const require = x => { if (!x) throw Error('Invalid platform evidence.') }
const text = b => new TextDecoder('utf-8', { fatal: true }).decode(b)
const utf = s => new TextEncoder().encode(s)
const zero = b => !b.some(Boolean)
const view = b => new DataView(b.buffer, b.byteOffset, b.length)
const num = b => parseInt(hex(one(b, 2)), 16)
const pccs = 'https://pccs.phala.network/'
const kds = 'https://kdsintf.amd.com/vcek/v1/'
const cache = new Map()

// 只缓存厂商签发的公开材料，每次验签并核对有效期。网关只能转发 KDS 原字节。
async function download(url) {
  const get = u => fetch(u, { signal: AbortSignal.timeout(9000), credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  // 网页里先走同源缓存，拿不到再直接找 AMD；两边都是原始证书，下面照样逐级验签
  const web = url.startsWith(kds) && typeof location !== 'undefined'
  let r, target = web ? '/api/ai/kds/' + url.slice(kds.length) : url
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await get(target).catch((e) => { if (!web || target === url) throw e })
    if (web && target !== url && !r?.ok) { target = url; r = await get(target) }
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
  const job = download(url).catch(e => { cache.delete(url); throw e })
  cache.set(url, { until: Date.now() + (/\/vcek\/v1\/\w+\/[\da-f]{16}/.test(url) ? 864e5 : 300000), job })
  return job
}

// Intel PCS 的签名覆盖 JSON 的原字节，不能信任缓存服务返回的解析结果。
async function intel(path, name, rootCrl) {
  const { b, headers } = await collateral(pccs + 'tdx/certification/v4/' + path)
  const key = name === 'tcbInfo' ? 'tcb-info-issuer-chain' : 'sgx-enclave-identity-issuer-chain'
  const signers = pem(decodeURIComponent(headers.get(key)))
  require(signers.length === 2 && signers[0].cn === 'Intel SGX TCB Signing')
  await chain(signers, roots.Intel)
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
const current = (x, n) => x.tcbLevels.find(y => y.tcb.isvsvn <= n)?.tcbStatus === 'UpToDate'
async function platform(path, qe, q) {
  const [leaf, ca, root] = path, id = '1.2.840.113741.1.13.1', ext = extMap(leaf.ext.get(id))
  const fmspc = hex(one(ext.get(id + '.4'), 4)), pce = hex(one(ext.get(id + '.3'), 4))
  const c = extMap(ext.get(id + '.2')), level = n => num(c.get(id + '.2.' + n))
  const base = pccs + 'sgx/certification/v4/', type = ca.cn.includes('Platform') ? 'platform' : 'processor'
  const rootCrl = collateral(base + 'rootcacrl').then(x => bytes(text(x.b)))
  const [identity, tcb] = await Promise.all([
    intel('qe/identity', 'enclaveIdentity', rootCrl),
    intel('tcb?fmspc=' + fmspc, 'tcbInfo', rootCrl),
    rootCrl.then(b => crl(b, ca, root)),
    collateral(base + 'pckcrl?ca=' + type + '&encoding=der').then(x => crl(x.b, leaf, ca)),
  ])
  require(identity.id === 'TD_QE' && identity.version === 2 && hex(qe.subarray(128, 160)) === identity.mrsigner.toLowerCase() &&
    view(qe).getUint16(256, true) === identity.isvprodid && current(identity, view(qe).getUint16(258, true)) &&
    masked(qe.subarray(16, 20), identity.miscselect, bytes(identity.miscselectMask)) &&
    masked(qe.subarray(48, 64), identity.attributes, bytes(identity.attributesMask)))
  require(tcb.id === 'TDX' && tcb.version === 3 && tcb.fmspc.toLowerCase() === fmspc && tcb.pceId.toLowerCase() === pce)
  const mod = tcb.tdxModuleIdentities.find(x => x.id === 'TDX_' + hex([q[49]]).toUpperCase())
  require(mod && current(mod, q[48]) && hex(q.subarray(112, 160)) === mod.mrsigner.toLowerCase() &&
    masked(q.subarray(160, 168), mod.attributes, bytes(mod.attributesMask)))
  const status = tcb.tcbLevels.find(({ tcb: t }) => t.pcesvn <= level(17) && t.sgxtcbcomponents.length === 16 &&
    t.sgxtcbcomponents.every((x, i) => x.svn <= level(i + 1)) && t.tdxtcbcomponents.length === 16 &&
    t.tdxtcbcomponents.every((x, i) => i < 2 || x.svn <= q[48 + i]))
  require(status?.tcbStatus === 'UpToDate')
  return fmspc
}

export async function tdx(q, check) {
  const v = view(q), u16 = i => v.getUint16(i, true), u32 = i => v.getUint32(i, true)
  const end = u32(632) + 636, o = 1220 + u16(1218)
  // NEAR 目前在有效长度之后补了 70 个零字节。
  check('format', u16(0) === 4 && u16(2) === 2 && u32(4) === 129 && hex(q.subarray(12, 28)) === '939a7233f79c4ca9940a0db3957f0607' &&
    end <= q.length && zero(q.subarray(end)) && u16(764) === 6 && u32(766) + 770 === end &&
    u16(o) === 5 && o + 6 + u32(o + 2) === end, 'Intel TDX v4')
  const qe = q.subarray(770, 1154), ak = q.subarray(700, 764)
  check('debug', !(q[168] & 1) && !(qe[48] & 2), 'TD and QE debug flags')
  const certs = text(q.subarray(o + 6, end)), path = pem(certs)
  require(path.length === 3 && path[0].cn === 'Intel SGX PCK Certificate' && /^Intel SGX PCK (Platform|Processor) CA$/.test(path[1].cn))
  require(!certs.replace(/-----BEGIN CERTIFICATE-----[a-z0-9+/=\s]+-----END CERTIFICATE-----/gi, '').replace(/\0$/, '').trim())
  await chain(path, roots.Intel)
  check('chain', true, 'Intel SGX Root CA')
  check('qe', await ecdsa(path[0].spki, q.subarray(1154, 1218), qe, 'P-256'), 'PCK signature')
  const keyHash = await hash('SHA-256', ak, q.subarray(1220, o))
  check('ak', equal(keyHash, qe.subarray(320, 352)) && zero(qe.subarray(352)), 'QE report data')
  const pub = bytes('3059301306072a8648ce3d020106082a8648ce3d03010703420004' + hex(ak))
  check('signature', await ecdsa(pub, q.subarray(636, 700), q.subarray(0, 632), 'P-256'), 'TDX quote signature')
  const id = await platform(path, qe, q)
  check('revocation', true, 'Intel root and PCK CRLs')
  check('tcb', true, 'UpToDate, FMSPC ' + id)
  return q.subarray(568, 632)
}

function vcek(c, name, chip, tcb) {
  const ext = n => c.ext.get('1.3.6.1.4.1.3704.1.' + n)
  require(c.cn === 'SEV-VCEK' && text(one(ext(2), 22)).split('-')[0] === name && !ext(5))
  const id = ext(4)
  require(equal(chip, id.length === chip.length ? id : one(id, 4)))
  const ids = name === 'Turin' ? [9, 1, 2, 3, 5, 6, 7, 8] : [1, 2, 4, 5, 6, 7, 3, 8]
  require(ids.every((id, i) => num(ext('3.' + id)) === tcb[i]))
}
export async function snp(r, check) {
  const v = view(r), u32 = i => v.getUint32(i, true), policy = v.getBigUint64(8, true)
  const fam = r[392], model = r[393], turin = fam === 26
  const name = turin ? 'Turin' : model >= 160 || model >= 16 && model < 32 ? 'Genoa' : 'Milan'
  check('format', r.length === 1184 && [3, 4, 5].includes(u32(0)) && [25, 26].includes(fam) &&
    !u32(48) && u32(52) === 1 && u32(72) <= 1 && zero(r.subarray(720, 744)) && zero(r.subarray(792)), 'AMD SEV-SNP ' + name)
  check('debug', (policy >> 17n & 7n) === 1n && !(policy >> 26n), 'SNP guest policy')
  const platform = v.getBigUint64(64, true)
  require((policy & 1n << 16n || !(platform & 1n)) && (!(policy & 1n << 23n) || platform & 8n) &&
    (!(policy & 1n << 24n) || platform & 16n))
  if (turin) require([[76, 80], [395, 416], [491, 492], [495, 496], [520, 672]].every(([a, b]) => zero(r.subarray(a, b))))
  const chip = r.subarray(416, turin ? 424 : 480), t = r.subarray(384, 392)
  require(!zero(chip) && (!turin || zero(r.subarray(424, 480))))
  const levels = turin ? { fmcSPL: t[0], blSPL: t[1], teeSPL: t[2], snpSPL: t[3] } : { blSPL: t[0], teeSPL: t[1], snpSPL: t[6] }
  const id = hex(chip) + '?' + new URLSearchParams({ ...levels, ucodeSPL: t[7] })
  const [leaf, bundle, list] = await Promise.all([id, 'cert_chain', 'crl'].map(x => collateral(kds + name + '/' + x)))
  const c = cert(leaf.b), path = pem(text(bundle.b)), [ask, ark] = path
  require(path.length === 2 && ask.cn === 'SEV-' + name && ark.cn === 'ARK-' + name)
  await chain([c, ask, ark], roots[name])
  vcek(c, name, chip, t)
  check('chain', true, 'AMD ' + name + ' VCEK, ASK, ARK')
  await crl(list.b, ask, ark)
  check('revocation', true, 'AMD ASK CRL')
  check('vcek_revocation', null, 'The AMD root CRL covers the ASK. Individual VCEK revocation was not verified.')
  const sig = new Uint8Array([...r.slice(672, 720).reverse(), ...r.slice(744, 792).reverse()])
  check('signature', await ecdsa(c.spki, sig, r.subarray(0, 672)), 'SEV-SNP report signature')
  // NEAR SDK 的最低固件版本只适用于 Turin 02/01。
  if (turin) {
    const min = [1, 3, 3, 8, 0, 0, 0, 118]
    check('tcb', u32(0) === 5 && model === 2 && r[394] === 1 &&
      [56, 384, 480, 496].every(o => min.every((n, i) => n ? r[o + i] >= n : r[o + i] === 0)), hex(t))
  } else check('tcb', null, 'No minimum firmware policy is available for this processor.')
  return r.subarray(80, 144)
}
