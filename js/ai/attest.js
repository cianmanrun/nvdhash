import { bytes, equal, hash, hex } from './cert.js'
import { snp, tdx } from './cpu.js'
import { gpu } from './gpu.js'
import { known } from './roots.js'

const algo = 'ml-dsa-65', mode = 'ephemeral'
const utf = s => new TextEncoder().encode(s)
const parse = x => typeof x === 'string' ? JSON.parse(x) : x
const random = n => crypto.getRandomValues(new Uint8Array(n))
const require = x => { if (!x) throw Error('Invalid attestation evidence.') }
const sha = (...a) => hash('SHA-256', ...a)
const digest = (...a) => hash('SHA-384', ...a)

// 只解已知 SCALE 版本，不从任意偏移扫描报告，不回退到未验证的备用字段。
function envelope(s) {
  const b = bytes(s)
  let p = 0
  const take = n => { require(p + n <= b.length); p += n; return b.subarray(p - n, p) }
  const size = () => {
    const x = take(1)[0]
    if (!(x & 3)) return x >>> 2
    if ((x & 3) === 1) return (x >>> 2) + take(1)[0] * 64
    require((x & 3) === 2)
    const y = take(3)
    return (x >>> 2) + y[0] * 64 + y[1] * 16384 + y[2] * 4194304
  }
  const vec = () => take(size())
  const str = () => new TextDecoder('utf-8', { fatal: true }).decode(vec())
  const list = f => { const n = size(); require(n <= 4096); return Array.from({ length: n }, f) }
  const type = hex(take(2)), amd = type === '0003', report = vec()
  require(amd || type === '0000')
  if (amd) list(vec)
  else list(() => { take(8); vec(); str(); vec() })
  const config = amd ? str() : null
  const log = list(() => ({ imr: 3, event_type: 0x08000001, event: str(), event_payload: hex(vec()), digest: '' }))
  const data = take(64)
  str()
  require(p === b.length)
  return { amd, report, config, log, data }
}

async function measure(model, e, r, check) {
  const t = parse(r.info.tcb_info), q = e.report
  require(typeof t.app_compose === 'string' && t.app_compose.length)
  const compose = hex(await sha(utf(t.app_compose)))
  let id, instance, measured
  if (e.amd) {
    const host = await sha(utf('dstack-mr-config-v3:\0'), utf(e.config)), cfg = JSON.parse(e.config)
    check('host', equal(host, q.subarray(192, 224)) && cfg.version === 3 && cfg.key_provider === 'kms', 'SNP HOST_DATA v3, KMS')
    check('rtmr', null, 'SEV-SNP provides a launch measurement and HOST_DATA instead of TDX registers.')
    id = cfg.app_id
    instance = cfg.instance_id
    measured = cfg.compose_hash
  } else {
    const log = e.log, regs = Array.from({ length: 4 }, () => new Uint8Array(48)), boot = new Map()
    require(Array.isArray(log) && log.length <= 4096)
    let ready = false
    for (const x of log) {
      const { event: name, imr: i } = x
      require(Number.isInteger(i) && regs[i] && typeof x.digest === 'string')
      let d = bytes(x.digest.replace(/^0x/i, ''))
      if (i === 3) {
        require(x.event_type === 0x08000001 && typeof name === 'string' && !name.includes(':'))
        const data = bytes((x.event_payload ?? '').replace(/^0x/i, ''))
        const h = await digest(bytes('01000008'), utf(':' + name + ':'), data)
        require(!d.length || equal(d, h))
        d = h
        if (name === 'system-ready') ready = true
        if (!ready && ['app-id', 'instance-id', 'compose-hash', 'mr-kms', 'os-image-hash'].includes(name)) {
          require(!boot.has(name))
          boot.set(name, hex(data))
        }
      }
      require(d.length === 48)
      regs[i] = await digest(regs[i], d)
    }
    if (e.data) check('boot', null, 'Only the runtime log was replayed for SCALE TDX evidence.')
    else check('boot', regs.slice(0, 3).every((v, i) => equal(v, q.subarray(376 + i * 48, 424 + i * 48))), 'RTMR0–2 digest replay')
    check('rtmr', ready && equal(regs[3], q.subarray(520, 568)), 'RTMR3 runtime event replay')
    check('config', q[232] === 1 && hex(q.subarray(233, 265)) === compose, 'TDX MRCONFIGID')
    id = boot.get('app-id')
    instance = boot.get('instance-id')
    measured = boot.get('compose-hash')
  }
  const launch = e.amd ? q.subarray(144, 192) : q.subarray(184, 232)
  check('launch', launch.some(Boolean), hex(launch))
  check('compose', measured === compose && (!Object.hasOwn(t, 'compose_hash') || t.compose_hash === compose), compose)
  check('app', /^[0-9a-f]{40}$/.test(id) && id === r.info.app_id && /^[0-9a-f]{40}$/.test(instance) && instance === r.info.instance_id, id)
  check('deployment', known(model, compose, hex(launch)), 'NEAR deployment baseline, 2026-12-29')
  check('source', null, 'The measured configuration and launch digest have no independently verified source build.')
}

