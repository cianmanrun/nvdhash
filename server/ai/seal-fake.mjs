import { xwing, cat, hex, bytes } from '../../app/js/ai/vendor/xwing.js'
import { wire } from '../../app/js/ai/seal.js'

const invalid = () => { throw Object.assign(new Error('Invalid encrypted request.'), { code: 'BAD_ENVELOPE' }) }
const random = n => crypto.getRandomValues(new Uint8Array(n))
const numbers = (usage, names) => Object.fromEntries(names.filter(k => Number.isSafeInteger(usage?.[k]) && usage[k] >= 0).map(k => [k, usage[k]]))
function metadata(data, model) {
  const out = { model }
  if (typeof data.id === 'string') out.id = data.id
  const usage = numbers(data.usage, ['prompt_tokens', 'completion_tokens', 'total_tokens', 'images'])
  const input = numbers(data.usage?.prompt_tokens_details, ['cached_tokens', 'audio_tokens'])
  const output = numbers(data.usage?.completion_tokens_details, ['reasoning_tokens', 'audio_tokens', 'accepted_prediction_tokens', 'rejected_prediction_tokens'])
  if (Object.keys(input).length) usage.prompt_tokens_details = input
  if (Object.keys(output).length) usage.completion_tokens_details = output
  if (Object.keys(usage).length) out.usage = usage
  return out
}

// 只供本机测试。签名公钥占位只参与路由绑定，不模拟证书或签名。
export async function fakeKeys() {
  const { publicKey, secretKey } = xwing.keygen(), seen = new Map()
  const report = { encryption_public_key: hex(publicKey), signing_public_key: hex(random(1952)),
    key_mode: 'ephemeral', signing_algo: 'ml-dsa-65' }
  async function receive(body, headers) {
    const { model, stream, encrypted_request } = body
    if (stream !== true || Object.keys(body).length !== 3) invalid()
    const b = await wire.binding(model, report), h = new Headers(headers)
    for (const [name, value] of Object.entries(b.headers)) if (name !== 'x-no-aliasing' && h.get(name) !== value) invalid()
    const raw = bytes(encrypted_request)
    if (raw.length < 1392 || (raw.length - 1136) % 256) invalid()
    const hp = await wire.hpke(xwing.decapsulate(raw.slice(0, 1120), secretKey), b)
    const frame = await hp.request('decrypt', raw.subarray(1120)), now = Math.floor(Date.now() / 1000)
    if (frame[0] !== 4 || Math.abs(now - Number(new DataView(frame.buffer).getBigUint64(1))) > 300) invalid()
    const id = frame.slice(9, 25), inner = wire.unpack(frame, 25)
    if (inner.model !== model || inner.stream !== true) invalid()
    for (const [key, exp] of seen) if (exp <= now) seen.delete(key)
    if (seen.has(hex(id)) || seen.size >= 4096) invalid()
    seen.set(hex(id), now + 660)
    const salt = random(16), encrypt = await hp.response(id, salt)
    let seq = 0, done = false
    async function send(kind, name, data) {
      if (done) invalid()
      done = kind !== 2
      const blob = await encrypt('encrypt', kind, seq++, wire.pack(data))
      const outer = kind === 2 ? metadata(data, model) : {}
      return { ...outer, [name]: hex(cat(salt, blob)) }
    }
    return {
      inner,
      event: chunk => send(2, 'encrypted_event', chunk),
      end: () => send(3, 'encrypted_end', { chunk_count: seq }),
      abort: () => send(4, 'encrypted_abort', { chunk_count: seq, error: { type: 'stream_error', code: 'aborted', message: 'The response was interrupted.' } }),
    }
  }
  return { report, receive: (body, headers) => receive(body, headers).catch(invalid) }
}
