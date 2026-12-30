import { xwing, sha3_256, sha256, extract, expand, cat, hex, bytes } from './vendor/xwing.js'

const utf = new TextEncoder(), decode = new TextDecoder('utf-8', { fatal: true })
const u8 = (...v) => Uint8Array.of(...v), str = s => utf.encode(s)
const be = (n, size = 4) => {
  const v = new Uint8Array(size), d = new DataView(v.buffer)
  if (size === 8) d.setBigUint64(0, BigInt(n))
  else d.setUint32(0, n)
  return v
}
const fail = (code = 'DECRYPT') => {
  const msg = code === 'ENCRYPT' ? 'Request encryption failed.' :
    code === 'UPSTREAM_ABORT' ? 'The model aborted the response.' : 'The encrypted response failed verification.'
  throw Object.assign(new Error(msg), { code })
}
const path = str('/v1/chat/completions'), zero = u8(0), suite = 3, algo = 'ml-dsa-65'

async function binding(model, report) {
  const enc = bytes(report.encryption_public_key), sig = bytes(report.signing_public_key), name = str(model)
  if (enc.length !== 1216 || sig.length !== 1952 || typeof model !== 'string' || !model || model.includes('\0')
    || (report.model_name != null && report.model_name !== model)
    || (report.key_mode != null && report.key_mode !== 'ephemeral')
    || (report.signing_algo != null && report.signing_algo !== algo)) fail('ENCRYPT')
  const keys = cat(str('nearai-e2ee-bundle-v1\0nearai-ephemeral-xwing-ml-dsa-65-model-key-v1\0'), enc, sig, be(name.length), name)
  const pin = cat(u8(suite), new Uint8Array(await crypto.subtle.digest('SHA-512', keys)))
  const headers = { 'x-encryption-version': '4', 'x-key-mode': 'ephemeral', 'x-signing-algo': algo,
    'x-model-pub-key': hex(pin), 'x-no-aliasing': 'true' }
  return { enc, pin, headers, info: cat(str('nearai-e2ee-request-v4'), pin, zero, path, zero, name, u8(0, 1)) }
}

// 两条路径都使用 X-Wing。格式错误和无效公钥直接拒绝。
async function encapsulate(pk) {
  const s = crypto.subtle
  if (!s.encapsulateBits) return xwing.encapsulate(pk)
  try {
    const ml = await s.importKey('raw-public', pk.subarray(0, 1184), 'ML-KEM-768', false, ['encapsulateBits'])
    const x = pk.subarray(1184), peer = await s.importKey('raw', x, 'X25519', false, [])
    const pair = await s.generateKey('X25519', false, ['deriveBits'])
    const eph = new Uint8Array(await s.exportKey('raw', pair.publicKey))
    const dh = new Uint8Array(await s.deriveBits({ name: 'X25519', public: peer }, pair.privateKey, 256))
    if (!dh.some(Boolean)) fail('ENCRYPT')
    const { sharedKey, ciphertext } = await s.encapsulateBits('ML-KEM-768', ml)
    const input = cat(new Uint8Array(sharedKey), dh, eph, x, str('\\.//^\\'))
    const sharedSecret = sha3_256(input)
    input.fill(0)
    dh.fill(0)
    new Uint8Array(sharedKey).fill(0)
    return { sharedSecret, cipherText: cat(new Uint8Array(ciphertext), eph) }
  } catch (e) {
    if (e.name !== 'NotSupportedError') throw e
    return xwing.encapsulate(pk)
  }
}

