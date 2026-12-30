import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { lab } from './lab.mjs'
import { seal } from '../../app/js/ai/seal.js'
import { createAI } from '../../app/js/ai/index.js'
import { generateSeed, prepareDeposit, recover, leaf, merkle, proveDay } from '../../sol/client/index.mjs'
import { reveal } from './meter.mjs'
import { base58 } from '../../app/pool/wire.mjs'

const base = fileURLToPath(new URL('./.runs/', import.meta.url))
mkdirSync(base, { recursive: true })
const dir = mkdtempSync(join(base, 'http-')), roots = new Set()
const s = await lab({ dir, knownRoot: (tree, root) => tree === 0 && roots.has(root) })
const { model, trace, paid } = s, userWallet = base58(randomBytes(32))
const output = [], writes = [process.stdout, process.stderr].map(stream => {
  const write = stream.write
  stream.write = function (b, ...args) {
    output.push(String(b))
    return write.call(this, b, ...args)
  }
  return () => { stream.write = write }
})
const prompt = 'query-' + randomBytes(26).toString('hex'), secret = 'tool-' + randomBytes(20).toString('hex')
const opts = (msg = '') => ({ model, messages: [{ role: 'user', content: msg + prompt + ' ' + userWallet }],
  tools: [{ type: 'function', function: { name: 'inspect_token', description: secret } }] })
