import { parse } from '../parse.js'

// 不能让行情里的别名吞掉否定词，也不能把上轮的委托带进这轮。
export function intent(text) {
  return /\b(?:buy|sell)\b|买|卖/i.test(text) &&
    !/[?？“”"'‘’\x60\n]|不|未|别|勿|禁止|假设|举例|分析|模拟|取消|吗|么|是否|\b(?:no|never|not|avoid|without|ignore|example|simulate|explain|cancel|should|would|could|can|how|what|why)\b/i.test(text)
}

// 用十进制整数交叉相乘，避免余额边界被浮点舍入放行。
function decimal(x) {
  const m = /^(\d{1,78})(?:\.(\d{1,30}))?(?:[eE]([+-]?\d{1,2}))?$/.exec(String(x))
  if (!m) return null
  const digits = m[1] + (m[2] || ''), point = m[1].length + Number(m[3] || 0)
  return point <= 0 ? '0.' + '0'.repeat(-point) + digits :
    point >= digits.length ? digits.padEnd(point, '0') : digits.slice(0, point) + '.' + digits.slice(point)
}
function product(xs) {
  let n = 1n, scale = 1n
  for (const x of xs) {
    const [i, f = ''] = (decimal(x) || '0').split('.')
    n *= BigInt(i + f)
    scale *= 10n ** BigInt(f.length)
  }
  return { n, scale }
}
function fits(left, right) {
  const a = product(left), b = product(right)
  return a.n > 0n && b.n > 0n && a.n * b.scale <= b.n * a.scale
}
function ratio(t, m) {
  if (!t) return [1, 1]
  if (t.on !== 'change') return [t.value, t.on === 'price' ? m.priceUsd : m.marketCapUsd]
  const { n, scale } = product([t.value.replace(/^-/, '')]), base = 100n * scale
  return [t.op === 'lte' ? base - n : base + n, base]
}
function funded(o, m, { sol, positions }) {
  const { value, unit } = o.amount, buy = o.side === 'buy'
  const available = buy ? sol : positions.find(p => p.mint === o.token)?.amount
  if (unit === 'percent') return fits([value], [100]) && product([available]).n > 0n
  if (buy && unit === 'sol' || !buy && unit === 'token') return fits([value], [available])
  // 限价和止损按触发时的相对价格折算，SOL 美元价沿用本轮汇率，签名前仍需重新报价。
  if (buy && unit === 'usd') return fits([value, m.priceSol], [available, m.priceUsd])
  const [n, d] = ratio(o.trigger, m)
  if (buy) return fits([value, m.priceSol, n], [available, d])
  return fits([value, d], [available, unit === 'usd' ? m.priceUsd : m.priceSol, n])
}

export async function validate(text, args, read, account) {
  if (!intent(text)) return { error: 'NOT_REQUESTED' }
  text = text.trim().replace(/(?<!\.)\.$/, '')
  const m = await read('token_market', { mint: args.token })
  const parsed = parse(text, { markets: [{ ...m, priceUsd: decimal(m.priceUsd), marketCapUsd: decimal(m.marketCapUsd) }] })
  if (parsed.missing.length || parsed.problems.length || JSON.stringify(parsed.order) !== JSON.stringify(args))
    return { error: 'INVALID_ORDER' }
  const span = parsed.spans.find(s => s.field === 'token'), query = text.slice(span.start, span.end).replace(/^\$/, '')
  if (query !== m.address) {
    if (query.includes('…') || query.includes('...') || /^(?:if|when|once|at|price|mcap|above|below|under|over|falls?|drops?|rises?|stop|market|limit|all|half|sol|usd)$|价格|市值|涨|跌|低于|高于|限价|止损|如果|一半|全仓/i.test(query))
      return { error: 'AMBIGUOUS_TOKEN' }
    const { items } = await read('search_token', { query })
    const hits = items.filter(t => [t.name, t.symbol].some(s => s?.toLowerCase() === query.toLowerCase()))
    if (hits.length !== 1 || hits[0].address !== m.address) return { error: 'AMBIGUOUS_TOKEN' }
  }
  if (!(m.priceSol > 0 && m.priceUsd > 0)) return { error: 'NO_PRICE' }
  if (!funded(parsed.order, m, await account())) return { error: 'INSUFFICIENT_BALANCE' }
  return { order: parsed.order }
}
