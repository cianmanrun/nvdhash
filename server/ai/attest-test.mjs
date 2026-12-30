import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { models } from './index.mjs'
import { attest } from '../../app/js/ai/attest.js'
import { bytes, chain, hash, hex, pem } from '../../app/js/ai/cert.js'
import { roots } from '../../app/js/ai/roots.js'

const ids = models.map(m => m.id), real = fetch, random = crypto.getRandomValues
const now = () => performance.now()
const samples = new Map(), seen = new Set(), results = {}
function record(model, result, ms) {
  const checks = Object.fromEntries(result.checks.map(x => [x.key, x.ok === null ? '?' : x.ok ? 'ok' : 'FAIL']))
  assert.equal(result.ok, true, model + ' ' + JSON.stringify(checks))
  assert.ok(result.checks.every(x => x.ok !== false))
  for (const k of ['gateway.nonce', 'model.nonce', 'model.xwing', 'model.deployment', 'gpu.signature', 'gpu.nonce']) assert.equal(checks[k], 'ok')
  for (const k of ['gateway.tls', 'gateway.source', 'model.source', 'gpu.revocation', 'gpu.binding', 'gpu.debug']) assert.equal(checks[k], '?')
  const detail = k => result.checks.find(x => x.key === k)?.detail
  console.log(model, Math.round(ms) + ' ms', detail('model.format'), detail('replicas'), detail('gpu.payload'))
  for (const k in checks) (results[k] ??= {})[ids.indexOf(model) + 1] = checks[k]
}

async function live(model) {
  let gateway, rows
  globalThis.fetch = async (url, init) => {
    const u = new URL(url)
    if (u.hostname !== 'cloud-api.near.ai') return real(url, init)
    const nonce = u.searchParams.get('nonce')
    assert.match(nonce, /^[\da-f]{64}$/)
    assert(!seen.has(nonce))
    seen.add(nonce)
    const r = await real(url, { ...init, headers: { ...init.headers, Origin: 'http://localhost:41178' } })
    assert(r.ok && ['*', 'http://localhost:41178'].includes(r.headers.get('access-control-allow-origin')))
    const data = await r.clone().json()
    if (u.searchParams.has('model')) rows = data.model_attestations
    else gateway = data.gateway_attestation
    return r
  }
  const t = now(), result = await attest(model)
  record(model, result, now() - t)
  const row = rows.find(x => x.encryption_public_key === result.key.encryption_public_key && x.signing_public_key === result.key.signing_public_key)
  assert(row && row.request_nonce !== gateway.request_nonce)
  const type = row.dstack_attestation ? 'snp' : 'tdx'
  if (!samples.has(type)) samples.set(type, { model, row, gateway })
}

