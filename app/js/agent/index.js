import { prompt } from './prompt.js'
import { tools, parameters } from './tools.js'
import { reader, wantsPositions, weights } from './data.js'
import { intent, validate } from './order.js'

const fault = code => Object.assign(Error(code), { code })
const check = signal => { if (signal?.aborted) throw fault('ABORTED') }
async function askAI(opts) {
  const { ask } = await import('../ai/index.js').catch(() => { throw fault('AI_UNAVAILABLE') })
  return ask(opts)
}
async function local() {
  const { A, solBal, held } = await import('../pool-account.js')
  if (!A.on) throw fault('NO_ACCOUNT')
  const { S } = await import('../ui.js')
  const positions = Object.keys(A.bal).filter(k => k !== 'sol').map(mint => ({ mint, amount: held(mint), priceSol: S.by.get(mint)?.priceSol }))
  return { sol: solBal(), positions }
}
async function getJSON(path, signal) {
  const res = await fetch(path, { signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw fault('UNAVAILABLE')
  return res.json()
}

function call(raw, index) {
  const f = raw?.function ?? raw, args = parameters(f?.name, f?.arguments ?? f?.args)
  const name = tools.some(t => t.function.name === f?.name) ? f.name : 'unsupported'
  const id = typeof raw?.id === 'string' && /^[\w-]{1,96}$/.test(raw.id) ? raw.id : 'call_' + index
  return { name, args, wire: { id, type: 'function', function: { name, arguments: JSON.stringify(args || {}) } } }
}

const about = /\$[a-z][\w]*|\b(?:tokens?|coins?|mint|buy|sell|swap|trade[sd]?|price|market ?cap|mcap|holders?|liquidity|sol|solana|pump|memecoins?|lp|portfolio|positions?|allocation|holdings?|balance|24h|1h|volume|ticker|symbol)\b|[1-9A-HJ-NP-Za-km-z]{32,44}|币|代币|买|卖|市值|价格|美元|持仓|仓位|持有人|流动性|成交|涨|跌|冻结权|增发|创建者|小数位|k ?线/i
export function createRun({ ask = askAI, get = getJSON, account = local } = {}) {
  return async function run({ messages, model, signal, onText, onStep, onOrder }) {
    check(signal)
    if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user' || typeof messages.at(-1).content !== 'string') throw fault('INVALID_INPUT')
    // 只转交对话正文，绝不透传页面对象、旧工具消息或外部 system 提示。
    const chat = [{ role: 'system', content: prompt }, ...messages
      .filter(m => ['user', 'assistant'].includes(m?.role) && typeof m.content === 'string')
      .map(({ role, content }) => ({ role, content }))]
    const text = chat.at(-1).content, history = chat.filter(m => m.role === 'user').map(m => m.content.toLowerCase())
    const read = reader(get, signal), seen = new Set(), steps = [], usage = {}
    // 平常的问题不带任何工具：不发多余请求，也更快更省。只有问到币、交易或持仓才带
    const onchain = history.some(s => about.test(s))
    const available = !onchain ? [] : tools.filter(t => (t.function.name !== 'propose_order' || intent(text)) &&
      (t.function.name !== 'my_positions' || wantsPositions(text)))
    let order = null, cost = 0, output = '', privateData = false

    async function execute(name, args) {
      if (!args) return { error: 'INVALID_ARGUMENTS' }
      const key = name + JSON.stringify(args)
      if (seen.has(key)) return { error: 'DUPLICATE' }
      seen.add(key)
      if (!available.some(t => t.function.name === name)) return { error: 'NOT_REQUESTED' }
      if (name === 'my_positions') {
        privateData = true
        return weights(text, await account())
      }
      // 一旦披露本地持仓，本轮不再发出公开请求。
      if (privateData) return { error: 'NOT_REQUESTED' }
      if (name === 'propose_order') {
        if (order) return { error: 'ORDER_LIMIT' }
        if (!onOrder) return { error: 'UNAVAILABLE' }
        const result = await validate(text, args, read, account)
        if (result.error) return result
        check(signal)
        order = result.order
        await onOrder(order)
        return { status: 'pending_confirmation' }
      }
      if (args.query && (!history.some(s => s.includes(args.query.toLowerCase())) ||
        /\b(?:buy|sell|wallet|portfolio|balances?|positions|holdings|amounts|transfer|my)\b|买|卖|钱包|持仓|余额|转账|金额/i.test(args.query)))
        return { error: 'NOT_REQUESTED' }
      return read(name, args)
    }

    for (let turn = 0; turn < 8; turn++) {
      check(signal)
      let streamed = ''
      const emit = s => { check(signal); streamed += s; onText?.(s) }
      let res
      try { res = await ask({ model, messages: chat.slice(), tools: available, signal, onText: emit }) }
      catch (e) { check(signal); throw e?.code ? e : fault('AI_UNAVAILABLE') }
      check(signal)
      if (!res || res.toolCalls != null && !Array.isArray(res.toolCalls) || res.text != null && typeof res.text !== 'string')
        throw fault('INVALID_RESPONSE')
      const answer = res.text || streamed, calls = res.toolCalls || []
      if (!streamed && answer) emit(answer)
      output += answer
      for (const [k, v] of Object.entries(res.usage || {})) if (Number.isFinite(v) && !Object.hasOwn(Object.prototype, k)) usage[k] = (usage[k] || 0) + v
      if (Number.isFinite(res.cost)) cost += res.cost
      if (!calls.length) return { text: output, steps, usage, cost, order }
      if (steps.length + calls.length > 8) throw fault('STEP_LIMIT')
      const requests = calls.map((c, i) => call(c, steps.length + i))
      chat.push({ role: 'assistant', content: answer, tool_calls: requests.map(c => c.wire) })
      for (const { name, args, wire } of requests) {
        check(signal)
        let result
        try { result = await execute(name, args) } catch { result = { error: 'UNAVAILABLE' } }
        check(signal)
        chat.push({ role: 'tool', tool_call_id: wire.id, content: JSON.stringify(result) })
        const step = { name, args, result }
        steps.push(step)
        onStep?.(step)
      }
    }
    throw fault('STEP_LIMIT')
  }
}

export const run = createRun()
