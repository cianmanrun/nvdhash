import { attest } from './attest.js'
import { seal } from './seal.js'
import { count, fail, payment } from './meter.js'
import { events } from './wire.js'
import { models } from './prices.js'

const blank = () => ({ kind: null, credit: 0, spent: 0, total: 0, resetsAt: null })
const account = () => import('../pool-account.js')
function output({ onText, onThink }) {
  let text = ''
  const calls = new Map()
  function push(chunk) {
    const d = chunk.choices?.[0]?.delta
    if (!d) return
    const thought = d.reasoning_content ?? d.reasoning
    if (typeof thought === 'string' && thought) onThink?.(thought)
    if (typeof d.content === 'string' && d.content) { text += d.content; onText?.(d.content) }
    for (const v of d.tool_calls || []) {
      const i = v.index ?? 0
      if (!count(i) || i > 127) fail('STREAM')
      const call = calls.get(i) || { id: '', type: 'function', function: { name: '', arguments: '' } }
      if (v.id) call.id = v.id
      if (v.function?.name) call.function.name += v.function.name
      if (v.function?.arguments) call.function.arguments += v.function.arguments
      calls.set(i, call)
    }
  }
  return { push, result: () => ({ text, toolCalls: [...calls.keys()].sort((a, b) => a - b).map(i => calls.get(i)) }) }
}

