// 真模型实测：node server/ai/real.mjs [模型关键字] [问题]。钥匙从 API密钥\near-ai.env 读，不打印。计费器是替身，硬件核验、加密、回答、用量都是真的
import { readFileSync } from 'node:fs'
import { base58 } from '../../app/pool/wire.mjs'
import { meter } from '../../sol/client/order.mjs'
import { createAI } from '../../app/js/ai/index.js'
import { models } from '../../app/js/ai/prices.js'
import { listen } from './lab.mjs'
import { token } from './meter.mjs'
import { ai } from './index.mjs'

export const key = () => readFileSync(process.env.NEAR_AI_ENV_FILE || 'near-ai.env', 'utf8').match(/^\s*NEAR_AI_(?:API_)?KEY\s*=\s*["']?([^\s"']{8,})/m)?.[1]
export async function real(port = 41172, files) {
  const k = key(); if (!k) throw Error('near-ai.env 里还没有钥匙')
  const chain = new Map(), paid = [], env = { AI_PAYEE: base58(Buffer.from(token(), 'hex')), AI_DATA_DIR: ':memory:', AI_SOL_USD: 59, AI_UNIT_LAMPORTS: 12500, NEAR_AI_API_KEY: k }
  const g = ai(env, { getMeter: (r) => chain.get(r), closeMeter: async (x) => { paid.push(x); chain.get(x.root).status = 'closed'; return { confirmed: true } } })
  const stop = await listen(port, async (q, r, p, s) => { if (files && !p.startsWith('/api/ai/')) return files(q, r, p, s); if (!await g.route(q, r, p, s)) throw Error() })
  const wallet = { openMeter: ({ lamports, unitLamports, expiresAt, payee }) => { const units = lamports / unitLamports, m = { ...meter(units), units, unitLamports, payee, expiresAt, status: 'open', confirmed: true }; chain.set(m.root.slice(-64), m); return m } }
  return { paid, chain, wallet, origin: 'http://127.0.0.1:' + port, stop: async () => { await stop(); await g.stop() } }
}
if (/ai[\\/]real\.mjs$/.test(process.argv[1] || '')) {
  const L = await real(), a = createAI({ wallet: async () => L.wallet, request: (p, o) => fetch(L.origin + p, o) }), pick = models.filter((m) => !process.argv[2] || m.id.toLowerCase().includes(process.argv[2].toLowerCase()))
  try { for (const m of pick) { await a.open(12500 * 800); const t = performance.now(); let first = 0, s = ''; try { const r = await a.ask({ model: m.id, messages: [{ role: 'user', content: process.argv[3] || 'Name two risks of a token whose top 10 holders own 60% of the supply. Answer in at most 40 words.' }], onText: (x) => { first ||= performance.now() - t; s += x } }); console.log(`\n${m.name}  首字 ${(first / 1e3).toFixed(1)}s  全部 ${((performance.now() - t) / 1e3).toFixed(1)}s  用量 ${JSON.stringify(r.usage)}  ${r.cost} 格\n  ${s.trim().replace(/\n+/g, ' ').slice(0, 400)}`) } catch (e) { console.log(`\n${m.name} 没成：${e.code || e.message}`) } await a.close().catch(() => {}) } } finally { await L.stop() }
}
