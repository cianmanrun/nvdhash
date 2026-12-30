import { test } from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { EventEmitter } from 'node:events'
import { generateKeyPairSync, sign } from 'node:crypto'
import { stat, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { base58 } from '../client/wire.js'
import { chat, events } from '../client/chat.js'
import { verifyReceipt } from '../client/receipt.js'
import { cost, createPool, detectRuntime, maxModelBytes, vramCost } from '../inference.mjs'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const machine = base58(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32))
const signer = bytes => sign(null, bytes, privateKey).toString('base64')
const [a, b, c] = ['a', 'b', 'c'].map(v => v.repeat(64))
const question = { model: a, messages: [{ role: 'user', content: 'What is 2 + 2?' }], max_tokens: 16, temperature: 0 }
const answer = '你好🍋\n'
const base = 'https://machine.invalid'
const GiB = 1024 ** 3
const gpuList = (free = 80000) => 'Available devices:\n  CUDA0: NVIDIA H100 80GB HBM3 (81000 MiB, ' + free + ' MiB free)\n'

function mockResponse() {
  return Object.assign(new EventEmitter(), {
    headers: new Headers(), data: '', headersSent: false,
    setHeader(k, v) { this.headers.set(k, v) },
    write(data) { this.data += data; this.headersSent = true; return true },
    end(data) { this.write(data) },
    destroy() { this.destroyed = true },
    read() { return new Response(this.data, { headers: this.headers }) }
  })
}

function setup(t, opts = {}) {
  const started = [], removed = [], generated = []
  const pool = createPool({
    budget: opts.budget ?? 2 * cost(10), binary: 'llama-server', sign: opts.sign ?? signer, machine, runtime: opts.runtime,
    materialize: async k => ({ path: k, cleanup: async () => removed.push(k) })
  })
  t.after(() => pool.close())
  t.mock.method(cp, 'execFile', (binary, args, options, cb) => {
    if (binary === 'nvidia-smi') return cb(null,'81000')
    assert.deepEqual(args, ['--list-devices'])
    cb(null, opts.devices.shift())
  })
  t.mock.method(cp, 'fork', (file, [binary, ...args], options) => {
    const get = key => args[args.indexOf(key) + 1]
    const child = new EventEmitter()
    child.connected = true
    child.disconnect = () => child.emit('exit')
    started.push({ binary, args, options, child, alias: get('--alias'), port: get('--port'), key: options.env.LLAMA_API_KEY })
    return child
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith(base)) {
      const req = JSON.parse(options.body)
      const res = mockResponse()
      await pool.chat({}, res, req, opts.commitment ?? req.model, 10)
      opts.edit?.(res)
      return res.read()
    }
    const process = started.findLast(p => p.port === new URL(url).port)
    assert.equal(options.headers.Authorization, 'Bearer ' + process.key)
    if (url.endsWith('/models')) return Response.json({ data: [{ id: opts.alias ?? process.alias }] })
    const body = JSON.parse(options.body)
    generated.push(body)
    if (!body.stream) {
      if (opts.probe) return opts.probe(options.signal)
      return Response.json({ model: body.model, choices: [{ index: 0, finish_reason: 'length',
        message: { role: 'assistant', content: answer } }], usage: { completion_tokens: 8 }, ...opts.patch })
    }
    const sse = (content, finish_reason = null) => 'data: ' + JSON.stringify({
      model: 'PRIVATE', timings: 'PRIVATE', choices: [{ index: 0, delta: { content, reasoning_content: 'PRIVATE' }, logprobs: 'PRIVATE', finish_reason }]
    }) + '\r\n\r\n'
    return new Response(sse(answer) + sse('', 'stop') + (opts.truncated ? '' : 'data: [DONE]\n\n'))
  })
  const ask = (body = question) => chat(base, body, { machine, commitment: opts.commitment ?? body.model })
  return { started, removed, generated, pool, ask }
}

