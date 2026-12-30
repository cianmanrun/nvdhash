// 40 道题用真模型跑：node app/js/agent/eval/real.mjs <模型关键字>。八个会话并行，行情和持仓仍是受控样本
import { createAI } from '../../ai/index.js'
import { attest } from '../../ai/attest.js'
import { models } from '../../ai/prices.js'
import { real } from '../../../../server/ai/real.mjs'
import { cases } from './cases.js'
import * as R from './run.js'
const m = models.find((x) => x.id.toLowerCase().includes((process.argv[2] || 'deepseek').toLowerCase())), L = await real(+process.argv[3] || 41173), t0 = Date.now(), Q = [...cases], out = []; let att, when = 0; const verifyHardware = async (id) => { if (!att || Date.now() - when > 110000) { when = Date.now(); att = attest(id) } return att }
await Promise.all(Array.from({ length: 8 }, async () => { const a = createAI({ wallet: async () => L.wallet, request: (p, o) => fetch(L.origin + p, o), verifyHardware }); await a.open(12500 * 4000); while (Q.length) { const c = Q.shift(), t = Date.now(); try { const r = await R.one(c, m.id, a.ask); out.push({ c, r, ms: Date.now() - t }) } catch (e) { out.push({ c, r: { 结果: '出错 ' + (e.code || e.message) }, ms: Date.now() - t }); if (!a.session.kind) await a.open(12500 * 4000).catch(() => {}) } } await a.close().catch(() => {}) }))
const bad = out.filter((x) => x.r.结果 !== '通过'), k = L.paid.reduce((s, x) => s + x.k, 0)
console.log(`${m.name}  对 ${out.length - bad.length}/${out.length}  ${((Date.now() - t0) / 1e3).toFixed(0)} 秒  单题中位 ${(out.map((x) => x.ms).sort((a, b) => a - b)[out.length >> 1] / 1e3).toFixed(1)} 秒  花 ${(k * 12500 / 1e9 * 59).toFixed(4)} 美元`)
for (const { c, r } of bad) console.log(' ', cases.indexOf(c) + 1, c.question.slice(0, 60), '→', r.结果, '|', String(r.回答 || '').replace(/\n+/g, ' ').slice(0, 130))
await L.stop(); process.exit()