export function createAI({ request = fetch, verifyHardware = attest, wallet = account } = {}) {
  let current, tail = Promise.resolve()
  const session = blank()
  // 查一个币要问三四轮，两分钟内沿用同一次核验过的钥匙；过期或出错就重新核验
  const held = new Map()
  async function hardware(model, signal) {
    const h = held.get(model); if (h && Date.now() - h.at < 120000) return h.att
    const att = await verifyHardware(model, signal); if (att.ok && att.key) held.set(model, { at: Date.now(), att }); else held.delete(model)
    return att
  }
  function emit() {
    const { kind, credit, spent, total, resetsAt } = current || blank()
    Object.assign(session, { kind, credit, spent, total, resetsAt })
    globalThis.dispatchEvent?.(new Event('ai'))
    return session
  }
  function enqueue(fn) {
    const p = tail.then(fn)
    tail = p.catch(() => {})
    return p
  }
  async function api(op, data, { signal, sid, pay, headers } = {}) {
    const h = { ...headers }
    if (sid) h.authorization = 'Bearer ' + sid
    if (pay) h['x-selora-pay'] = pay
    if (data) h['content-type'] = 'application/json'
    const res = await request('/api/ai/' + op, { method: data ? 'POST' : 'GET', cache: 'no-store',
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal, headers: h, body: JSON.stringify(data) })
      .catch(() => fail(signal?.aborted ? 'ABORTED' : 'AI_UNAVAILABLE'))
    if (res.ok && op === 'chat') {
      if (res.headers.get('content-type')?.split(';')[0] !== 'text/event-stream') fail('STREAM')
      return res.body
    }
    const json = await res.json().catch(() => fail('AI_UNAVAILABLE'))
    if (!res.ok) fail(json?.error?.code || 'AI_UNAVAILABLE')
    return json
  }
  async function info() {
    const price = await api('info')
    if (!count(price.unitLamports) || !price.unitLamports || !count(price.maxUnits) || price.maxUnits > 4096 ||
      (price.solUsd !== null || price.meterAvailable || price.freeAvailable) && (!Number.isFinite(price.solUsd) || price.solUsd <= 0) ||
      !Array.isArray(price.models) || price.models.some(m =>
        !models.some(p => p.id === m.id && p.input === m.input && p.output === m.output && p.cache === m.cache))) fail('PRICE')
    return price
  }
  async function verify(modelId) {
    held.delete(modelId)
    const { ok, checks, at } = await hardware(modelId)
    return { ok, checks, at }
  }
  async function end() {
    if (!current) return
    const { sid, reveal, k } = current
    const pay = reveal && !k ? '1:' + reveal(1) : undefined
    current = null
    emit()
    try { return await api('close', {}, { sid, pay, signal: AbortSignal.timeout(10000) }) }
    catch (e) { if (e.code !== 'SESSION') throw e }
  }
  function start(kind, price, r, reveal) {
    const total = kind === 'meter' ? r.total : r.allowance
    if (!count(total) || !total || !/^[a-f0-9]{64}$/.test(r.sid) || !Number.isFinite(r.solUsd) || r.solUsd <= 0 ||
      Math.abs(r.solUsd / price.solUsd - 1) > .02) fail('SESSION')
    current = { kind, price: { ...price, solUsd: r.solUsd }, k: 0, nanos: 0, spent: 0, credit: total,
      total, sid: r.sid, resetsAt: r.resetsAt, reveal }
    return emit()
  }
  const open = lamports => enqueue(async () => {
    const price = await info()
    const { unitLamports, payee, ttl, maxUnits } = price
    if (!price.meterAvailable || !payee) fail('AI_UNAVAILABLE')
    const amount = Number(lamports)
    if (!count(amount) || amount < unitLamports || amount % unitLamports || amount / unitLamports > maxUnits) fail('UNITS')
    await end()
    const expiresAt = Math.floor(Date.now() / 1000) + ttl
    const m = await (await wallet()).openMeter({ lamports, payee, unitLamports, expiresAt })
    const r = await api('session', { root: m.root })
    if (r.total !== m.units || r.total !== amount / unitLamports) fail('METER')
    return start('meter', price, r, k => m.reveal(k))
  })
  const claim = tier => enqueue(async () => {
    const price = await info()
    if (!price.freeAvailable) fail('AI_UNAVAILABLE')
    const choices = price.tiers.filter(t => tier == null || String(t.tier) === String(tier))
      .sort((a, b) => b.allowance - a.allowance)
    for (const t of choices) {
      let proof
      try { proof = await (await wallet()).dayProof(t.tier, price.day) }
      catch (e) { if (e.code === 'BALANCE') continue; throw e }
      await end()
      const { publicInputs, proof: bytes } = proof
      return start('free', price, await api('claim', { publicInputs, proof: bytes }))
    }
    fail('CREDIT')
  })

  const ask = options => enqueue(async () => {
    const { model, messages, tools, signal } = options
    signal?.throwIfAborted()
    if (!current || current.resetsAt <= Date.now() / 1000) fail('SESSION')
    const { price, sid } = current
    const spec = price.models.find(m => m.id === model)
    if (!spec || !Array.isArray(messages)) fail('INVALID_INPUT')
    if (!current.credit) fail('CREDIT')
    const att = await hardware(model, signal)
    if (!att.ok || !att.key || att.checks.some(c => c.ok === false)) fail('ATTESTATION')
    const inner = { model, messages, ...(tools?.length ? { tools } : {}) }
    const encrypted = await seal(inner, att.key)
    // 页面的 Server view 显示的就是网关经手的这串密文，不是另造的
    const seen = (dir, hex) => globalThis.dispatchEvent?.(new CustomEvent('ai-wire', { detail: { dir, n: hex.length / 2, hex: hex.slice(0, 1200) } }))
    seen('up', encrypted.body.encrypted_request)
    const bill = payment(current, price, spec, inner), out = output(options)
    signal?.throwIfAborted()
    const pay = bill.initial()
    try {
      const body = await api('chat', encrypted.body, { sid, pay, signal, headers: encrypted.headers })
      let done = false, receipt
      for await (const { type, data } of events(body)) {
        signal?.throwIfAborted()
        if (receipt) fail('STREAM')
        if (type === 'selora-pay' && !done) {
          const pay = bill.topup(data.need)
          if (!/^[a-f0-9]{64}$/.test(data.ticket)) fail('STREAM')
          const ack = await api('pay', { ticket: data.ticket }, { sid, signal, pay })
          if (ack.k !== data.need) fail('OVERCHARGE')
        } else if (type === 'selora-error' && !done && data.code === 'CREDIT') bill.exhausted(data)
        else if (type === 'selora' && done) receipt = data
        else if (type !== 'message' || done) fail('STREAM')
        else if (data === '[DONE]') { encrypted.finish(); done = true }
        else {
          for (const v of Object.values(data)) if (typeof v === 'string' && v.length > 190) seen('down', v)
          const chunk = await encrypted.open(data)
          if (chunk) { bill.observe(chunk, data); out.push(chunk) }
        }
      }
      if (!done || !receipt) fail('STREAM')
      const fee = bill.finish(receipt)
      emit()
      return { ...out.result(), ...fee }
    } catch (e) {
      // 断流后双方可能已看到不同的用量，不能用陈旧的基数再签下一次。
      held.delete(model)
      await end().catch(() => {})
      if (signal?.aborted) fail('ABORTED')
      if (typeof e.code === 'string') throw e
      if (globalThis.AI_DEBUG) console.log('原始错误', e)
      fail('STREAM')
    }
  })
  return { info, verify, session, open, claim, ask, close: () => enqueue(end) }
}

export const { info, verify, session, open, claim, ask, close } = createAI()
