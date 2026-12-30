import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'file:///G:/Build/BJF%20DEV助手/node_modules/playwright-core/index.mjs'
import { lab } from './lab.mjs'

const s = await lab({ files: async (req, res, path) => {
  if (path === '/') {
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><meta charset="utf-8">')
    return
  }
  if (!/^\/js\/ai\/(?:vendor\/)?[a-z-]+\.js$/.test(path)) return res.writeHead(404).end()
  res.setHeader('Content-Type', 'text/javascript')
  res.end(await readFile(new URL('../../app' + path, import.meta.url)))
} })
let chrome
try {
  chrome = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await chrome.newPage()
  await page.goto(s.origin)
  const m = s.wallet.openMeter({ lamports: 10000, unitLamports: 100, payee: s.env.AI_PAYEE, expiresAt: Math.floor(Date.now() / 1000) + 900 })
  const x = await page.evaluate(async ({ model, key, root, pre }) => {
    const { createAI } = await import('/js/ai/index.js')
    const { seal } = await import('/js/ai/seal.js')
    const ai = createAI({ wallet: () => ({ openMeter: () => ({ root, units: 100, reveal: k => pre[k] }) }),
      verifyHardware: () => ({ ok: true, key, checks: [] }) })
    await ai.open(10000)
    let text = '', changes = 0
    addEventListener('ai', () => changes++)
    const messages = [{ role: 'user', content: 'browser-local-12345678' }]
    const start = performance.now()
    await seal({ model, messages }, key)
    const ms = performance.now() - start
    const a = await ai.ask({ model, messages, onText: t => { text += t } })
    const { spent } = await ai.close()
    return { ms, spent, changes, answer: a.text === text && text === 'Answer 12345678' }
  }, { model: s.model, root: m.root, key: s.report, pre: Array.from({ length: 101 }, (_, k) => m.reveal(k)) })
  assert(x.answer && x.changes === 2 && x.spent === 6 && s.paid[0]?.k === 6)
  assert(!JSON.stringify(s.trace).includes('browser-local-'))
  console.log('Chrome local encrypted chat', x)
} finally { await chrome?.close(); await s.stop() }
