import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { fake } from './chain.mjs'
import { pool } from '../index.mjs'
import { signer } from '../sender.mjs'
import { decodeTransaction, unbase58 } from '../../../app/pool/wire.mjs'

const stringify = x => JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v)
const files = new Set(['server/pool/local/journey.mjs', 'server/pool/local/instructions.mjs',
  'app/js/pool-account.js', 'sol/client/codec.mjs', ...['wire', 'program', 'pda', 'transport', 'account-worker', 'account-state', 'vault'].map(n => 'app/pool/' + n + '.mjs'),
  ...['index.mjs', 'hash.mjs', 'memo.mjs', 'codec.mjs', 'order.mjs', 'split.mjs', 'worker.mjs', 'wasm.mjs',
    'prover.wasm', 'english.mjs', 'noble/sha3.js', 'noble/utils.js'].map(n => 'app/pool/client/' + n)])
export async function serve(port) {
  const chain = fake(), wallet = signer(randomBytes(32)), db = new DatabaseSync(':memory:')
  chain.real = await import('../../../app/pool/client/index.mjs')
  chain.credit(wallet.address, 10000000000n)
  const stats = { requests: 0, rpc: 0, decoded: 0, leaks: 0, proofs: 0, verified: 0, sizes: [] }
  let user, key, tamper = false
  // 只留计数。对所有 HTTP 请求检查 URL、头和正文，对代发和客户端的 RPC 另拆交易。
  function inspect(raw, tx) {
    if (!user) return
    const binary = tx ? Buffer.from(tx, 'base64') : null
    const linked = raw.includes(user) || raw.includes(key.toString('hex')) || raw.includes(key.toString('base64')) || binary?.includes(key)
    let privateData = /\/api\/relay\/|"(?:proof|publicInputs|nf\d?|nfs|order)"/.test(raw)
    if (binary) {
      const msg = decodeTransaction(binary)
      stats.decoded++
      privateData ||= msg.instructions.some(x => x.programId === chain.programId && [3,4,5,6,7,11,12,14].includes(x.data[0]))
    }
    if (linked && privateData) stats.leaks++
  }
  const rpc = chain.rpc
  chain.rpc = async (method, params = []) => {
    stats.rpc++
    inspect(stringify([method, params]), ['sendTransaction','simulateTransaction'].includes(method) && params[0])
    return rpc(method, params)
  }
  const client = { ...chain.real, async verify(...args) {
    const ok = await chain.real.verify(...args)
    if (ok) stats.verified++
    return ok
  } }
  const service = pool({}, { chain, db, wallet, client, key: randomBytes(32), pageSize: 12 })
  const host = '127.0.0.1:' + port, origin = 'http://' + host
  async function fixture(name, args) {
    switch (name) {
      case 'fund':
        if (user) throw Error()
        user = args[0]
        key = Buffer.from(unbase58(user))
        chain.credit(user, 10000000000n)
        return chain.programId
      case 'rpc': return chain.rpc(...args)
      case 'trees': return chain.trees().map(x => tamper ? { ...x, root: '00'.repeat(32) } : x)
      case 'tamper': tamper = args[0]; return true
      case 'status': return chain.session({ id: args[0] }, args[1]) ?? { begin: [], queries: [] }
      case 'spot': chain.spot = BigInt(args[0]); return true
      case 'close': return chain.meterClose(...args)
      case 'paid': return chain.state.paid.get(args[0]) ?? 0n
      case 'off': chain.credit(wallet.address, -chain.balance(wallet.address)); return true
      default: throw Error()
    }
  }
  async function handle(req, res) {
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) throw Error()
    stats.requests++
    const chunks = []
    if (req.method === 'POST') req.pause()
    req.on('data', buf => chunks.push(buf))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString()
      inspect(req.url + stringify(req.headers) + body)
      if (/^\/api\/relay\/(trade|exit|meter)$/.test(req.url)) {
        stats.proofs++
        stats.sizes.push(JSON.parse(body).proof.length / 2)
      }
    })
    if (req.url.startsWith('/test/')) {
      if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') throw Error()
      for await (const _ of req) {}
      const response = await fixture(req.url.slice(6), JSON.parse(Buffer.concat(chunks).toString()))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(stringify(response))
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      return res.end('<!doctype html><title>Selora</title>')
    }
    const name = req.url.slice(1)
    if (files.has(name)) {
      res.writeHead(200, { 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' })
      return res.end(await readFile(new URL('../../../' + name, import.meta.url)))
    }
    if (!await service.route(req, res)) res.writeHead(404).end()
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end() })
  })
  const stop = async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await service.stop()
    db.close()
  }
  try {
    await service.tick()
    await new Promise((yes, no) => server.once('error', no).listen(port, '127.0.0.1', yes))
  } catch (e) { await stop(); throw e }
  return { origin, stop, report() {
    const { finishes, queries, largest } = chain.metrics
    if (stats.leaks || finishes !== 6 || queries !== 210 || stats.proofs !== 6 || stats.verified < 6 ||
      stats.sizes.some(n => n < 59832) || !stats.decoded || largest > 4096) throw Error('JOURNEY_METRICS ' + stringify({ ...stats, finishes, queries, largest }))
    return { ...stats, finishes, queries, largest }
  } }
}
