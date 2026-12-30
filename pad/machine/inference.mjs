import cp from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { release } from 'node:os'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { receiptPayload } from './client/receipt.js'
import { events } from './client/chat.js'

const MiB = 1024 ** 2, GiB = 1024 * MiB, reserve = 4 * GiB
const ports = Array.from({ length: 8 }, (_, i) => 41241 + i)
const cpu = { device: 'cpu', vramBudget: 0 }
export const cost = size => Math.ceil(size * 1.2) + 768 * MiB
export const vramCost = size => Math.ceil(size * 1.2) + 2 * GiB
export function maxModelBytes(budget, runtime = cpu) {
  const limit = runtime.device === 'cuda' ? runtime.vramBudget - vramCost(0) : Infinity
  return Math.max(0, Math.min(32 * GiB, Math.floor(Math.min(limit, budget - cost(0)) / 1.2)))
}

function environment(threads = '2') {
  const env = { OMP_NUM_THREADS: threads, OPENBLAS_NUM_THREADS: threads, MALLOC_ARENA_MAX: '2' }
  for (const k of ['SystemRoot', 'PATH', 'LD_LIBRARY_PATH', 'CUDA_VISIBLE_DEVICES', 'CUDA_DEVICE_ORDER']) {
    if (process.env[k] !== undefined) env[k] = process.env[k]
  }
  return env
}

// 由加载模型的同一套后端读显存，避免只凭宿主驱动判断 CUDA 可用。
async function available(binary, signal) {
  const options = { env: environment(), windowsHide: true, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 65536, signal }
  const list = await new Promise((resolve, reject) => {
    cp.execFile(binary, ['--list-devices'], options, (err, stdout) => {
      if (err) reject(Error('The inference device probe failed.'))
      else resolve(stdout)
    })
  })
  if (/^Available devices:\s+\(none\)\s*$/m.test(list)) return 0
  const row = list.match(/^\s*CUDA0: [^\r\n]+ \((\d+) MiB, (\d+) MiB free\)\s*$/m)
  if (!row || !Number.isSafeInteger(+row[1] * MiB) || +row[2] > +row[1] || !+row[2]) {
    throw Error('The CUDA device memory report is unavailable.')
  }
  let free = +row[2]
  // WDDM 下另一个进程的 CUDA 清单可能仍报相同的进程可用量。单卡 WSL 再取整卡读数的较小值。
  if (/microsoft/i.test(release())) {
    const measured = await new Promise((resolve,reject)=>{
      cp.execFile('nvidia-smi',['--query-gpu=memory.free','--format=csv,noheader,nounits'],options,(err,out)=>{
        if (err || !/^\d+$/.test(out.trim())) reject(Error('Single-GPU memory measurement failed.'))
        else resolve(Number(out))
      })
    })
    free = Math.min(free,measured)
  }
  return free * MiB
}

export async function detectRuntime({ binary, mode = 'auto', vramGiB }) {
  if (!['auto', 'cpu', 'cuda'].includes(mode)) throw Error('Invalid inference device.')
  if (mode === 'cpu') return cpu
  const free = await available(binary)
  if (!free && mode === 'auto') return cpu
  const vramBudget = Math.min(free - reserve, vramGiB === undefined ? Infinity : Number(vramGiB) * GiB)
  if (!Number.isSafeInteger(vramBudget) || vramBudget <= vramCost(0)) throw Error('Insufficient CUDA device memory.')
  return { device: 'cuda', vramBudget }
}

// 宿主被强制终止也会断开 IPC，独立监护进程据此回收自己启动的 llama-server。
if (import.meta.main && process.send) {
  const [binary, ...args] = process.argv.slice(2)
  const limit = Number(process.env.SELORA_MEMORY_LIMIT)
  const cuda = args[args.indexOf('--device') + 1] === 'CUDA0'
  const command = process.platform === 'linux' && !cuda ? ['/usr/bin/prlimit', '--as=' + limit, '--', binary] : [binary]
  const child = cp.spawn(command[0], [...command.slice(1), ...args], { windowsHide: true, stdio: 'ignore' })
  const terminate = () => child.kill('SIGKILL')
  process.once('disconnect', terminate)
  process.once('SIGTERM', terminate)
  process.once('SIGINT', terminate)
  child.on('error', () => { process.exitCode = 1 })
  child.once('close', () => { if (process.connected) process.disconnect() })
  // CUDA 保留大块虚拟地址，不能用 RLIMIT_AS 代替容器的物理内存硬限制。
  if (process.platform === 'linux' && cuda && child.pid) {
    const monitor = async () => {
      const status = await readFile('/proc/' + child.pid + '/status', 'utf8').catch(() => '')
      const rss = status.match(/^VmRSS:\s+(\d+) kB/m)
      if (!rss || Number(rss[1]) * 1024 > limit) return terminate()
      setTimeout(monitor, 200).unref()
    }
    monitor()
  }
  if (!process.connected) terminate()
}