test('stream and header receipts, mint resolution and one-byte edits', async t => {
  const { started, generated } = setup(t, { commitment: a, edit: res => assert.doesNotMatch(res.data, /PRIVATE/) })
  for (const stream of [true, false]) {
    let output = ''
    const body = { ...question, model: machine, stream }
    const { text, receipt } = await chat(base, body, { machine, commitment: a, onDelta: s => { output += s } })
    assert.equal(text, answer)
    assert.equal(output, stream ? answer : '')
    const ctx = { body, text, machine, commitment: a }
    assert.equal(await verifyReceipt(receipt, ctx), true)
    const bytes = Buffer.from(receipt.signature, 'base64')
    bytes[20] ^= 1
    for (const patch of [{ signature: bytes.toString('base64') }, { at: receipt.at + 1 }, { commitment: b }]) {
      await assert.rejects(verifyReceipt({ ...receipt, ...patch }, ctx))
    }
    for (const patch of [{ text: text + '!' }, { body: { ...body, max_tokens: 17 } }, { commitment: b }]) {
      await assert.rejects(verifyReceipt(receipt, { ...ctx, ...patch }))
    }
  }
  assert.equal(started.length, 1)
  assert.match(started[0].key, /^[a-f0-9]{64}$/)
  assert.ok(started[0].options.windowsHide)
  assert.deepEqual(started[0].options.stdio, ['ignore', 'ignore', 'ignore', 'ipc'])
  assert.ok(started[0].args.includes('--no-jinja') && started[0].args.includes('chatml'))
  assert.ok(generated.every(r => r.model === started[0].alias && r.stream))
})

test('reject side channels, oversize inputs and invalid sampling options before loading', async t => {
  const { pool, started } = setup(t)
  const rejected = [
    ...['logprobs', 'top_logprobs', 'embedding', 'n', 'tools', 'grammar', 'cache_prompt', 'return_tokens', 'id_slot',
      'debug', 'logit_bias', 'response_format', 'chat_template', 'stream_options', 'prompt', 'seed', 'n_predict'].map(k => ({ [k]: 1 })),
    { messages: [{ role: 'user', content: '', image_url: 'file:///x' }] }, { messages: [] },
    { messages: [{ role: 'user', content: 'x'.repeat(16384) }] }, { temperature: 4 }, { top_p: 0 }, { stream: 1 },
    { max_tokens: -1 }, { max_tokens: 513 }, { max_tokens: 1.5 }, { max_completion_tokens: 1 }
  ]
  for (const patch of rejected) await assert.rejects(pool.chat({}, mockResponse(), { ...question, ...patch }, a, 10), { status: 400 })
  await assert.rejects(pool.chat({}, mockResponse(), question, a, 2 ** 32), { status: 413 })
  assert.equal(started.length, 0)
})

test('FIFO generation, bounded queue, resident LRU, crash recovery and cleanup', async t => {
  const { pool, removed, started, ask } = setup(t)
  const tasks = Array.from({ length: 16 }, () => ask())
  await assert.rejects(ask(), { status: 429 })
  await Promise.all(tasks)
  for (const model of [b, a, c]) await ask({ ...question, model })
  assert.deepEqual(removed, [b])
  assert.deepEqual(pool.status(), { loaded: [a, c], queued: 0, active: 0, device: 'cpu', vramBudget: 0,
    calls24h: { [a]: 17, [b]: 1, [c]: 1 } })
  started.at(-1).child.emit('exit')
  await ask({ ...question, model: c })
  assert.equal(started.length, 4)
  await pool.close()
  assert.deepEqual(removed, [b, c, a, c])
  await assert.rejects(ask(), { status: 503 })
})

