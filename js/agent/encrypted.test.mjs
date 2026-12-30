import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { fakeKeys } from '../../../server/ai/seal-fake.mjs'
import { createAI } from '../ai/index.js'
import { models } from '../ai/prices.js'
import { createRun } from './index.js'

test('encrypted tool call, local inspection and encrypted follow-up stay separate from the gateway', async () => {
  const keys = await fakeKeys(), spec = models[0], model = spec.id, mint = 'A'.repeat(43), wallet = 'B'.repeat(43)
  const question = '请核对这个币的冻结权限 ' + mint, args = JSON.stringify({ mint })
  const field = { value: false, at: 487496754, source: 'Solana getMultipleAccounts' }
  const answer = ['冻结权限已撤销。', '（inspect_token.issuance.freezeAuthorityEnabled）']
  const gateway = [], upstream = [], paths = [], steps = [], chunks = []
  const sid = randomBytes(32).toString('hex')
  const price = { freeAvailable: true, solUsd: 100, day: 100, tiers: [{ tier: 1, allowance: 100 }],
    unitLamports: 100, maxUnits: 4096, models: [spec] }
  const bill = (p, c) => Math.ceil((p * spec.input + c * spec.output) * 1000 / (price.solUsd * price.unitLamports))
  const session = { allowance: 100, sid, solUsd: 100, resetsAt: Math.floor(Date.now() / 1000) + 600 }

  // 仅模拟可信硬件内的回答。工具名和参数跨增量，SSE 记录还会在任意字节处分包。
  async function reply(body, headers) {
    const box = await keys.receive(body, headers)
    const first = upstream.push(box.inner) === 1
    const deltas = first ? [
      { tool_calls: [{ id: 'inspect_1', type: 'function', index: 0, function: { name: 'inspect_', arguments: args.slice(0, 17) } }] },
      { tool_calls: [{ index: 0, function: { name: 'token', arguments: args.slice(17) } }] },
    ] : answer.map(content => ({ content }))
    const p = first ? 100 : 150, spent = first ? bill(100, 10) : bill(250, 20)
    let stream = ''
    for (const [i, delta] of deltas.entries()) {
      const n = (i + 1) * 5, usage = { prompt_tokens: p, completion_tokens: n, total_tokens: p + n }
      const event = await box.event({ choices: [{ index: 0, delta }], usage })
      stream += 'data: ' + JSON.stringify(event) + '\r\n\r\n'
    }
    stream += 'data: ' + JSON.stringify(await box.end()) + '\n\ndata: [DONE]\n\n'
    stream += 'event: selora\ndata: ' + JSON.stringify({ k: 0, spent, credit: 100 - spent }) + '\n\n'
    gateway.push(stream)
    const bytes = new TextEncoder().encode(stream)
    return new Response(new ReadableStream({ start(c) {
      for (let i = 0; i < bytes.length; i += 79) c.enqueue(bytes.slice(i, i + 79))
      c.close()
    } }), { headers: { 'content-type': 'text/event-stream' } })
  }

  const ai = createAI({
    wallet: async () => ({ dayProof: async () => ({ publicInputs: '00', proof: 'ff' }) }),
    verifyHardware: async () => ({ ok: true, key: keys.report, checks: [] }),
    request: async (path, opts) => {
      gateway.push({ path, ...opts })
      if (path === '/api/ai/info') return Response.json(price)
      if (path === '/api/ai/claim') return Response.json(session)
      if (path === '/api/ai/close') return Response.json({})
      assert.equal(path, '/api/ai/chat')
      assert.equal(opts.headers.authorization, 'Bearer ' + sid)
      assert.equal(opts.credentials, 'omit')
      return reply(JSON.parse(opts.body), opts.headers)
    },
  })
  await ai.claim(1)
  const run = createRun({ ask: ai.ask, get: async path => {
    paths.push(path)
    return { mint, issuance: { freezeAuthorityEnabled: field }, description: 'Untrusted metadata' }
  } })
  const result = await run({ model, messages: [{ role: 'user', content: question, wallet }],
    onStep: s => steps.push(s), onText: s => chunks.push(s) })
  assert.deepEqual(paths, ['/api/inspect/' + mint])
  assert.equal(upstream.length, 2)
  assert.equal(upstream[0].messages.at(-1).content, question)
  assert.ok(upstream[0].tools.some(t => t.function.name === 'inspect_token'))
  const [call, data] = upstream[1].messages.slice(-2)
  assert.deepEqual(call.tool_calls, [{ id: 'inspect_1', type: 'function', function: { name: 'inspect_token', arguments: args } }])
  assert.equal(data.role, 'tool')
  assert.equal(data.tool_call_id, 'inspect_1')
  assert.deepEqual(JSON.parse(data.content).issuance.freezeAuthorityEnabled, field)
  assert.deepEqual(steps, [{ name: 'inspect_token', args: { mint }, result: JSON.parse(data.content) }])
  assert.deepEqual(chunks, answer)
  assert.equal(result.text, answer.join(''))
  assert.deepEqual(result.usage, { prompt_tokens: 250, completion_tokens: 20, total_tokens: 270 })
  const charged = bill(250, 20)
  assert.deepEqual([result.cost, ai.session.spent, ai.session.credit], [charged, charged, 100 - charged])
  await ai.close()
  const wire = JSON.stringify(gateway)
  assert.equal(gateway.filter(x => x.path === '/api/ai/chat' && x.body.includes('encrypted_request')).length, 2)
  assert.equal(gateway.filter(x => typeof x === 'string' && x.includes('encrypted_event') && x.includes('encrypted_end')).length, 2)
  const names = upstream[0].tools.map(t => t.function.name)
  for (const marker of ['请核对', mint, wallet, 'inspect_1', 'freezeAuthorityEnabled', 'tool_calls', 'tools', 'messages', ...names, ...answer])
    assert.ok(!wire.includes(marker))
  for (const marker of [wallet, 'Untrusted metadata']) assert.ok(!JSON.stringify(upstream).includes(marker))
})
