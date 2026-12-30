const powers = { k: 3, m: 6, b: 9, 千: 3, 万: 4, 亿: 8 }
const digits = '零一二三四五六七八九'
const cn = '[零〇一二两三四五六七八九十百千万亿]+'
const numeric = '(?:\\d+(?:,\\d+)*(?:\\.\\d+)?|\\.\\d+|' + cn + '(?:点[零〇一二三四五六七八九]+)?)'
const quantity = new RegExp('(?:([+-])\\s*)?(?:(\\$)\\s*)?(' + numeric + ')(?:\\s*([kmb](?![a-z])|[千万亿]))?(?:\\s*(sol\\b|usd\\b|美元|美金|枚|个|tokens?\\b|[%％]))?', 'gi')
const period = new RegExp('(?:within\\s+|有效期?\\s*|在\\s*)?(' + numeric + ')\\s*(hours?\\b|h\\b|days?\\b|d\\b|mins?\\b|minutes?\\b|秒|分钟|小时|天)(?:之?内|有效)?', 'gi')

function integer(s) {
  if (!s) return null
  for (const unit of ['亿', '万', '千', '百', '十']) {
    const parts = s.split(unit)
    if (parts.length === 1) continue
    const a = !parts[0] && unit === '十' ? 1 : integer(parts[0])
    const b = parts[1] ? integer(parts[1]) : 0
    const scale = { 十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000 }[unit]
    if (parts.length !== 2 || !a || b == null || b >= scale || !Number.isSafeInteger(a * scale + b)) return null
    if (scale >= 100 && /^[一二三四五六七八九]$/.test(parts[1])) return null
    return a * scale + b
  }
  return /^零*[一二三四五六七八九零]$/.test(s) ? digits.indexOf(s.at(-1)) : null
}