class Fault extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}
const unavailable = () => new Fault(503, 'inference_unavailable', 'The model is unavailable for inference.')
const only = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k))
function validate(body) {
  if (!only(body, ['model', 'messages', 'stream', 'temperature', 'top_p', 'max_tokens', 'max_completion_tokens']) ||
      typeof body.model !== 'string' || !/^(?:[0-9a-f]{64}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(body.model) ||
      'stream' in body && typeof body.stream !== 'boolean' ||
      'temperature' in body && !(Number.isFinite(body.temperature) && body.temperature >= 0 && body.temperature <= 2) ||
      'top_p' in body && !(Number.isFinite(body.top_p) && body.top_p > 0 && body.top_p <= 1)) {
    throw new Fault(400, 'invalid_request', 'The request contains an unsupported field or value.')
  }
  const { messages, temperature, top_p, max_tokens = body.max_completion_tokens ?? 256 } = body
  if (!Array.isArray(messages) || !messages.length || messages.length > 32 || messages.some(m =>
    !only(m, ['role', 'content']) || !['user', 'assistant', 'system'].includes(m.role) ||
    typeof m.content !== 'string' || !m.content.isWellFormed()) || Buffer.byteLength(JSON.stringify(messages)) > 16384) {
    throw new Fault(400, 'invalid_messages', 'The request must contain 1 to 32 text messages within 16 KiB.')
  }
  if ('max_tokens' in body && 'max_completion_tokens' in body || body.max_completion_tokens === null ||
      !Number.isInteger(max_tokens) || max_tokens < 1 || max_tokens > 512) {
    throw new Fault(400, 'invalid_limit', 'Specify a single output limit between 1 and 512 tokens.')
  }
  return { messages, temperature, top_p, max_tokens, stream: true }
}

async function workerJSON(response) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    if ((size += chunk.byteLength) > 65536) throw unavailable()
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
}

