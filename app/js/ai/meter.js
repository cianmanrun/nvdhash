export function fail(code) { throw Object.assign(new Error(code), { code }) }
export const count = n => Number.isSafeInteger(n) && n >= 0

// 纳美元累加，整个会话只向上取整一次。开会话时固定 SOL 价。
export function units(nanos, price) {
  const d = BigInt(price.unitLamports) * BigInt(Math.round(price.solUsd * 1e6))
  if (!count(nanos) || d <= 0n) fail('PRICE')
  return Number((BigInt(nanos) * 1000000n + d - 1n) / d)
}

// 上游命中缓存时，中间帧不带缓存数，首尾帧才带。缺的沿用上一帧，费用只升不降，两边必须是同一条规则
export const fill = (u, prev) => u && u.prompt_tokens_details?.cached_tokens == null && prev ? { ...u, prompt_tokens_details: { ...u.prompt_tokens_details, cached_tokens: prev.prompt_tokens_details?.cached_tokens ?? 0 } } : u

export function charge(model, usage, prev) {
  const { prompt_tokens: p, completion_tokens: c, total_tokens: t, prompt_tokens_details: detail } = usage
  const cached = detail?.cached_tokens ?? 0
  if (![p, c, cached].every(count) || cached > p || p + c > model.context || t != null && t !== p + c ||
    prev && (p < prev.prompt_tokens || c < prev.completion_tokens)) fail('USAGE')
  return (p - cached) * Math.round(model.input * 1000) + cached * Math.round(model.cache * 1000) + c * Math.round(model.output * 1000)
}

export function payment(meter, price, model, inner) {
  const { nanos, total, kind } = meter
  let usage, cost = 0, k = meter.k
  const reveal = n => {
    if (n > total) fail('CREDIT')
    k = n
    return k + ':' + meter.reveal(k)
  }
  return {
    initial() {
      if (kind === 'free') return
      // 图片字节数不是 token 数。预揭只用文本估算，结算以已认证的用量为准。
      const json = JSON.stringify(inner, (key, v) => key === 'image_url' ? '' : v)
      const input = Math.ceil(new TextEncoder().encode(json).length / 3)
      const reserve = Math.round(1000 * (input * model.input + 16 * model.output))
      return reveal(Math.max(k, meter.spent + 1, Math.min(total, units(nanos + reserve, price))))
    },
    observe(chunk, outer) {
      const u = fill(chunk?.usage, usage), o = fill(outer?.usage, usage)
      if (u) {
        const next = Math.max(cost, charge(model, u, usage))
        usage = u
        cost = next
      }
      if (o && (!u || o.prompt_tokens !== u.prompt_tokens || o.completion_tokens !== u.completion_tokens ||
        (o.prompt_tokens_details?.cached_tokens ?? 0) !== (u.prompt_tokens_details?.cached_tokens ?? 0))) fail('OVERCHARGE')
    },
    exhausted(data) {
      if (!usage || data.need !== units(nanos + cost, price) ||
        kind === 'meter' && (data.need <= total || data.spent !== k)) fail('OVERCHARGE')
      fail('CREDIT')
    },
    topup(need) {
      if (kind !== 'meter' || !usage || !count(need) || need <= k || need !== units(nanos + cost, price)) fail('OVERCHARGE')
      return reveal(need)
    },
    finish(bill) {
      const spent = units(nanos + cost, price)
      if (!usage || !bill || bill.spent !== spent || bill.k !== k || !count(bill.credit) ||
        kind === 'meter' && (bill.credit !== total - spent || spent > k)) fail('OVERCHARGE')
      const delta = spent - meter.spent
      Object.assign(meter, { spent, credit: bill.credit, total: spent + bill.credit, k, nanos: nanos + cost })
      return { cost: delta, usage }
    }
  }
}
