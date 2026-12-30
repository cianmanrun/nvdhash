import { strict as assert } from 'node:assert'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gpu } from '../../app/js/ai/gpu.js'
import { rims } from '../../app/js/ai/gpu-rim.js'

const challenge = () => randomBytes(32).toString('hex')
const output = async (s, nonce) => {
  const checks = new Map(), t = performance.now()
  await gpu(s, nonce, (k, ok, detail) => checks.set(k, { ok, detail }))
  for (const k of ['payload', 'chain', 'signature', 'nonce', 'measurements', 'fwid', 'driver', 'vbios', 'mode'])
    assert.equal(checks.get('gpu.' + k)?.ok, true)
  for (const k of ['revocation', 'binding', 'debug']) assert.equal(checks.get('gpu.' + k)?.ok, null)
  return { devices: checks.get('gpu.payload').detail, mode: checks.get('gpu.mode').detail, ms: Math.round(performance.now() - t) }
}

const fixture = new URL('../../试验/匿名AI/', import.meta.url)
const sample = JSON.parse(await readFile(new URL('9f9183.json', fixture), 'utf8'))
const nonce = (await readFile(new URL('nonce.txt', fixture), 'utf8')).trim()
const payload = sample.model_attestations[0].nvidia_payload
console.log('NVIDIA fixture', await output(payload, nonce))

let failures = 0
async function reject(step, mutate, expected = nonce) {
  const p = JSON.parse(payload)
  mutate(p, p.evidence_list.at(-1))
  let failed
  await assert.rejects(gpu(JSON.stringify(p), expected, (k, ok) => { if (ok === false) failed = k }), { code: 'GPU_ATTESTATION' })
  assert.equal(failed, 'gpu.' + step)
  failures++
}
function flip(s, i) {
  const b = Buffer.from(s, 'base64')
  b[i < 0 ? b.length + i : i] ^= 1
  return b.toString('base64')
}
await reject('payload', p => { p.evidence_list = [] })
await reject('chain', p => { p.evidence_list.push(p.evidence_list[0]) })
await reject('chain', (p, e) => {
  const pem = Buffer.from(e.certificate, 'base64').toString()
  const changed = pem.replace(/([A-Za-z0-9+/=\n]+)-----END CERTIFICATE-----\s*$/, (_, s) => '\n' + flip(s, -1) + '\n-----END CERTIFICATE-----')
  assert.notEqual(changed, pem)
  e.certificate = Buffer.from(changed).toString('base64')
})
await reject('nonce', () => {}, challenge())
const fresh = challenge()
await reject('nonce', p => {
  p.nonce = fresh
  for (const d of p.evidence_list) d.nonce = fresh
}, fresh)
await reject('nonce', (_, e) => { e.nonce = fresh })
for (const i of [4, 52, -1]) await reject('signature', (_, e) => { e.evidence = flip(e.evidence, i) })
await reject('signature', (p, e) => { e.evidence = p.evidence_list[0].evidence })
const pin = rims.NV_GPU_VBIOS_G525_0220_886_9700FA0009
const original = pin.values[0], expires = pin.expires
try {
  pin.values[0] = ['11'.repeat(48)]
  await reject('vbios', () => {})
  pin.values[0] = original
  pin.expires = 1
  await reject('vbios', () => {})
} finally {
  pin.values[0] = original
  pin.expires = expires
}
console.log('Rejected invalid NVIDIA evidence and references', failures)

async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' })
  assert.equal(r.status, 200)
  return r.json()
}

// 逐字节对照生成时已验 XML 签名的清单，再对照全部活跃项和允许的替代值。
async function verifyRim([id, pin]) {
  const body = await get('https://rim.attestation.nvidia.com/v1/rim/' + id)
  assert.equal(body.id, id)
  const xml = Buffer.from(body.rim, 'base64').toString()
  assert.equal(createHash('sha256').update(xml).digest('hex'), pin.sha256)
  const path = Array.from(xml.matchAll(/<ds:X509Certificate>([^<]+)<\/ds:X509Certificate>/g), m => new X509Certificate(Buffer.from(m[1], 'base64')))
  assert.equal(path.at(-1).fingerprint256.replaceAll(':', '').toLowerCase(), '12977b5115acb0381179279fffeb5a8c4d264971ebb32298023a465fa41df5d1')
  assert.equal(Math.min(...path.map(c => c.validToDate.getTime())) / 1000, pin.expires)
  path.forEach((c, i) => {
    assert(c.verify((path[i + 1] ?? c).publicKey))
    assert(c.validFromDate <= Date.now() && Date.now() < c.validToDate)
  })
  const values = {}
  for (const [tag, k] of xml.matchAll(/<ns0:Resource [^>]*index="(\d+)" active="True"[^>]*>/g))
    values[k] = Array.from(tag.matchAll(/:Hash\d+="([a-fA-F0-9]{96})"/g), m => m[1].toLowerCase())
  assert.deepEqual(values, pin.values)
  console.log(id, Object.keys(values).length)
}
if (process.argv.includes('--online')) {
  await Promise.all(Object.entries(rims).map(verifyRim))
  for (const model of ['z-ai/glm-5.3-flash', 'Qwen/Qwen3.8-27B', 'Qwen/Qwen3.6-35B-A3B-FP8',
    'deepseek-ai/DeepSeek-V4.1-Flash-1214', 'moonshotai/kimi-k3.1-pro']) {
    const nonce = challenge(), q = new URLSearchParams({ model, nonce, key_mode: 'ephemeral', signing_algo: 'ml-dsa-65' })
    const { model_attestations: reports } = await get('https://cloud-api.near.ai/v1/attestation/report?' + q)
    assert(reports.length)
    for (const r of reports) {
      assert.equal(r.model_name, model)
      console.log(model, await output(r.nvidia_payload, nonce))
    }
  }
}