function flip(s, i, mask = 1) {
  const b = Buffer.from(s, 'hex')
  b[i] ^= mask
  return b.toString('hex')
}
async function negatives(type) {
  const src = samples.get(type), amd = type === 'snp', key = amd ? 'dstack_attestation' : 'intel_quote'
  let count = 0
  // 只在测试中重放同一组真实报告。固定挑战，排除随机数不匹配掩盖其他检查失败。
  async function replay(change, fresh = false) {
    const { model, row, gateway } = structuredClone(src)
    const nonces = [gateway.request_nonce, row.request_nonce]
    change(row, gateway, nonces)
    crypto.getRandomValues = a => {
      if (a.length !== 32 || fresh) return random.call(crypto, a)
      a.set(bytes(nonces.shift()))
      return a
    }
    globalThis.fetch = async url => {
      const u = new URL(url)
      assert.equal(u.hostname, 'cloud-api.near.ai')
      return Response.json(u.searchParams.has('model') ? { model_attestations: [row] } : { gateway_attestation: gateway })
    }
    return attest(model)
  }
  async function reject(k, change, fresh) {
    const result = await replay(change, fresh)
    assert(!result.ok && !result.key && result.checks.some(x => x.key === k && x.ok === false), type + ' ' + k)
    count++
  }
  const t = now()
  assert((await replay(() => {})).ok)
  console.log(type, 'local verification, 1 gateway + 1 replica', Math.round(now() - t) + ' ms')
  await reject('model.signature', x => { x[key] = flip(x[key], amd ? 676 : 636) })
  await reject('model.debug', x => { x[key] = flip(x[key], amd ? 14 : 168, amd ? 8 : 1) })
  await reject('model.nonce', x => { x.request_nonce = flip(x.request_nonce, 0) })
  await reject('model.nonce', (x, _, challenges) => { x.request_nonce = challenges[1] = flip(x.request_nonce, 1) })
  await reject('model.nonce', x => { x.encryption_public_key = flip(x.encryption_public_key, 800) })
  await reject('model.signer', x => { x.signing_public_key = flip(x.signing_public_key, 0) })
  await reject('model.profile', x => { x.model_name += '-alias' })
  await reject('model.nonce', () => {}, true)
  await reject('gateway.nonce', () => {}, true)
  await reject('gateway.signature', (_, x) => { x.intel_quote = flip(x.intel_quote, 636) })
  await reject('gateway.debug', (_, x) => { x.intel_quote = flip(x.intel_quote, 168) })
  await reject(amd ? 'model.compose' : 'model.config', x => {
    const t = x.info.tcb_info
    x.info.tcb_info = typeof t === 'string' ? JSON.parse(t) : t
    x.info.tcb_info.app_compose += ' '
  })
  if (!amd) await reject('model.rtmr', x => {
    if (typeof x.event_log === 'string') x.event_log = JSON.parse(x.event_log)
    x.event_log.find(y => y.event === 'app-id').event_payload = '00'
  })
  await reject('gpu.payload', x => { x.nvidia_payload = '' })
  const q = Buffer.from(src.gateway.intel_quote, 'hex'), path = pem(q.toString())
  await assert.rejects(chain(path, roots.Milan))
  await assert.rejects(chain([{ ...path[0], to: 0 }, ...path.slice(1)], roots.Intel))
  console.log(type, count + 2, 'negative tests passed')
}

async function browser() {
  const { chromium } = await import('file:///G:/Build/BJF%20DEV助手/node_modules/playwright-core/index.mjs')
  const server = createServer(async (req, res) => {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); return res.end('<!doctype html>') }
    if (!/^\/(attest|cert|cpu|roots|gpu|gpu-rim)\.js$/.test(req.url)) return res.writeHead(404).end()
    res.setHeader('Content-Type', 'text/javascript')
    res.end(await readFile(new URL('../../app/js/ai' + req.url, import.meta.url)))
  })
  await new Promise(resolve => server.listen(41178, '127.0.0.1', resolve))
  let chrome
  try {
    chrome = await chromium.launch({ channel: 'chrome', headless: true })
    const page = await chrome.newPage()
    await page.goto('http://127.0.0.1:41178')
    for (const id of ids) {
      const t = now()
      const result = await page.evaluate(async m => {
        const { attest } = await import('/attest.js'), { ok, checks } = await attest(m)
        return { ok, checks }
      }, id)
      record(id, result, now() - t)
    }
  } finally { await chrome?.close(); server.close() }
}

if (process.argv.includes('--browser')) await browser()
else {
  try {
    for (const id of ids) await live(id)
    for (const type of ['tdx', 'snp']) await negatives(type)
  } finally { globalThis.fetch = real; crypto.getRandomValues = random }
  for (const name of ['Milan', 'Genoa', 'Turin']) {
    const r = await fetch('https://kdsintf.amd.com/vcek/v1/' + name + '/cert_chain')
    const [, ark] = pem(await r.text())
    assert.equal(hex(await hash('SHA-256', ark.spki)), roots[name])
  }
  console.log('AMD ARK pins verified')
}
console.table(results)
