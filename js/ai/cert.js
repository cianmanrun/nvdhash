// 仅接受设备证明使用的 DER、ECDSA 和 AMD RSA-PSS 参数。
const require = x => { if (!x) throw Error('Invalid attestation certificate.') }
const text = b => new TextDecoder('utf-8', { fatal: true }).decode(b)
export const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
export const b64 = s => Uint8Array.from(atob(s), x => x.charCodeAt(0))
export const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
export function bytes(s) {
  require(typeof s === 'string' && !(s.length % 2) && !/[^a-f0-9]/i.test(s))
  const b = new Uint8Array(s.length / 2)
  for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16)
  return b
}
export async function hash(name, ...a) {
  const b = new Uint8Array(a.reduce((n, x) => n + x.length, 0))
  let p = 0
  for (const x of a) { b.set(x, p); p += x.length }
  return new Uint8Array(await crypto.subtle.digest(name, b))
}
export async function ecdsa(spki, sig, data, curve = 'P-384') {
  const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: curve }, false, ['verify'])
  return crypto.subtle.verify({ name: 'ECDSA', hash: curve === 'P-384' ? 'SHA-384' : 'SHA-256' }, key, sig, data)
}

export function fields(b) {
  const out = []
  for (let p = 0; p < b.length;) {
    const start = p, tag = b[p++]
    let n = b[p++]
    if (n >= 128) {
      const size = n - 128
      require(size > 0 && size <= 3 && b[p])
      n = 0
      for (let j = 0; j < size; j++) n = n * 256 + b[p++]
      require(n >= 128)
    }
    require((tag & 31) !== 31 && p + n <= b.length && out.length < 4096)
    out.push({ tag, raw: b.subarray(start, p + n), v: b.subarray(p, p + n) })
    p += n
  }
  return out
}
export function one(b, tag) {
  const a = fields(b)
  require(a.length === 1 && a[0].tag === tag)
  return a[0].v
}
const seq = b => fields(one(b, 48))
export function oid({ tag, v }) {
  require(tag === 6 && v.length && v[0] < 120 && !(v.at(-1) & 128))
  const a = [Math.floor(v[0] / 40), v[0] % 40]
  let n = 0
  for (const x of v.subarray(1)) {
    n = 128 * n + (x & 127)
    require(Number.isSafeInteger(n))
    if (x < 128) { a.push(n); n = 0 }
  }
  return a.join('.')
}
function time({ tag, v }) {
  const s = text(v)
  require(tag === 23 && /^\d{12}Z$/.test(s) || tag === 24 && /^\d{14}Z$/.test(s))
  const year = tag === 24 ? +s.slice(0, 4) : +s.slice(0, 2) + (s[0] >= '5' ? 1900 : 2000)
  const [m, d, h, min, sec] = s.slice(-11).match(/\d\d/g).map(Number)
  return Date.UTC(year, m - 1, d, h, min, sec)
}
function extensions(b, critical) {
  const ext = new Map()
  for (const e of seq(b)) {
    const parts = seq(e.raw), id = oid(parts[0])
    require(!ext.has(id) && (parts.length === 2 ||
      parts.length === 3 && critical.includes(id) && hex(parts[1].raw) === '0101ff'))
    ext.set(id, one(parts.at(-1).raw, 4))
  }
  return ext
}
function signed(der, algIndex) {
  const a = seq(der), [body, alg, sig] = a, t = seq(body.raw)
  require(a.length === 3 && equal(t[algIndex].raw, alg.raw) && sig.tag === 3 && sig.v[0] === 0)
  return { t, data: body.raw, alg: hex(alg.raw), sig: sig.v.subarray(1) }
}
export function cert(der) {
  const s = signed(der, 2)
  const [ver, serial, , issuer, validity, subject, key, ex] = s.t
  require(hex(ver.raw) === 'a003020102' && serial.tag === 2 && ex.tag === 163 && s.t.length === 8)
  const names = seq(subject.raw).map(rdn => seq(one(rdn.raw, 49))).filter(p => oid(p[0]) === '2.5.4.3')
  require(names.length === 1)
  const [from, to] = seq(validity.raw)
  return { ...s, der, issuer: issuer.raw, subject: subject.raw, spki: key.raw, cn: text(names[0][1].v),
    serial: serial.v, from: time(from), to: time(to), ext: extensions(ex.v, ['2.5.29.19', '2.5.29.15']) }
}
export function pem(s) {
  return Array.from(s.matchAll(/-----BEGIN CERTIFICATE-----([a-z0-9+/=\s]+)-----END CERTIFICATE-----/gi), m => cert(b64(m[1])))
}
const pss384 = '304106092a864886f70d01010a3034a00f300d06096086480165030402020500a11c301a06092a864886f70d010108300d06096086480165030402020500a203020130'
async function signature({ data, alg, sig }, spki) {
  if (alg === pss384 || alg === pss384.replace('3041', '3046').replace('3034', '3039') + 'a303020101') {
    const k = await crypto.subtle.importKey('spki', spki, { name: 'RSA-PSS', hash: 'SHA-384' }, false, ['verify'])
    require(k.algorithm.modulusLength === 4096 && await crypto.subtle.verify({ name: 'RSA-PSS', saltLength: 48 }, k, sig, data))
    return
  }
  const n = alg === '300a06082a8648ce3d040302' ? 32 : alg === '300a06082a8648ce3d040303' ? 48 : 0
  const rs = seq(sig), raw = new Uint8Array(2 * n)
  require(n && rs.length === 2)
  rs.forEach(({ tag, v }, i) => {
    require(tag === 2 && v.length && v[0] < 128 && (v[0] || v[1] >= 128))
    if (!v[0]) v = v.subarray(1)
    require(v.length <= n)
    raw.set(v, n * (i + 1) - v.length)
  })
  require(await ecdsa(spki, raw, data, n === 32 ? 'P-256' : 'P-384'))
}
export async function chain(path, pin) {
  require(path.length >= 2 && path.length <= 8 && hex(await hash('SHA-256', path.at(-1).spki)) === pin)
  const now = Date.now()
  await Promise.all(path.map(async (c, i) => {
    const parent = path[Math.min(i + 1, path.length - 1)]
    require(equal(c.issuer, parent.subject) && c.from <= now && now <= c.to)
    const bc = c.ext.get('2.5.29.19'), ku = c.ext.get('2.5.29.15')
    const [ca, limit] = bc ? seq(bc) : []
    require((ca && hex(ca.raw) === '0101ff' || false) === (i > 0))
    if (limit) require(limit.tag === 2 && limit.v.length === 1 && limit.v[0] >= i - 1)
    if (ku) require(one(ku, 3)[1] & (i ? 4 : 128))
    await signature(c, parent.spki)
  }))
}

// CRL 只接受完整的直接签发列表。中转节点不能更改序列号、有效期或签发者。
export async function crl(der, child, issuer) {
  const s = signed(der, 1), [ver, , name, start, end, ...rest] = s.t
  require(hex(ver.raw) === '020101' && equal(name.raw, issuer.subject) && (one(issuer.ext.get('2.5.29.15'), 3)[1] & 2))
  const now = Date.now()
  require(time(start) <= now && now < time(end))
  await signature(s, issuer.spki)
  if (rest[0]?.tag === 48) for (const e of seq(rest.shift().raw)) {
    const [serial, , ex] = seq(e.raw)
    require(serial.tag === 2 && !equal(child.serial, serial.v) && !(ex && extensions(ex.raw, []).has('2.5.29.29')))
  }
  require(rest.length === 1 && rest[0].tag === 160)
  const ext = extensions(rest[0].v, [])
  require(ext.has('2.5.29.20') && !ext.has('2.5.29.27') && !ext.has('2.5.29.28'))
}