test('CPU fallback only for an empty inventory and explicit CUDA never downgrades', async t => {
  const binary = 'llama-server', none = 'Available devices:\n  (none)\n'
  let output = none
  t.mock.method(cp, 'execFile', (exe, args, opts, cb) => {
    if (exe === 'nvidia-smi') return cb(null,'81000')
    assert.equal(exe, binary)
    assert.deepEqual(args, ['--list-devices'])
    assert.equal(opts.timeout, 15000)
    assert.deepEqual(Object.keys(opts.env).filter(k => k.startsWith('LLAMA_')), [])
    cb(output === null ? Error('PRIVATE') : null, output)
  })
  const cpu = await detectRuntime({ binary })
  assert.equal(cpu.device, 'cpu')
  assert.equal(maxModelBytes(6 * GiB, cpu), 4.375 * GiB)
  await assert.rejects(detectRuntime({ binary, mode: 'cuda' }))
  output = gpuList()
  const runtime = await detectRuntime({ binary, vramGiB: '72' })
  assert.deepEqual(runtime, { device: 'cuda', vramBudget: 72 * GiB })
  assert.equal(maxModelBytes(94 * GiB, runtime), 32 * GiB)
  assert.equal(maxModelBytes(94 * GiB, await detectRuntime({ binary, vramGiB: '8' })), 5 * GiB)
  assert.equal((await detectRuntime({ binary, vramGiB: '88' })).vramBudget, 80000 * 2 ** 20 - 4 * GiB)
  for (output of [null, 'CUDA unavailable', gpuList(1024), gpuList(85000)]) {
    await assert.rejects(detectRuntime({ binary }), e => !e.message.includes('PRIVATE'))
  }
  assert.deepEqual(await detectRuntime({ binary, mode: 'cpu' }), cpu)
  await assert.rejects(detectRuntime({ binary, mode: 'gpu' }))
})

test('CUDA uses VRAM LRU with spare host RAM and rejects missing offload or excessive use', async t => {
  const runtime = { device: 'cuda', vramBudget: 2 * vramCost(10) }
  const devices = [80000, 79000, 79000, 78000, 79000, 78000, 79000, 79000, 79000, 76000].map(gpuList)
  const { ask, started, removed, pool } = setup(t, { budget: 94 * GiB, runtime, devices })
  for (const model of [a, b, a, c]) await ask({ ...question, model })
  assert.deepEqual(removed, [b])
  assert.deepEqual(pool.status().loaded, [a, c])
  assert.equal(started.length, 3)
  assert.match(started[0].args.join(' '), /--device CUDA0 -ngl all --split-mode none --fit off/)
  await assert.rejects(ask({ ...question, model: b }), { status: 503 })
  await assert.rejects(ask({ ...question, model: b }), { status: 503 })
  assert.equal(devices.length, 0)
  assert.deepEqual(pool.status().loaded, [c])
  assert.deepEqual(pool.status().calls24h, { [a]: 2, [b]: 1, [c]: 1 })
})

test('trial uses an isolated process, bounded fixed prompt and no receipt or call', async t => {
  const { pool, started, generated } = setup(t, { sign: () => assert.fail('unexpected signature') })
  let cleaned = 0
  const prepare = async signal => {
    signal.throwIfAborted()
    return { path: '/staged', cleanup: async () => { cleaned++ } }
  }
  for (let n = 1; n <= 2; n++) {
    await pool.trial(10, prepare)
    assert.equal(cleaned, n)
    assert.equal(started.length, n)
    assert.equal(started.at(-1).options.env.SELORA_MEMORY_LIMIT, String(cost(10)))
    assert.deepEqual(generated.at(-1), { model: started.at(-1).alias, temperature: 0, max_tokens: 8, stream: false,
      messages: [{ role: 'user', content: 'Count from one to five.' }] })
  }
  assert.deepEqual(pool.status().loaded, [])
  assert.deepEqual(pool.status().calls24h, {})
})

