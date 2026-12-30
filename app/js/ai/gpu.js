import { b64, chain, ecdsa, equal, fields, hash, hex, oid, one, pem } from './cert.js'
import { rims } from './gpu-rim.js'

// NDIS Device Identity CA 的 SPKI，以及 GH100 和 GB100 两条产品线的 L2 证书。
// https://docs.ndis.nvidia.com/NDIS%20Certificate%20Chains/NDIS%20Device%20Identity.html
const root = 'a90c4eb5acfd3e3d03a25db6a26b84f720ad0503196c627c21ddd48dd85b06a4'
const product = {
  HOPPER: '24713555df10fcfd2cb8941e94a064edd1e14e028be12c6523b2136694bbe5f5',
  BLACKWELL: '99609b112dd3d0d4ddb8cbe7ba39e259c2c9ae8678e4fe280061537c376fb9d2'
}
const require = x => { if (!x) throw Error('Invalid NVIDIA evidence.') }
const text = b => new TextDecoder('utf-8', { fatal: true }).decode(b)
const u16 = (s, i = 0) => s[i] + 256 * s[i + 1]

async function device(e, arch) {
  const src = text(b64(e.certificate)), path = pem(src)
  require(path.length === 5 && !src.replace(/-----BEGIN CERTIFICATE-----[a-z0-9+/=\s]+-----END CERTIFICATE-----/gi, '').trim())
  await chain(path, root)
  require(hex(await hash('SHA-256', path[3].der)) === product[arch])
  const chip = arch === 'HOPPER' ? 'GH100' : 'GB100'
  require(path[0].cn === chip + ' A01 GSP FMC LF' && path[1].cn === chip + ' A01 GSP BROM')
  return { id: hex(path[1].spki), leaf: path[0], s: b64(e.evidence), chip }
}

// SPDM 1.1 签名覆盖请求和响应。只接受这两代芯片的 64 个 SHA-384 块。
function report(d) {
  const { s } = d, end = s.length - 96
  require(hex(s.subarray(0, 4)) === '11e001ff' && hex(s.subarray(36, 45)) === '001160000040c00d00')
  const msr = []
  for (let i = 0, p = 45; i < 64; i++, p += 55) {
    require(s[p] === i + 1 && hex(s.subarray(p + 1, p + 7)) === '013300013000')
    msr.push(hex(s.subarray(p + 7, p + 55)))
  }
  // 响应还带 GPU 自己的随机数，不能拿它来核对请求。
  const f = new Map()
  let p = 45 + 64 * 55 + 32
  require(p + 2 + u16(s, p) === end)
  p += 2
  const v2 = hex(s.subarray(p, p + 6)) === '4e5644414f44'
  if (v2) {
    require(u16(s, p + 6) === 0 && s[p + 8] === 2)
    p += 12
  }
  while (p < end) {
    const type = u16(s, p)
    p += v2 ? 6 : 4
    const n = u16(s, p - 2)
    require(p + n <= end && type !== 255 && !f.has(type))
    f.set(type, s.subarray(p, p + n))
    p += n
  }
  require(v2 || u16(f.get(34)) === 1)
  const str = k => text(f.get(k)).replace(/\0+$/, '')
  const b = f.get(6), m = f.get(36)
  require(b.length === 8 && (!f.has(35) || str(35) === d.chip) && m.length === 2)
  const version = hex([b[3], b[2], b[1], b[0], b[4]]).toUpperCase()
  const driver = (d.chip === 'GH100' ? 'DRIVER_GH100_' : 'CC_DRIVER_GB100_') + str(3)
  const vbios = ['VBIOS', str(17), str(18), str(15), version].join('_')
  return { ...d, msr, driver, vbios, fwid: f.get(20), mode: ['MPT', 'SPT', 'PPCIE'][u16(m)] }
}

function firmware({ leaf, fwid, chip }) {
  const hopper = chip === 'GH100'
  const t = fields(one(leaf.ext.get(hopper ? '2.23.133.5.4.1' : '2.23.133.5.4.1.1'), 48))
  const first = hopper ? t[2] : fields(t.find(x => x.tag === 166).v)[0]
  const [alg, digest] = fields(one(first.raw, 48))
  require(oid(alg) === '2.16.840.1.101.3.4.2.2' && fwid.length === 48 && equal(one(digest.raw, 4), fwid))
}

function match(rows, k) {
  const ids = new Set()
  for (const r of rows) {
    const id = 'NV_GPU_' + r[k], pin = rims[id]
    require(pin && Date.now() < pin.expires * 1000)
    for (const [i, allowed] of Object.entries(pin.values)) require(allowed.includes(r.msr[i]))
    ids.add(id)
  }
  return [...ids].join(', ')
}

export async function gpu(payload, nonce, check) {
  let key = 'gpu.payload'
  try {
    require(typeof payload === 'string' && payload.length <= 1_000_000)
    const { evidence_list: list, arch, nonce: request } = JSON.parse(payload)
    require(Array.isArray(list) && list.length && list.length <= 32 && Object.hasOwn(product, arch))
    require(list.every(e => e.arch === arch && typeof e.certificate === 'string' && typeof e.evidence === 'string'))
    check(key, true, list.length + ' ' + arch)
    key = 'gpu.chain'
    const devices = await Promise.all(list.map(e => device(e, arch)))
    require(new Set(devices.map(d => d.id)).size === list.length)
    check(key, true, 'NVIDIA Device Identity CA')
    key = 'gpu.signature'
    await Promise.all(devices.map(async ({ s, leaf }) => require(await ecdsa(leaf.spki, s.subarray(-96), s.subarray(0, -96)))))
    check(key, true, 'SPDM 1.1, ECDSA P-384')
    key = 'gpu.nonce'
    require(/^[0-9a-f]{64}$/.test(nonce) && request === nonce)
    require(devices.every(({ s }, i) => list[i].nonce === nonce && hex(s.subarray(4, 36)) === nonce))
    check(key, true, '256 bits')
    key = 'gpu.measurements'
    const rows = devices.map(report)
    check(key, true, '64 SHA-384 measurements per GPU')
    key = 'gpu.fwid'
    rows.forEach(firmware)
    check(key, true, 'TCG DICE FWID')
    for (const k of ['driver', 'vbios']) {
      key = 'gpu.' + k
      const ids = match(rows, k)
      check(key, true, ids)
    }
    key = 'gpu.mode'
    require(rows.every(r => r.mode))
    check(key, true, [...new Set(rows.map(r => r.mode))].join(', '))
    check('gpu.debug', null, 'The SPDM mode does not independently attest the GPU debug setting.')
    check('gpu.revocation', null, 'NVIDIA certificate revocation status was not verified.')
    check('gpu.binding', null, 'The GPU evidence does not establish that the CPU and GPU belong to the same host.')
  } catch {
    check(key, false, 'NVIDIA attestation verification failed.')
    throw Object.assign(Error('NVIDIA attestation verification failed.'), { code: 'GPU_ATTESTATION' })
  }
}