async function start(slot, binary, path, signal) {
  const key = randomBytes(32).toString('hex')
  slot.alias = randomUUID()
  slot.url = 'http://127.0.0.1:' + slot.port + '/v1/'
  slot.options = { headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, redirect: 'error' }
  const threads = slot.vram ? '2' : process.env.LLAMA_THREADS ?? '2'
  if (!/^[1-8]$/.test(threads)) throw Error('Invalid CPU thread count.')
  const env = { ...environment(threads), LLAMA_API_KEY: key, SELORA_MEMORY_LIMIT: String(slot.memory) }
  const device = slot.vram ? ['--device', 'CUDA0', '-ngl', 'all', '--split-mode', 'none', '--fit', 'off'] : ['--device', 'none', '-ngl', '0']
  const child = slot.child = cp.fork(import.meta.filename, [binary,
    '--host', '127.0.0.1', '--port', String(slot.port), '--model', path, '--alias', slot.alias,
    ...device, '--threads', threads, '--threads-batch', threads, '--threads-http', '2',
    '--parallel', '1', '--ctx-size', '2048', '-b', '128', '-ub', '128', '--cache-ram', '0',
    '--no-cache-prompt', '--no-slots', '--no-webui', '--no-agent', '--no-jinja', '--chat-template', 'chatml'
  ], { env, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  // Windows 下主动断开 IPC 后可能只收到 exit，启动失败则没有 PID 和 exit。
  slot.exited = new Promise(resolve => {
    const done = () => { slot.dead = true; resolve() }
    child.once('exit', done)
    child.on('error', () => { slot.failed = true; if (!child.pid) done() })
  })
  const startup = AbortSignal.any([signal, AbortSignal.timeout(90000)])
  while (!slot.dead && !slot.failed && !startup.aborted) {
    // 随机别名确认响应来自本次启动的模型，避免把问题交给占用端口的其他服务。
    const response = await fetch(slot.url + 'models', { ...slot.options, signal: startup }).catch(() => null)
    if (response?.ok) {
      if ((await workerJSON(response)).data?.[0]?.id !== slot.alias) throw unavailable()
      return
    }
    await response?.body?.cancel()
    await delay(100, undefined, { signal: startup })
  }
  throw unavailable()
}

async function stop(slot) {
  if (slot.child && !slot.dead) {
    if (slot.child.connected) slot.child.disconnect()
    await slot.exited
  }
  await slot.file?.cleanup()
}

async function complete(slot, res, body, input, commitment, sign, signal) {
  const upstream = await fetch(slot.url + 'chat/completions', {
    ...slot.options, method: 'POST', body: JSON.stringify({ ...input, model: slot.alias }), signal
  })
  if (!upstream.ok) {
    await upstream.body?.cancel()
    if ([400, 413].includes(upstream.status)) throw new Fault(400, 'invalid_prompt', 'The model cannot process this prompt within its context window.')
    throw unavailable()
  }
  const common = { id: 'chatcmpl-' + randomUUID(), created: Math.floor(Date.now() / 1000), model: body.model }
  const chunk = (delta, finish_reason = null, receipt) => 'data: ' + JSON.stringify({
    ...common, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }], receipt
  }) + '\n\n'
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', body.stream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8')
  let text = '', finish = null, bytes = 0
  for await (const event of events(upstream.body)) {
    // 只在本机模拟验收时记录解码计数，不记录请求、文本或内部凭据。
    if (process.env.NODE_ENV === 'test' && process.env.SELORA_SIM_SOCKET && event.timings) {
      const {predicted_n, predicted_ms, prompt_ms} = event.timings
      if ([predicted_n, predicted_ms, prompt_ms].every(Number.isFinite))
        console.info(JSON.stringify({predicted_n, predicted_ms, prompt_ms}))
    }
    const next = event.choices?.[0]
    if (event.error || finish || !next?.delta || next.index !== 0) throw unavailable()
    if (next.finish_reason != null) {
      if (!['length', 'stop'].includes(next.finish_reason)) throw unavailable()
      finish = next.finish_reason
    }
    const content = next.delta.content ?? ''
    if (typeof content !== 'string' || !content.isWellFormed() || (bytes += Buffer.byteLength(content)) > 65536) throw unavailable()
    if (!content) continue
    if (body.stream) {
      const delta = text ? { content } : { role: 'assistant', content }
      if (!res.write(chunk(delta))) await once(res, 'drain', { signal })
    }
    text += content
  }
  if (!finish) throw unavailable()
  const payload = await receiptPayload(commitment, body, text, Math.floor(Date.now() / 1000))
  const receipt = { ...payload, signature: await sign(Buffer.from(JSON.stringify(payload))) }
  signal.throwIfAborted()
  if (body.stream) return res.end(chunk(text ? {} : { role: 'assistant' }, finish, receipt) + 'data: [DONE]\n\n')
  res.setHeader('X-Selora-Receipt', Buffer.from(JSON.stringify(receipt)).toString('base64'))
  res.end(JSON.stringify({ ...common, object: 'chat.completion', choices: [
    { index: 0, message: { role: 'assistant', content: text }, finish_reason: finish }
  ] }))
}

const loadFailed = message => new Fault(422, 'model_load_failed', message)
async function probeGeneration(slot, signal) {
  const response = await fetch(slot.url + 'chat/completions', {
    ...slot.options, method: 'POST', signal,
    body: JSON.stringify({ model: slot.alias, temperature: 0, max_tokens: 8, stream: false,
      messages: [{ role: 'user', content: 'Count from one to five.' }] })
  })
  if (!response.ok) { await response.body?.cancel(); throw unavailable() }
  const out = await workerJSON(response)
  const choice = out.choices?.[0], count = out.usage?.completion_tokens
  if (out.error || out.model !== slot.alias || out.choices?.length !== 1 || choice.index !== 0 ||
      !['stop', 'length'].includes(choice.finish_reason) || choice.message?.role !== 'assistant' ||
      !Number.isInteger(count) || count < 1 || count > 8 || typeof choice.message.content !== 'string' ||
      !choice.message.content.isWellFormed() || !choice.message.content.trim()) throw unavailable()
}

