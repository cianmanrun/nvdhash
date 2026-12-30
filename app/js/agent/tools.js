const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const choice = (...values) => ({ type: 'string', enum: values })
const mint = { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$' }
const decimal = { type: 'string', pattern: '^[0-9]{1,78}(?:[.][0-9]{1,18})?$' }
const order = {
  side: choice('buy', 'sell'), token: mint,
  amount: object({ value: decimal, unit: choice('sol', 'token', 'usd', 'percent') }),
  type: choice('market', 'limit', 'stop'),
  trigger: { ...object({ on: choice('price', 'marketcap', 'change'), op: choice('lte', 'gte'), value: { ...decimal, pattern: '^-?' + decimal.pattern.slice(1) } }), type: ['object', 'null'] },
  expiry: { type: ['integer', 'null'], minimum: 1, description: 'Duration in seconds or null.' },
}
const tool = (name, description, fields) => ({ type: 'function', function: { name, description, parameters: object(fields) } })
export const tools = [
  tool('search_token', 'Find Solana markets by name, ticker or mint.', { query: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[\\p{L}\\p{N} $.+_-]+$' } }),
  tool('token_market', 'Read price, capitalization, liquidity and volume for a mint.', { mint }),
  tool('token_candles', 'Read recent USD candles as [unixSeconds, open, high, low, close, volume].', { mint, tf: choice('1m', '5m', '1h', '1d') }),
  tool('token_trades', 'Read the latest trades with side, SOL, quantity and USD price.', { mint }),
  tool('inspect_token', 'Check issuance, authorities, holders, liquidity, launch and creator history with sources.', { mint }),
  tool('my_positions', 'Read local portfolio weights. Amount disclosure requires explicit user consent.', {}),
  tool('propose_order', 'Draft one complete user-requested order for review. Use decimal strings and the full mint. No execution.', order),
]

// 只接受工具表声明的字段，返回按表排序的副本，重复检测不受字段顺序影响。
function normalize(schema, value) {
  const { type, properties } = schema
  if (Array.isArray(type) && value === null) return null
  if (properties) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== schema.required.length) throw Error()
    return Object.fromEntries(schema.required.map(k => [k, normalize(properties[k], value[k])]))
  }
  if (type === 'string') {
    if (typeof value !== 'string' || value.length > (schema.maxLength || 100) ||
      schema.pattern && !new RegExp(schema.pattern, 'u').test(value) || schema.enum && !schema.enum.includes(value)) throw Error()
  } else if (!Number.isSafeInteger(value) || value < schema.minimum) throw Error()
  return value
}

export function parameters(name, args) {
  const schema = tools.find(t => t.function.name === name)?.function.parameters
  if (!schema) return null
  try {
    const v = normalize(schema, typeof args === 'string' && args.length <= 2048 ? JSON.parse(args) : args)
    if (name === 'search_token') {
      v.query = v.query.trim().replace(/^\$/, '').trim()
      if (!v.query) return null
    }
    if (name === 'propose_order') for (const item of [v.amount, v.trigger]) {
      if (item?.value.includes('.')) item.value = item.value.replace(/0+$/, '').replace(/\.$/, '')
    }
    return v
  } catch { return null }
}