test('trial rejects malformed completions, resource limits and timeouts without leaking diagnostics', async t => {
  const opts = {}, { pool, started } = setup(t, opts)
  const check = err => err.status === 422 && err.code === 'model_load_failed' && !err.message.includes('PRIVATE')
  let cleaned = 0
  const prepare = async () => ({ path: '/staged', cleanup: async () => { cleaned++ } })
  await assert.rejects(pool.trial(32 * GiB, prepare), check)
  await assert.rejects(pool.trial(10, () => { throw Error('PRIVATE') }), check)
  assert.equal(started.length, 0)
  for (opts.patch of [
    { model: 'PRIVATE' }, { choices: [] }, { error: 'PRIVATE' }, { usage: { completion_tokens: 0 } },
    { usage: { completion_tokens: 9 } }, { usage: null },
    { choices: [{ index: 0, message: { content: '  ', role: 'assistant' }, finish_reason: 'stop' }] },
    { choices: [{ index: 0, message: { content: 'text', role: 'assistant' }, finish_reason: null }] }
  ]) await assert.rejects(pool.trial(10, prepare), check)
  for (const bad of [new Response('PRIVATE', { status: 500 }), new Response('x'.repeat(65537)), new Response('bad json')]) {
    opts.probe = () => bad
    await assert.rejects(pool.trial(10, prepare), check)
  }
  const deadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', ms => ms === 180000 ? deadline.signal : new AbortController().signal)
  opts.probe = signal => { deadline.abort(); signal.throwIfAborted() }
  await assert.rejects(pool.trial(10, prepare), e => check(e) && /timed out/.test(e.message))
  assert.equal(cleaned, 12)
  assert.equal(cleaned, started.length)
  assert.deepEqual(pool.status().calls24h, {})
})

test('rolling calls use commitment and completion time, excluding incomplete generations', async t => {
  const opts = { commitment: a }, { pool, ask } = setup(t, opts)
  let time = 1700000000000
  t.mock.method(Date, 'now', () => time)
  const counts = () => pool.status([a, b]).calls24h
  await ask({ ...question, model: machine })
  time += 700
  await ask({ ...question, stream: false })
  opts.truncated = true
  await assert.rejects(ask())
  assert.deepEqual(counts(), { [a]: 2, [b]: 0 })
  time += 86400000 - 700
  assert.deepEqual(counts(), { [a]: 1, [b]: 0 })
  time += 700
  assert.deepEqual(counts(), { [a]: 0, [b]: 0 })
})

test('cancel removes a queued trial before decryption and waits for active trial cleanup', async t => {
  const ready = Promise.withResolvers(), cleanup = Promise.withResolvers()
  const { pool, started } = setup(t, { probe: signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    ready.resolve()
  }) })
  const active = new AbortController(), waiting = new AbortController()
  const fault = { code: 'model_load_failed' }
  let cleaned = false
  const trial = pool.trial(10, async () => ({ path: '/staged', cleanup: async () => {
    await cleanup.promise
    cleaned = true
  } }), active.signal)
  await ready.promise
  const queued = pool.trial(10, () => assert.fail('unexpected decryption'), waiting.signal)
  waiting.abort()
  await assert.rejects(queued, fault)
  assert.equal(pool.status().queued, 0)
  active.abort()
  cleanup.resolve()
  await assert.rejects(trial, fault)
  assert.equal(cleaned, true)
  await pool.close()
  assert.equal(started.length, 1)
  assert.deepEqual(pool.status().loaded, [])
})

test('a mismatched process alias cannot receive the prompt', async t => {
  const { generated, ask, removed } = setup(t, { alias: 'another-process' })
  await assert.rejects(ask(), { status: 503 })
  assert.deepEqual(generated, [])
  assert.deepEqual(removed, [a])
})

test('incomplete upstream and downstream streams, edited text and missing header fail closed', async t => {
  const opts = { truncated: true }
  const { ask } = setup(t, opts)
  await assert.rejects(ask())
  await assert.rejects(ask({ ...question, stream: false }))
  opts.truncated = false
  opts.edit = res => { res.data = res.data.replace('[DONE]', '') }
  await assert.rejects(ask())
  opts.edit = res => { res.data = res.data.replace('你好', '您好') }
  await assert.rejects(ask())
  opts.edit = res => res.headers.delete('X-Selora-Receipt')
  await assert.rejects(ask({ ...question, stream: false }))
})

