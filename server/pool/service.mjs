import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createIndex } from './index.mjs'
import { relay } from './relay.mjs'
import { signer, jsonRpc } from './sender.mjs'
import { check, fault, publicError } from './protocol.mjs'
import { isMint } from '../common.mjs'
import { solana } from './chain.mjs'

const stringify = x => JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v)
function send(res, value, status = 200) {
  const body = stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
  res.end(body)
}
async function read(req, limit) {
  const h = req.headers
  check(/^application\/json(?:\s*;|$)/i.test(h['content-type'] ?? ''), 'INVALID_INPUT', 415)
  check(!h['content-length'] || Number(h['content-length']) <= limit, 'BODY_LIMIT', 413)
  const chunks = []
  let size = 0
  for await (const part of req.iterator?.({ destroyOnReturn: false }) ?? req) {
    const b = Buffer.from(part)
    size += b.length
    if (size > limit) { req.resume?.(); throw fault('BODY_LIMIT', 413) }
    chunks.push(b)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()) }
  catch { throw fault('INVALID_INPUT', 400) }
}

async function start(env, deps, db) {
  if (!deps.chain || (!deps.wallet && !env.RELAY_KEY_FILE)) return
  const client = deps.client ?? await import('../../app/pool/client/index.mjs')
  check(typeof client.verify === 'function' && typeof client.split === 'function', 'RELAY_OFF', 503)
  let wallet = deps.wallet, key = deps.key
  try {
    if (!wallet) {
      const bytes = JSON.parse(readFileSync(env.RELAY_KEY_FILE, 'utf8'))
      check(Array.isArray(bytes) && bytes.length === 64 && bytes.every(b => Number.isInteger(b) && b >= 0 && b < 256), 'RELAY_OFF')
      const seed = Buffer.from(bytes)
      bytes.fill(0)
      try { wallet = signer(seed) } finally { seed.fill(0) }
    }
    if (!key) {
      const file = env.RELAY_BOX_FILE || (env.RELAY_KEY_FILE && env.RELAY_KEY_FILE + '.aes')
      check(file, 'RELAY_OFF')
      key = readFileSync(file)
    }
    const opts = { cap: env.POOL_PRIORITY_CAP, low: env.RELAY_LOW, batch: Number(env.POOL_BATCH ?? 8), heapSize: 262144, ...deps.opts }
    return relay({ ...deps, db, wallet, key, client, opts })
  } finally { if (!deps.key) key?.fill(0) }
}

export function pool(env = {}, deps = {}) {
  const { pageSize, manual } = deps
  const programId = env.PROGRAM ?? deps.chain?.programId
  const endpoint = env.SOLANA_RPC || env.RPC_URL
  const rpc = deps.rpc ?? deps.chain?.rpc ?? (endpoint && jsonRpc(endpoint))
  if (!programId || !rpc) return { route: async () => false, stop: async () => {}, tick: async () => {}, info: async () => null }
  const chain = deps.chain === null ? null : deps.chain ?? solana({ ...deps, programId, rpc })
  check(isMint(programId) && (!chain || chain.programId === programId))
  const startSlot = Number(env.PROGRAM_SLOT ?? env.START_SLOT ?? chain?.startSlot ?? 0)
  check(Number.isSafeInteger(startSlot) && startSlot >= 0)
  const dir = env.DATA_DIR || './data'
  if (!deps.db) mkdirSync(dir, { recursive: true })
  const db = deps.db ?? new DatabaseSync(join(dir, 'pool-' + programId + '.sqlite'))
  let idx
  try { idx = createIndex({ db, programId, startSlot, rpc, pageSize }) }
  catch (e) { if (!deps.db) db.close(); throw e }
  const report = e => {
    const [{ error }, status] = publicError(e)
    deps.onError?.(fault(error.code, status))
  }
  const ready = start(env, { ...deps, chain }, db).catch(() => { report(fault('RELAY_OFF', 503)) })
  let busy, timer, indexing, sending, closing, closed = false
  const requests = new Set()

  async function poll() {
    const worker = await ready
    try { await worker?.tick() } finally { await idx.sync() }
  }
  function tick() {
    if (closed) return Promise.resolve()
    return busy ??= poll().finally(() => { busy = null })
  }
  if (!manual) {
    const run = () => {
      // 部署后的第一轮历史扫描可能很长，不能让它阻塞分片补发。
      sending ??= ready.then(worker => worker?.tick()).catch(report).finally(() => { sending = null })
      indexing ??= idx.sync().catch(report).finally(() => { indexing = null })
    }
    timer = setInterval(run, 400)
    timer.unref()
    run()
  }
  async function info() {
    const worker = await ready
    const snapshot = await chain?.snapshot() ?? {}
    const q = await worker?.quote().catch(report)
    const relay = { ready: q?.ready ?? false, low: q?.low ?? false, address: q?.address ?? null }
    if (q?.ready && chain.exitFee) {
      await Promise.all((snapshot.assets ?? []).filter(a => a.id > 1 && a.pool && a.venue).map(async a => {
        a.exitFee = await chain.exitFee(a.id, BigInt(q.fees.exit), q.address).catch(() => null)
      }))
    }
    return JSON.parse(stringify({ ...snapshot, programId, status: 'confirmed', relay, relayFee: q?.fees.trade ?? null,
      relayFees: q?.fees ?? null, transactions: q?.count ?? 0, priority: q?.priority ?? null, sessionRent: q?.sessionRent ?? null }))
  }
  async function handle(req, res, { pathname: path, searchParams: params }) {
    const poolPath = /^\/api\/pool\/(events|info)$/.exec(path)
    const submit = /^\/api\/relay\/(trade|exit|meter)$/.exec(path)
    const order = /^\/api\/relay\/([0-9a-f]{64})(\/cancel)?$/.exec(path)
    if (!poolPath && !submit && !order) return false
    try {
      check(req.method === (submit || order?.[2] ? 'POST' : 'GET'), 'METHOD', 405)
      if (poolPath?.[1] === 'events') idx.serve(req, res, params)
      else {
        check(!params.size, 'INVALID_INPUT', 400)
        if (poolPath) send(res, await info())
        else {
          const worker = await ready
          check(worker, 'RELAY_OFF', 503)
          if (submit) send(res, await worker.accept(submit[1], await read(req, 400000), req.headers['x-selora-cancel']))
          else if (order[2]) {
            const body = await read(req, 512)
            check(body && Object.keys(body).length === 1 && typeof body.cancelKey === 'string', 'INVALID_INPUT', 400)
            send(res, await worker.cancel(order[1], body.cancelKey))
          } else send(res, worker.status(order[1]))
        }
      }
    } catch (e) { send(res, ...publicError(e)) }
    return true
  }
  async function route(req, res, url = new URL(req.url, 'http://x')) {
    if (closed) return false
    const task = handle(req, res, url)
    requests.add(task)
    try { return await task } finally { requests.delete(task) }
  }
  function stop() {
    closed = true
    clearInterval(timer)
    return closing ??= (async () => {
      await Promise.allSettled([...requests, busy, sending, indexing])
      try { await (await ready)?.stop() } finally { if (!deps.db) db.close() }
    })()
  }
  return { route, stop, tick, info }
}