// https://docs.near.ai/cloud/verification/reference/quote-nonce-signer
async function binding(model, r, nonce, signed, check) {
  const sig = bytes(r.signing_public_key), n = bytes(nonce)
  check('signer', r.signing_algo === algo && sig.length === 1952 && !r.tls_cert_fingerprint &&
    r.signing_address === hex(await hash('SHA-512', sig)), algo)
  let expected
  if (model) {
    const name = utf(model), size = new Uint8Array(4), enc = bytes(r.encryption_public_key)
    new DataView(size.buffer).setUint32(0, name.length)
    check('profile', r.key_mode === mode && r.model_name === model && enc.length === 1216, model)
    expected = await hash('SHA-512', utf('nearai-ephemeral-xwing-' + algo + '-model-key-v1\0'), enc, sig, size, name, bytes('00'), n)
  } else expected = await hash('SHA-512', utf('nearai-gateway-key-v1\0' + algo + '\0'), sig, bytes('00'), n)
  check('nonce', n.length === 32 && nonce === r.request_nonce && equal(signed, expected), 'SHA-512, 256-bit challenge')
  if (model) check('xwing', true, 'X-Wing, ML-DSA-65 and model ID')
  else check('tls', null, 'Browser Fetch does not expose the peer certificate for TLS key binding.')
}

async function verify(model, r, nonce) {
  const checks = [], prefix = model ? 'model.' : 'gateway.'
  const add = (key, ok, detail) => checks.push({ key, ok, detail })
  const check = (key, ok, detail) => {
    add(prefix + key, ok, ok === false ? 'Attestation verification failed.' : detail)
    require(ok === true || ok === null)
  }
  try {
    const e = Object.hasOwn(r, 'dstack_attestation') ? envelope(r.dstack_attestation) :
      { report: bytes(r.intel_quote), log: parse(r.event_log) }
    require(model || !e.amd)
    const signed = await (e.amd ? snp : tdx)(e.report, check)
    require(!e.data || equal(e.data, signed))
    require(model && !Object.hasOwn(r, 'report_data') || equal(bytes(r.report_data.replace(/^0x/i, '')), signed))
    await binding(model, r, nonce, signed, check)
    await measure(model, e, r, check)
    if (model) await gpu(r.nvidia_payload, nonce, add)
    const { encryption_public_key, signing_public_key } = r
    return { ok: true, checks, key: { model_name: model, signing_algo: algo, key_mode: mode, encryption_public_key, signing_public_key } }
  } catch {
    if (checks.at(-1)?.ok !== false) add(prefix + 'evidence', false, 'The evidence or its verification material is invalid or unavailable.')
    return { ok: false, checks }
  }
}

async function request(model, signal) {
  const nonce = hex(random(32))
  const params = new URLSearchParams({ nonce, signing_algo: algo, include_tls_fingerprint: 'false' })
  if (model) for (const [k, v] of Object.entries({ model, key_mode: mode, provider: 'near' })) params.set(k, v)
  const res = await fetch('https://cloud-api.near.ai/v1/attestation/report?' + params, {
    signal, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: model ? { 'x-no-aliasing': 'true' } : {},
  })
  require(res.ok)
  const data = await res.json()
  if (!model) return verify(null, data.gateway_attestation, nonce)
  const rows = data.model_attestations
  require(Array.isArray(rows) && rows.length && rows.length <= 32)
  const results = await Promise.all(rows.map(r => verify(model, r, nonce)))
  const valid = results.filter(x => x.ok)
  const chosen = valid.length ? valid[random(1)[0] % valid.length] : results[0]
  chosen.checks.push({ key: 'replicas', ok: !!valid.length, detail: valid.length + '/' + rows.length })
  return chosen
}

export async function attest(model, signal) {
  try {
    require(typeof model === 'string' && model && !model.includes('\0'))
    const timer = AbortSignal.timeout(60000), abort = signal ? AbortSignal.any([signal, timer]) : timer
    const [gateway, selected] = await Promise.all([request(null, abort), request(model, abort)])
    abort.throwIfAborted()
    const ok = gateway.ok && selected.ok
    return { ok, checks: [...gateway.checks, ...selected.checks], at: Date.now(), ...(ok ? { key: selected.key } : {}) }
  } catch {
    signal?.throwIfAborted()
    return { ok: false, checks: [{ key: 'report', ok: false, detail: 'Fresh attestation evidence is unavailable.' }], at: Date.now() }
  }
}