test('SSE accepts UTF-8 split across reads', async () => {
  const bytes = Buffer.from('data: ' + JSON.stringify(answer) + '\r\n\r\ndata: [DONE]\n\n')
  const split = Array.from(bytes, n => Uint8Array.of(n))
  assert.deepEqual(await Array.fromAsync(events(split)), [answer])
})

const cudaSmoke = process.env.SELORA_CUDA_SMOKE === '1'
if (process.env.SELORA_CPU_SMOKE === '1' || cudaSmoke) test('local trial and inference with the selected binary', async t => {
  const path = resolve(cudaSmoke ? '../../models/SeloraX1.0/weights/selorax-1.0.gguf' : '.cache/smol.gguf')
  const size = (await stat(path)).size
  if (cudaSmoke) process.env.LD_LIBRARY_PATH = resolve('.cache/cuda')
  const binary = resolve(cudaSmoke ? '.cache/cuda/llama-server' :
    process.platform === 'win32' ? '.cache/llama/llama-server.exe' : '.cache/linux/llama-server')
  const runtime = await detectRuntime({binary,mode:cudaSmoke ? 'cuda' : 'cpu'})
  if (cudaSmoke) {
    const fork = cp.fork, exec = cp.execFile
    t.mock.method(cp,'execFile',(bin,args,opt,cb)=>exec(bin,args,opt,(err,out)=>{
      t.diagnostic(bin==='nvidia-smi' ? 'SMI free MiB '+out.trim() : out.match(/\d+ MiB free/)?.[0] ?? 'probe failed')
      cb(err,out)
    }))
    t.mock.method(cp,'fork',(file,args,opt)=>{
      const child = fork(file,args,opt)
      let peak=0
      const timer=setInterval(async()=>{
        const ids=await readFile('/proc/'+child.pid+'/task/'+child.pid+'/children','utf8').catch(()=>'')
        if (!/^\d+$/.test(ids.trim())) return
        const line=await readFile('/proc/'+ids.trim()+'/status','utf8').catch(()=>'')
        peak=Math.max(peak,Number(line.match(/VmHWM:\s+(\d+)/)?.[1] || 0))
      },100)
      child.once('exit',()=>{
        clearInterval(timer)
        t.diagnostic('worker peak/limit MiB '+[peak/1024,opt.env.SELORA_MEMORY_LIMIT/2**20].join('/'))
      })
      return child
    })
  }
  const materialize = async () => ({path,cleanup:async()=>{}})
  const pool = createPool({budget:cost(size),binary,runtime,materialize,sign:signer,machine})
  t.after(() => pool.close())
  await pool.trial(size,materialize)
  assert.deepEqual(pool.status().calls24h,{})
  t.diagnostic(JSON.stringify(runtime))
  const native = fetch
  let firstWrite
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!url.startsWith(base)) return native(url, options)
    const res = mockResponse()
    const write = res.write.bind(res)
    res.write = data => { firstWrite ??= performance.now(); return write(data) }
    await pool.chat({}, res, JSON.parse(options.body), a, size)
    return res.read()
  })
  for (const stream of [true, false]) {
    firstWrite = null
    const start = performance.now()
    const { text } = await chat(base, { ...question, stream }, { machine, commitment: a })
    assert.ok(text.length > 0)
    t.diagnostic(JSON.stringify({ stream, chars: Array.from(text).length, firstWriteMs: Math.round(firstWrite - start), ms: Math.round(performance.now() - start) }))
  }
  const denied = await native('http://127.0.0.1:41241/v1/chat/completions', { method: 'POST', body: '{}' })
  assert.deepEqual(pool.status().calls24h,{[a]:2})
  assert.equal(denied.status, 401)
  await denied.body.cancel()
})