export function createPool({ budget, binary, materialize, sign, runtime = cpu }) {
  const { device, vramBudget } = runtime
  if (!Number.isSafeInteger(budget) || budget <= 0 || !['cpu', 'cuda'].includes(device) ||
      device === 'cuda' && (!Number.isSafeInteger(vramBudget) || vramBudget <= vramCost(0))) {
    throw new RangeError('Invalid inference budget or device.')
  }
  const cache = new Map(), calls = new Map(), queue = new Set(), shutdown = new AbortController()
  let tail = Promise.resolve(), active = 0
  const fits = size => Number.isSafeInteger(size) && size > 0 && size <= maxModelBytes(budget, runtime)
  async function evict(key) {
    await stop(cache.get(key))
    cache.delete(key)
  }
  async function launch(size, signal, prepare) {
    for (const [k, slot] of cache) if (slot.dead || slot.failed) await evict(k)
    const memory = cost(size), vram = device === 'cuda' ? vramCost(size) : 0
    let free, used
    while (true) {
      signal.throwIfAborted()
      used = [...cache.values()].reduce((n, slot) => n + slot.vram, 0)
      const ram = [...cache.values()].reduce((n, slot) => n + slot.memory, 0)
      if (cache.size < ports.length && ram + memory <= budget && used + vram <= vramBudget) {
        if (!vram) break
        free = await available(binary, signal)
        if (free >= vram + reserve) break
      }
      if (!cache.size) throw unavailable()
      await evict(cache.keys().next().value)
    }
    signal.throwIfAborted()
    const slot = { memory, vram, port: ports.find(p => ![...cache.values()].some(item => item.port === p)) }
    slot.file = await prepare(signal)
    try {
      signal.throwIfAborted()
      await start(slot, binary, slot.file.path, signal)
      if (vram) {
        const left = await available(binary, signal)
        slot.vram = Math.max(vram, free - left)
        if (left < reserve || left >= free || used + slot.vram > vramBudget) throw unavailable()
      }
      return slot
    } catch (err) { await stop(slot); throw err }
  }
  // 试载与聊天共用 FIFO，排队超时立即返回，已启动的进程须清理后才能释放槽位。
  function schedule(signal, task) {
    signal.throwIfAborted()
    if (queue.size >= 16) throw new Fault(429, 'queue_full', 'The inference queue is full.')
    return new Promise((resolve, reject) => {
      const abort = () => { queue.delete(run); reject(signal.reason) }
      const run = async () => {
        queue.delete(run)
        signal.removeEventListener('abort', abort)
        active++
        try { resolve(await task()) } catch (e) { reject(e) } finally { active-- }
      }
      signal.addEventListener('abort', abort, { once: true })
      queue.add(run)
      if (!active && queue.size === 1) tail = tail.then(async () => {
        for (const execute of queue) await execute()
      })
    })
  }
  async function trial(size, prepare, cancelSignal) {
    if (!fits(size)) throw loadFailed('The model exceeds the inference memory budget.')
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(180000), ...(cancelSignal ? [cancelSignal] : [])])
    let reason = 'The inference queue is unavailable.'
    try {
      await schedule(signal, async () => {
        reason = 'The model could not be loaded within the available resources.'
        const slot = await launch(size, signal, prepare)
        try {
          reason = 'The model did not produce a valid text completion.'
          await probeGeneration(slot, signal)
          if (slot.dead || slot.failed) throw unavailable()
        } finally { await stop(slot) }
        signal.throwIfAborted()
      })
    } catch {
      throw loadFailed(signal.aborted ? 'The model loading check timed out or was canceled.' : reason)
    }
  }

  function recent(key, now) {
    const times = calls.get(key) ?? []
    let expired = 0
    while (times[expired] <= now - 86400000) expired++
    if (expired) times.splice(0, expired)
    if (!times.length) calls.delete(key)
    return times
  }
  async function chat(req, res, body, commitment, size) {
    const input = validate(body)
    if (!fits(size)) throw new Fault(413, 'model_too_large', 'The model exceeds the inference memory budget.')
    if (shutdown.signal.aborted) throw unavailable()
    const disconnected = new AbortController()
    const abort = () => disconnected.abort()
    res.once('close', abort)
    if (res.destroyed || req.aborted) abort()
    const signal = AbortSignal.any([disconnected.signal, shutdown.signal, AbortSignal.timeout(180000)])
    try {
      await schedule(signal, async () => {
        try {
          let slot = cache.get(commitment)
          if (!slot || slot.dead || slot.failed) slot = await launch(size, signal, s => materialize(commitment, s))
          cache.delete(commitment)
          cache.set(commitment, slot)
          await complete(slot, res, body, input, commitment, sign, signal)
          const now = Date.now(), times = recent(commitment, now)
          times.push(now)
          calls.set(commitment, times)
        } catch (err) {
          if (!(err instanceof Fault && err.status === 400) && cache.has(commitment) && !signal.aborted) await evict(commitment)
          if (res.headersSent) { res.destroy(); return }
          throw err
        }
      })
    } catch (err) { throw err instanceof Fault ? err : unavailable() }
    finally { res.off('close', abort) }
  }
  function status(commitments = calls.keys()) {
    const now = Date.now(), calls24h = {}
    for (const key of commitments) calls24h[key] = recent(key, now).length
    const loaded = [...cache].filter(([, v]) => !v.dead && !v.failed).map(([k]) => k)
    return { loaded, queued: queue.size, active, device, vramBudget, calls24h }
  }
  async function close() {
    shutdown.abort()
    await tail
    for (const k of cache.keys()) await evict(k)
  }
  return { trial, chat, status, close }
}
