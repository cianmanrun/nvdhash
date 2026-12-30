import { setTimeout as wait } from 'node:timers/promises'
import { Fault } from '../common.mjs'

const mainnet = 'https://api.mainnet-beta.solana.com'
const methods = new Set(['getMultipleAccounts', 'getAccountInfo', 'getTokenLargestAccounts', 'getTokenAccountsByOwner',
  'getSignaturesForAddress', 'getTransaction', 'getBlock', 'getBlockTime', 'getTokenSupply'])
const hosts = new Set(['datapi.jup.ag', 'api.dexscreener.com', 'frontend-api-v3.pump.fun', 'api.rugcheck.xyz'])

// 依实际开始时间排队，防止事件循环停顿后集中补发。外层共享限速器可直接注入 rpc。
export function gate(gap) {
  let tail = Promise.resolve(), next = 0, queued = 0
  return async fn => {
    if (queued >= 36) throw new Fault('BUSY', 'The request queue is full.', 503)
    queued++
    const go = tail.then(async () => {
      const ms = next - performance.now()
      if (ms > 0) await wait(Math.ceil(ms))
      next = performance.now() + gap
      queued--
    })
    tail = go
    await go
    return fn()
  }
}
const publicSlot = gate(525), siteSlot = gate(130), marketSlot = gate(110)
export function network(env, deps, signal) {
  const url = env.RPC_URL || mainnet, slot = new URL(url).hostname === 'api.mainnet-beta.solana.com' ? publicSlot : siteSlot
  async function request(u, init, limit, timeout = 7500) {
    const r = await (deps.fetch || fetch)(u, { ...init, redirect: 'error', credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) })
    if (!r.ok) { await r.body?.cancel(); throw Error('HTTP ' + r.status) }
    const chunks = []
    let size = 0
    for await (const part of r.body) {
      if ((size += part.length) > limit) throw Error('Response too large')
      chunks.push(part)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  async function rpc(method, params) {
    if (!methods.has(method)) throw Error('Unsupported method')
    if (deps.rpc) return deps.rpc(method, params)
    return slot(async () => {
      const archive = ['getTransaction', 'getBlock', 'getSignaturesForAddress'].includes(method)
      const j = await request(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1 }) }, 8000000, archive && slot === publicSlot ? 32000 : 8500)
      if (j.error) throw Error('RPC ' + j.error.code)
      return j.result
    })
  }
  async function json(url) {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !hosts.has(u.host) || u.username || u.password) throw Error('Unsupported source')
    if (deps.json) return deps.json(url)
    return marketSlot(() => request(url, { headers: { accept: 'application/json' } }, 4000000))
  }
  return { rpc, json }
}