// RFC 9180 §5.1，NEAR v4 固定 KEM 0x647a、HKDF-SHA256、AES-256-GCM。
const prefix = cat(str('HPKE-v1HPKE'), u8(0x64, 0x7a, 0, 1, 0, 2))
const hash = (label, data = u8(), salt) => extract(sha256, cat(prefix, str(label), data), salt)
const derive = (prk, label, info, n) => expand(sha256, prk, cat(u8(0, n), prefix, str(label), info), n)
async function aes(raw) {
  try { return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
  finally { raw.fill(0) }
}
async function crypt(op, key, iv, additionalData, data) {
  return new Uint8Array(await crypto.subtle[op]({ name: 'AES-GCM', iv, additionalData }, key, data))
}
async function hpke(ss, { info, pin }) {
  const ctx = cat(zero, hash('psk_id_hash'), hash('info_hash', info))
  const secret = hash('secret', u8(), ss)
  ss.fill(0)
  const raw = derive(secret, 'key', ctx, 32), iv = derive(secret, 'base_nonce', ctx, 12)
  const exp = derive(secret, 'exp', ctx, 32)
  secret.fill(0)
  const key = await aes(raw)
  return {
    request: (op, data) => crypt(op, key, iv, info, data),
    async response(id, salt) {
      const suffix = cat(u8(0, suite), id, salt)
      const get = (label, n) => derive(exp, 'sec', cat(str(label), suffix), n)
      const base = get('nearai-e2ee-response-nonce-v4', 12)
      const raw = get('nearai-e2ee-response-key-v4', 32)
      exp.fill(0)
      const k = await aes(raw)
      const head = cat(str('nearai-e2ee-response-v4'), pin, zero, id, zero, salt, zero, path, u8(0, 1, 0))
      return (op, kind, seq, data) => {
        if (!Number.isSafeInteger(seq) || seq < 0 || seq >= 0xffffffff) fail()
        const counter = be(seq, 8), nonce = base.slice()
        for (let i = 0; i < 8; i++) nonce[4 + i] ^= counter[i]
        return crypt(op, k, nonce, cat(head, u8(kind, 0), counter, u8(kind === 2 ? 0 : 1)), data)
      }
    },
  }
}

function bucket(n, block) {
  if (n <= block) return block
  const e = Math.floor(Math.log2(n)), step = Math.max(block, 2 ** (e - Math.floor(Math.log2(e)) - 1))
  return Math.ceil(n / step) * step
}
function pack(obj, head = u8()) {
  const data = str(JSON.stringify(obj)), n = head.length + 4
  const out = new Uint8Array(bucket(n + data.length, head.length ? 256 : 64))
  out.set(head)
  out.set(be(data.length), head.length)
  out.set(data, n)
  return out
}
function unpack(data, offset = 0) {
  const n = new DataView(data.buffer, data.byteOffset, data.length).getUint32(offset)
  const end = offset + 4 + n
  if (bucket(end, offset ? 256 : 64) !== data.length || data.subarray(end).some(Boolean)) fail()
  const obj = JSON.parse(decode.decode(data.subarray(offset + 4, end)))
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail()
  return obj
}

const fields = ['encrypted_event', 'encrypted_end', 'encrypted_abort']
const allowed = new Set([...fields, 'id', 'model', 'created', 'object', 'service_tier', 'usage'])
function stream(hp, id) {
  let seq = 0, salt, decrypt, state = 'open', streamId
  async function open(outer) {
    if (state !== 'open') fail()
    state = 'failed'
    try {
      const keys = Object.keys(outer), names = keys.filter(k => fields.includes(k))
      if (names.length !== 1 || keys.some(k => !allowed.has(k))) fail()
      const field = names[0], kind = fields.indexOf(field) + 2, blob = bytes(outer[field])
      if (blob.length < 96 || (blob.length - 32) % 64) fail()
      const prefix = blob.subarray(0, 16)
      if (!seq) {
        salt = hex(prefix)
        decrypt = await hp.response(id, prefix)
      } else if (salt !== hex(prefix)) fail()
      const obj = unpack(await decrypt('decrypt', kind, seq, blob.subarray(16)))
      if (kind === 2) {
        if (obj.id != null) {
          if (typeof obj.id !== 'string' || (obj.id.trim() && streamId && streamId !== obj.id)) fail()
          if (obj.id.trim()) streamId = obj.id
        }
        if (outer.id && outer.id !== obj.id) fail()
        seq++
        state = 'open'
        return obj
      }
      if (obj.chunk_count !== seq || Object.keys(obj).length !== kind - 2 || (outer.id && outer.id !== streamId)) fail()
      if (kind === 4 && obj.error && typeof obj.error === 'object') fail('UPSTREAM_ABORT')
      if (!seq || kind !== 3) fail()
      state = 'end'
      return null
    } catch (e) { fail(e.code === 'UPSTREAM_ABORT' ? 'UPSTREAM_ABORT' : 'DECRYPT') }
  }
  return { open, finish() {
    if (state !== 'end') fail()
    state = 'done'
  } }
}

export async function seal(input, report) {
  try {
    const { model } = input, id = crypto.getRandomValues(new Uint8Array(16))
    const inner = { ...input, stream: true, stream_options: { ...input.stream_options, include_usage: true, continuous_usage_stats: true } }
    const frame = pack(inner, cat(u8(4), be(Math.floor(Date.now() / 1000), 8), id))
    const b = await binding(model, report), kem = await encapsulate(b.enc)
    const hp = await hpke(kem.sharedSecret, b)
    const encrypted_request = hex(cat(kem.cipherText, await hp.request('encrypt', frame)))
    return { headers: b.headers, body: { model, encrypted_request, stream: true }, ...stream(hp, id) }
  } catch { fail('ENCRYPT') }
}

// 假上游与互操作测试共用帧编码和密钥派生，浏览器调用方只需 seal。
export const wire = Object.freeze({ binding, hpke, pack, unpack, stream, bucket })