const api = () => createAI(s.hooks)
const post = async (path, data, sid, pay, headers = {}) => {
  const r = await s.hooks.request('/api/ai/' + path, { method: 'POST', headers: {
    'content-type': 'application/json', ...(sid ? { authorization: 'Bearer ' + sid } : {}),
    ...(pay ? { 'x-selora-pay': pay } : {}), ...headers }, body: JSON.stringify(data) })
  return { status: r.status, body: await r.text() }
}
const proof = async tier => {
  const seed = await generateSeed(), day = Math.floor(Date.now() / 86400000)
  const { part, memo } = await prepareDeposit(seed, 2, 500, true)
  const unlockDay = day + 30, l = leaf(part, 2, 500, unlockDay)
  const [note] = await recover(seed, [{ type: 'Note', tree: 0, index: 0, leaf: l, asset: 2, unlockDay, amount: '500', memo }])
  roots.add(merkle([l]).root.slice(-64))
  return proveDay({ seed, note, leaves: [l], tier, day })
}
function rows() {
  const db = new DatabaseSync(join(dir, 'ai.sqlite'), { readOnly: true })
  try { return db.prepare('SELECT kind,total,spent,k,state FROM meters ORDER BY rowid').all() }
  finally { db.close() }
}
function privacy() {
  const paths = readdirSync(dir)
  assert(paths.every(x => /^ai\.sqlite(-wal|-shm)?$/.test(x)))
  const files = paths.map(x => readFileSync(join(dir, x)))
  const logs = output.join(''), dump = JSON.stringify(trace) + logs
  for (const marker of [prompt, userWallet, secret, userWallet.slice(-8)]) {
    assert(!dump.includes(marker))
    for (const f of files) assert(!f.includes(marker))
  }
  const calls = trace.filter(x => x.path.endsWith('/chat')), sent = trace.filter(x => x.port === 41171)
  assert(calls.length && sent.length)
  for (const r of sent) {
    const envelope = JSON.parse(r.body)
    assert.deepEqual(Object.keys(envelope).sort(), ['encrypted_request', 'model', 'stream'])
    assert.equal(r.headers.authorization, 'Bearer ' + s.env.NEAR_AI_API_KEY)
    assert(!Object.keys(r.headers).some(x => /selora|forwarded|cookie|real-ip|referer|traceparent|request-id/.test(x)))
    assert(calls.some(x => r.body === x.body))
  }
  for (const r of trace) {
    assert(!r.responseHeaders?.['set-cookie'])
    const sid = r.headers.authorization?.slice(7)
    const ct = r.path.endsWith('/chat') ? JSON.parse(r.body).encrypted_request : ''
    const blocks = [ct?.slice(0, 64), ...Array.from(r.reply.matchAll(/"encrypted_\w+":"([\da-f]{64})/g), v => v[1])].filter(Boolean)
    for (const x of [sid, '127.0.0.1', '::ffff:', s.env.NEAR_AI_API_KEY, ...blocks]) if (x) {
      assert(!logs.includes(x))
      for (const f of files) assert(!f.includes(x))
    }
    for (const x of blocks) for (const f of files) assert(!f.includes(Buffer.from(x, 'hex')))
    if (r.port !== 41171) assert(!JSON.stringify(r).includes(s.env.NEAR_AI_API_KEY))
  }
  console.log('privacy', trace.length, 'requests,', sent.length, 'upstream,', paths.join(' '))
}

try {
  const c = api()
  await c.open(10000)
  let text = '', thought = ''
  const a = await c.ask({ ...opts(), onText: x => { text += x }, onThink: x => { thought += x } })
  assert.equal(text, 'Answer ' + userWallet.slice(-8))
  assert.equal(thought, 'reason')
  assert.equal(a.text, text)
  assert.deepEqual(a.toolCalls[0].function, { name: 'inspect_token', arguments: '{"mint":"token"}' })
  assert.equal(a.cost, 6)
  assert.equal(c.session.credit, 94)
  const extra = trace.filter(r => r.path.endsWith('/pay'))
  assert(extra.length >= 1)
  const old = extra[0]
  assert.equal((await post('pay', JSON.parse(old.body), old.headers.authorization.slice(7), old.headers['x-selora-pay'])).status, 400)
  const b = await c.ask(opts())
  assert.equal(b.cost, 5)
  assert.equal((await c.close()).spent, 11)
  assert.equal(paid[0].k, Math.ceil(2 * ((80 - 10) * 80 + 10 * 12 + 90 * 500) / 10000))
  console.log('meter', a.cost, '+', b.cost, '=', paid[0].k, 'first top-ups', extra.length)
  const m = s.wallet.openMeter({ lamports: 10000, unitLamports: 100, payee: s.env.AI_PAYEE, expiresAt: Math.floor(Date.now() / 1000) + 1200 })
  const reg = async () => JSON.parse((await post('session', { root: m.root })).body).sid
  const sid = await reg(), other = await reg()
  const box = await seal(opts(), s.report), send = (id, pay) => post('chat', box.body, id, pay, box.headers)
  const no = await send(sid)
  assert.equal(no.status, 402)
  assert.equal(JSON.parse(no.body).need, 1)
  assert.equal((await send(sid, '1:' + m.reveal(2))).status, 403)
  assert.equal((await post('chat', { ...box.body, messages: [] }, sid, null, box.headers)).status, 400)
  const yes = '20:' + m.reveal(20)
  assert.equal(reveal({ ...m, total: 100, k: 20, kind: 'meter', pre: m.reveal(20).slice(-64) }, yes).k, 20)
  const boxes = await Promise.all([box, seal(opts(), s.report), seal(opts(), s.report)])
  const parallel = await Promise.all(boxes.map(x => post('chat', x.body, sid, yes, x.headers)))
  assert.deepEqual(parallel.map(x => JSON.parse(x.body.split('event: selora\ndata: ')[1]).spent).sort((a, b) => a - b), [6, 11, 16])
  assert.equal((await send(other, yes)).status, 403)
  assert.equal((await send(sid, '19:' + m.reveal(19))).status, 403)
  await post('close', {}, sid)
  assert.equal(paid.at(-1).k, 16)
  const clients = Array.from({ length: 20 }, api)
  await Promise.all(clients.map(async c => {
    await c.open(10000)
    assert.equal((await c.ask(opts())).cost, 6)
    await c.close()
  }))
  assert.equal(new Set(paid.map(x => x.root)).size, 22)
  assert(paid.slice(-20).every(x => x.k === 6))
  console.log('20 concurrent sessions, observed upstream peak', s.stats().peak, 'same session 3 parallel requests, settled 16/20')
  await c.open(10000)
  const ac = new AbortController(), before = s.stats().generated
  await assert.rejects(c.ask({ ...opts('slow'), signal: ac.signal, onText: () => ac.abort() }), { code: 'ABORTED' })
  assert.equal(paid.at(-1).k, 2)
  console.log('disconnect after', s.stats().generated - before, 'frames, settled', paid.at(-1).k)
  await c.open(10000)
  assert.equal((await c.ask(opts('short'))).cost, 1)
  const end = await c.close()
  assert(end.k > 1 && paid.at(-1).k === 1)
  console.log('short answer authorized', end.k, 'settled 1')
  for (const [msg, code] of [['inflate', 'OVERCHARGE'], ['abort', 'UPSTREAM_ABORT'], ['excess', 'OVERCHARGE']]) {
    s.inflate(msg === 'excess')
    const n = trace.length
    await c.open(10000)
    await assert.rejects(c.ask(opts(msg)), { code })
    assert(!trace.slice(n).some(x => x.path.endsWith('/pay')))
  }
  s.inflate(false)
  await c.open(100)
  await assert.rejects(c.ask(opts()), { code: 'CREDIT' })
  assert.equal(paid.at(-1).k, 1)
  const fail = createAI({ ...s.hooks, verifyHardware: async () => ({ ok: false, checks: [] }) })
  await fail.open(10000)
  const n = trace.length
  await assert.rejects(fail.ask(opts()), { code: 'ATTESTATION' })
  assert.equal(trace.length, n)
  await fail.close()
  assert.equal(paid.at(-1).k, 0)

  const first = await proof(100)
  const wrong = { ...first, proof: first.proof.slice(0, -2) + (first.proof.endsWith('ff') ? '00' : 'ff') }
  assert.equal((await post('claim', wrong)).status, 403)
  const t = performance.now()
  const entries = await Promise.all([post('claim', first), post('claim', first)])
  assert.deepEqual(entries.map(r => r.status).sort(), [200, 409])
  const ms = performance.now() - t
  const second = await proof(300)
  const free = createAI({ ...s.hooks, wallet: async () => ({ dayProof: () => second }) })
  assert.equal((await free.claim()).credit, 30)
  assert.deepEqual(rows().filter(m => m.kind === 'free').map(x => x.total), [15, 30])
  assert.equal((await free.ask(opts())).cost, 6)
  await free.close()
  console.log('WASM day proof, two concurrent claims', Math.round(ms), 'ms, budget 45: 15 + 30')
  privacy()
} finally { await s.stop(); writes.forEach(f => f()) }
privacy()