function number(raw, suffix) {
  let s = raw.replaceAll('两', '二').replaceAll('〇', '零')
  if (s.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return null
  if (!/^[\d.]/.test(s)) {
    const [whole, fraction] = s.split('点'), n = integer(whole)
    if (n == null) return null
    s = String(n) + (fraction ? '.' + [...fraction].map(x => digits.indexOf(x)).join('') : '')
  }
  const [i, f = ''] = s.replaceAll(',', '').split('.')
  const shift = powers[suffix?.toLowerCase()] ?? 0
  const whole = (i + f.padEnd(shift, '0').slice(0, shift)).replace(/^0+/, '') || '0'
  const rest = f.slice(shift).replace(/0+$/, '')
  if (whole.length > 78 || rest.length > 18) return null
  return whole + (rest ? '.' + rest : '')
}

// 微小价格和大额市值都不能先转成浮点数。
function compare(a, b) {
  const [i, f = ''] = String(a).split('.'), [j, g = ''] = String(b).split('.')
  const d = Math.max(f.length, g.length)
  const diff = BigInt(i + f.padEnd(d, '0')) - BigInt(j + g.padEnd(d, '0'))
  return diff > 0n ? 1 : diff < 0n ? -1 : 0
}

function names(text, markets) {
  const hits = [], aliases = new Map()
  for (const m of markets) {
    for (const name of [m.name, m.symbol]) {
      let key = name?.trim().toLowerCase()
      if (!key || key.length > text.length) continue
      if (/^(?:buy|sell|sol|usd|of|if|at|all|half|market|limit|stop|买|卖|一半|全部)$/.test(key)) key = '$' + key
      if (!aliases.has(key)) aliases.set(key, new Map())
      aliases.get(key).set(m.address, m)
    }
  }
  for (const m of text.matchAll(/(?<![A-Za-z0-9])(?:[1-9A-HJ-NP-Za-km-z]{4,44}(?:…|\.{3})[1-9A-HJ-NP-Za-km-z]*|[1-9A-HJ-NP-Za-km-z]{32,44})(?![A-Za-z0-9])/g)) {
    const [head, tail] = m[0].split(/…|\.{3}/)
    const matches = markets.filter(t => {
      const id = t.address
      return tail == null ? head === id : head.length >= 4 && head.length + tail.length < id.length && id.startsWith(head) && id.endsWith(tail)
    })
    hits.push({ start: m.index, end: m.index + m[0].length, matches, address: true })
  }
  for (const [key, list] of aliases) {
    const re = new RegExp(key.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu')
    for (const m of text.matchAll(re)) {
      let start = m.index
      const end = start + m[0].length
      if (/^[a-z0-9]/.test(key) && /[a-z0-9]/i.test(text[start - 1] || '') ||
        /[a-z0-9]$/.test(key) && /[a-z0-9]/i.test(text[end] || '')) continue
      if (/^\d+$/.test(key) && text[start - 1] !== '$') continue
      if (text[start - 1] === '$') start--
      hits.push({ start, end, matches: [...list.values()] })
    }
  }
  const unique = new Map()
  for (const h of hits) {
    const key = h.start + ':' + h.end
    if (!unique.has(key)) unique.set(key, { ...h, matches: new Map() })
    const hit = unique.get(key)
    if (!hit.address || h.address) for (const m of h.matches) hit.matches.set(m.address, m)
  }
  return [...unique.values()].sort((a, b) => Number(!!b.address) - Number(!!a.address) || b.end - b.start - (a.end - a.start))
}

const metric = '(?:(?:the|a|its)\\s+)?(?:market\\s*cap|mcap|price|change|市值|币价|价格|涨幅|跌幅)'
const down = /below|under|drop|fall|down|less|低于|小于|跌|降|以下|[<≤]/i
const up = /above|over|rise|gain|up|higher|涨|升|高于|大于|以上|[>≥]/i
const condition = new RegExp('(?:\\b(?:if|when|once|at)\\s+|当)?(?:' + metric + '\\s*(?:of\\s+)?)?(?:(?:is|reaches|hits|drops?|falls?|rises?|gains?|goes? (?:up|down)|跌|涨|降|升)\\s*)?(?:below|under|above|over|to|by|at|less than|higher than|低于|高于|大于|小于|达到|至|到|为|[<>]=?|[≤≥])?\\s*$', 'i')
const after = /^\s*(市值|币价|价格|mcap\b|market\s*cap\b|以上|以下)(?!\s*(?:[<>≥≤]|高|低|涨|跌|达|为|is|drops?|falls?|rises?|above|below))/i

export function parse(text, { markets = [], now } = {}) {
  const order = { side: null, token: null, amount: null, type: 'market', trigger: null, expiry: null }
  const spans = [], problems = [], missing = []
  const result = { order, spans, missing, problems }
  const problem = (code, span, extra) => problems.push({ code, span, ...extra })
  if (typeof text !== 'string' || text.length > 560 || [...text].length > 280) {
    problem('too_long', { start: 0, end: text?.length || 0, field: 'text' })
    return result
  }
  let rest = text.replaceAll('\0', '�'), token, conditional = false
  function mark(field, start, end) {
    const span = { start, end, field }
    spans.push(span)
    rest = rest.slice(0, start) + '\0'.repeat(end - start) + rest.slice(end)
    return span
  }
  function match(re, field, parseValue) {
    for (const m of rest.matchAll(re)) {
      const span = mark(field, m.index, m.index + m[0].length)
      const value = parseValue(m, span)
      if (spans.some(x => x !== span && x.field === field)) {
        problem('multiple_' + field, span)
        order[field] = null
      } else order[field] = value
    }
  }
  for (const { start, end, matches: candidates } of names(text, markets)) {
    if (rest.slice(start, end).includes('\0')) continue
    const matches = [...candidates.values()]
    const span = mark('token', start, end)
    if (!matches.length) problem('unknown_token', span)
    if (matches.length > 1) {
      const cap = x => /^\d+(\.\d+)?$/.test(x.marketCapUsd) ? x.marketCapUsd : '0'
      matches.sort((a, b) => Number(a.marketCapUsd == null) - Number(b.marketCapUsd == null) || compare(cap(b), cap(a)))
      problem('ambiguous_token', span, { candidates: matches.map(t => t.address) })
    }
    if (spans.length > 1) problem('multiple_tokens', span)
    token = spans.length === 1 && matches.length === 1 ? matches[0] : null
  }
  order.token = token?.address ?? null
  match(/\b(?:buy|sell)\b|买入?|卖出?/gi, 'side', m => /^b|买/i.test(m[0]) ? 'buy' : 'sell')
  match(/\b(?:stop(?:[ -]loss)?|limit|market(?!\s*cap))\b|止损|限价|市价/gi, 'type',
    m => /stop|止损/i.test(m[0]) ? 'stop' : /limit|限价/i.test(m[0]) ? 'limit' : 'market')
  const explicit = spans.find(s => s.field === 'type') && order.type
  match(/明天(?:之?前|零点)(?:有效)?|\bby tomorrow\b/gi, 'expiry', () => {
    const date = new Date(now ?? Date.now()), start = date.getTime()
    return Math.ceil((date.setHours(24, 0, 0, 0) - start) / 1000)
  })
  match(period, 'expiry', ([, n, unit], span) => {
    const scale = /^(d|天)/i.test(unit) ? 86400 : /^(h|小时)/i.test(unit) ? 3600 : unit === '秒' ? 1 : 60
    const seconds = Number(number(n)) * scale
    if (seconds > 0 && Number.isSafeInteger(seconds)) return seconds
    problem('invalid_expiry', span)
    return null
  })
  match(/\b(?:half|all)\b|一半|半仓|全部|全仓|全/gi, 'amount',
    m => ({ value: /half|半/i.test(m[0]) ? '50' : '100', unit: 'percent' }))

  for (const m of rest.matchAll(quantity)) {
    const [, sign, dollar, raw, suffix, currency = ''] = m
    let start = m.index, end = m.index + m[0].length
    const pre = rest.slice(0, start).match(condition)?.[0].trimStart() || ''
    const post = rest.slice(end).match(after)?.[0] || ''
    const value = number(raw, suffix), percent = /[%％]/.test(currency)
    const dollars = !!dollar || /usd|美/i.test(currency)
    if (pre || post) {
      conditional = true
      start -= pre.length
      end += post.length
      const span = mark('trigger', start, end), words = pre + post
      if (spans.some(s => s !== span && s.field === 'trigger')) {
        problem('multiple_triggers', span)
        order.trigger = null
        continue
      }
      const cap = /cap|市值/i.test(words), price = /price|价/i.test(words)
      const on = percent ? 'change' : cap ? 'marketcap' : price || dollars ? 'price' : suffix || /万|亿/.test(raw) ? 'marketcap' : raw.includes('.') ? 'price' : null
      if (!on || cap && price || percent && (cap || dollars || suffix) || /sol|枚|个|tokens/i.test(currency)) {
        problem('ambiguous_trigger', span)
        continue
      }
      if (!value || value === '0' || !percent && sign === '-' || percent && (down.test(words) || sign === '-') && compare(value, '100') >= 0) {
        problem('invalid_trigger', span)
        continue
      }
      const lower = down.test(words), higher = up.test(words)
      const current = on === 'price' ? token?.priceUsd : token?.marketCapUsd
      const direction = percent ? (sign === '-' || lower ? -1 : sign === '+' || higher ? 1 : null)
        : /^\d+(\.\d+)?$/.test(current) ? compare(value, current) : null
      if (direction == null && (token || percent)) problem(percent ? 'ambiguous_trigger' : 'missing_reference', span)
      if (direction === 0 || lower && higher || lower && (direction > 0 || sign === '+') || higher && direction < 0)
        problem('direction_conflict', span)
      const op = lower ? 'lte' : higher ? 'gte' : direction ? direction < 0 ? 'lte' : 'gte' : null
      if (op) order.trigger = { on, op, value: percent && op === 'lte' ? '-' + value : value }
      if (direction && order.side) {
        const type = (direction < 0) === (order.side === 'buy') ? 'limit' : 'stop'
        if (explicit && explicit !== type) problem('type_conflict', span)
        order.type = type
      }
    } else {
      const span = mark('amount', start, end)
      const unit = percent ? 'percent' : dollars ? 'usd' : /sol/i.test(currency) ? 'sol' : 'token'
      if (spans.some(s => s !== span && s.field === 'amount')) {
        problem('multiple_amounts', span)
        order.amount = null
      } else if (!value || sign === '-' || value === '0' || percent && compare(value, '100') > 0 || dollar && currency && !/usd|美/i.test(currency)) {
        problem(value === '0' ? 'zero_amount' : 'invalid_amount', span)
      } else order.amount = { value, unit }
    }
  }
  if (/\b(if|when|below|above|at|mcap|price)\b|跌|涨|市值|低于|高于/i.test(rest)) conditional = true
  const leftovers = rest.replace(/\b(of|the|for|please|order|my)\b|请|帮我|用|的|有效/gi, m => ' '.repeat(m.length))
  for (const m of leftovers.matchAll(/[^\0\s,，。:：!！]+/g)) {
    problem(order.token ? 'unknown_word' : 'unknown_token', { start: m.index, end: m.index + m[0].length, field: order.token ? 'text' : 'token' })
  }
  for (const key of ['side', 'token', 'amount']) if (!order[key]) missing.push(key)
  if ((conditional || explicit && explicit !== 'market') && !order.trigger) missing.push('trigger')
  spans.sort((a, b) => a.start - b.start)
  return result
}
