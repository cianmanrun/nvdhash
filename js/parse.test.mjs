import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from './parse.js'

const cat = { name: '量子猫', symbol: 'CAT', address: '1ec6zMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe1898bb', marketCapUsd: '6000000', priceUsd: '0.005' }
const coin = (i, name, symbol, marketCapUsd = '100') => ({ name, symbol, address: String(i + 1).repeat(43).slice(0, 43), marketCapUsd, priceUsd: '1' })
const long = coin(2, '量子猫 X 🚀', 'QX')
const dog = coin(3, 'Doge Coin', 'DOG')
const twins = [coin(4, '双胞胎', 'TT', '10.000000000000000001'), coin(5, '双胞胎', 'tt', '10.000000000000000002'), coin(6, 'TT', 'T', null)]
const tricky = coin(7, 'Stop (3M) [.*] 猫🐱', 'A+B')
const markets = [cat, long, dog, ...twins, tricky]
const read = (text, more) => parse(text, { markets, lang: /[一-龥]/.test(text) ? 'zh' : 'en', ...more })
function valid(text, options) {
  const { order, spans, missing, problems } = read(text, options)
  assert.deepEqual(problems, [])
  assert.deepEqual(missing, [])
  for (const [i, s] of spans.entries()) {
    assert.ok(s.end > s.start && s.start >= (spans[i - 1]?.end ?? 0) && s.end <= text.length)
    assert.ok(s.field in order)
  }
  return order
}

for (const [text, side, value, unit, token = cat] of [
  ['Buy 2 SOL of 量子猫', 'buy', '2', 'sol'],
  ['buy $50 of 1ec6…', 'buy', '50', 'usd'],
  ['buy 2.30 sol of 1ec6...98bb', 'buy', '2.3', 'sol'],
  ['SELL 1,000.500 ' + cat.address, 'sell', '1000.5', 'token'],
  ['buy .05 SOL of $cat', 'buy', '0.05', 'sol'],
  ['buy 1.000000000000000001 SOL of Cat', 'buy', '1.000000000000000001', 'sol'],
  ['买入 2 SOL 量子猫', 'buy', '2', 'sol'],
  ['用两SOL买量子猫', 'buy', '2', 'sol'],
  ['量子猫 卖出五百万枚', 'sell', '5000000', 'token'],
  ['量子猫卖一千零五十万', 'sell', '10500000', 'token'],
  ['量子猫卖五点五万', 'sell', '55000', 'token'],
  ['sell 5m CAT', 'sell', '5000000', 'token'],
  ['sell 5M of cat', 'sell', '5000000', 'token'],
  ['sell 5,000,000 CAT', 'sell', '5000000', 'token'],
  ['量子猫卖500万', 'sell', '5000000', 'token'],
  ['卖1.2亿量子猫', 'sell', '120000000', 'token'],
  ['买量子猫50美元', 'buy', '50', 'usd'],
  ['量子猫 卖一半', 'sell', '50', 'percent'],
  ['卖量子猫30%', 'sell', '30', 'percent'],
  ['量子猫卖 12.5％', 'sell', '12.5', 'percent'],
  ['量子猫全部卖出', 'sell', '100', 'percent'],
  ['sell all of cat', 'sell', '100', 'percent'],
  ['sell half of doge coin', 'sell', '50', 'percent', dog],
  ['buy 10 usd of QX', 'buy', '10', 'usd', long],
  ['量子猫 X 🚀卖1万', 'sell', '10000', 'token', long],
  ['Stop (3M) [.*] 猫🐱卖一半', 'sell', '50', 'percent', tricky],
  ['BUY 1 SOL OF a+b', 'buy', '1', 'sol', tricky],
]) test(text, () => {
  assert.deepEqual(valid(text), { side, token: token.address, amount: { value, unit }, type: 'market', trigger: null, expiry: null })
})

for (const [text, type, on, op, value] of [
  ['sell half of 量子猫 if mcap drops below 3m', 'stop', 'marketcap', 'lte', '3000000'],
  ['跌到 500 万市值买 2 SOL 量子猫', 'limit', 'marketcap', 'lte', '5000000'],
  ['量子猫 涨到 1000万 卖一半', 'limit', 'marketcap', 'gte', '10000000'],
  ['止损：量子猫 市值低于 300 万全卖', 'stop', 'marketcap', 'lte', '3000000'],
  ['买量子猫2 SOL市值跌到5,000,000', 'limit', 'marketcap', 'lte', '5000000'],
  ['量子猫市值高于一千万买1SOL', 'stop', 'marketcap', 'gte', '10000000'],
  ['量子猫跌到五百万市值买两SOL', 'limit', 'marketcap', 'lte', '5000000'],
  ['buy 2 SOL of CAT if market cap rises above 10M', 'stop', 'marketcap', 'gte', '10000000'],
  ['buy $5 of CAT if mcap <= $4.5m', 'limit', 'marketcap', 'lte', '4500000'],
  ['buy 2 sol of cat at $0.002', 'limit', 'price', 'lte', '0.002'],
  ['sell 30% of cat when price is above $0.008', 'limit', 'price', 'gte', '0.008'],
  ['sell all cat at $0.0001', 'stop', 'price', 'lte', '0.0001'],
  ['buy $50 of CAT at $0.01', 'stop', 'price', 'gte', '0.01'],
  ['量子猫价格低于0.004全卖', 'stop', 'price', 'lte', '0.004'],
  ['量子猫涨到0.01卖一半', 'limit', 'price', 'gte', '0.01'],
  ['量子猫涨10%卖一半', 'limit', 'change', 'gte', '10'],
  ['量子猫跌5%全卖', 'stop', 'change', 'lte', '-5'],
  ['buy 1 SOL of CAT if price falls 20%', 'limit', 'change', 'lte', '-20'],
  ['sell 500 cat if price rises by 2.5%', 'limit', 'change', 'gte', '2.5'],
  ['sell 1 cat if price > 0.005000000000000001', 'limit', 'price', 'gte', '0.005000000000000001'],
]) test(text, () => {
  const order = valid(text)
  assert.equal(order.type, type)
  assert.deepEqual(order.trigger, { on, op, value })
})

for (const [suffix, seconds] of [['within 24h', 86400], ['within 30 minutes', 1800], ['24小时内', 86400], ['两天内', 172800],
  ['明天之前有效', 5400], ['by tomorrow', 5400]]) test(suffix, () => {
  const order = valid('buy 2 SOL of CAT ' + suffix, { now: new Date(2026, 0, 5, 22, 30).getTime() })
  assert.equal(order.expiry, seconds)
  assert.equal(order.amount.value, '2')
})

for (const [text, code, field] of [
  ['买 0 SOL 量子猫', 'zero_amount', 'amount'],
  ['sell 0.000 CAT', 'zero_amount', 'amount'],
  ['buy -2 SOL cat', 'invalid_amount', 'amount'],
  ['sell 120% CAT', 'invalid_amount', 'amount'],
  ['buy $3 SOL CAT', 'invalid_amount', 'amount'],
  ['sell 2,25 CAT', 'invalid_amount', 'amount'],
  ['买一亿亿亿量子猫', 'invalid_amount', 'amount'],
  ['卖一百二量子猫', 'invalid_amount', 'amount'],
  ['量子猫跌到$5%全卖', 'ambiguous_trigger', 'trigger'],
  ['buy 0.00000000000000000001 SOL of CAT', 'invalid_amount', 'amount'],
  ['buuy 2 SOL of CAT', 'unknown_word', 'side'],
  ['量子喵买一半', 'unknown_token', 'token'],
  ['sell half of CATZ', 'unknown_token', 'token'],
  ['买入 1 OКB 量子猫', 'unknown_word'],
  ['buy 2 sol of 1234…', 'unknown_token', 'token'],
  ['buy 2 sol of 1ec6zMNoF1p6eXHXHv1TWpS2X47CuUmL', 'unknown_token', 'token'],
  ['buy 2 SOL of CAT or DOG', 'multiple_tokens', 'token'],
  ['买卖量子猫30%', 'multiple_side', 'side'],
  ['sell half 50% cat', 'multiple_amounts', 'amount'],
  ['sell cat 2 or 3', 'multiple_amounts', 'amount'],
  ['量子猫卖一半市值低于500万高于800万', 'multiple_triggers', 'trigger'],
  ['止损量子猫市值高于800万全卖', 'type_conflict'],
  ['limit buy 1 SOL of cat at $0.02', 'type_conflict'],
  ['sell all CAT if mcap drops below 8m', 'direction_conflict'],
  ['量子猫涨到300万卖一半', 'direction_conflict'],
  ['卖量子猫一半价格为0.005', 'direction_conflict'],
  ['量子猫跌到0万全卖', 'invalid_trigger'],
  ['量子猫涨到20卖一半', 'ambiguous_trigger'],
  ['buy CAT 1 SOL within 0h', 'invalid_expiry'],
  ['sell half of cat within 5h within 6h', 'multiple_expiry'],
  ['不要买入1SOL量子猫', 'unknown_word'],
  ['buy 2 SOL CAT ☠', 'unknown_word'],
  ['x'.repeat(281), 'too_long'], ['🐱'.repeat(281), 'too_long'],
]) test(text.slice(0, 55) + ' / ' + code, () => {
  const { problems, missing } = read(text)
  assert.ok(problems.some(p => p.code === code && p.span.end > p.span.start), JSON.stringify(problems))
  if (field) assert.ok(missing.includes(field))
})

for (const [text, fields] of [['', ['side', 'token', 'amount']], ['buy', ['token', 'amount']], ['CAT', ['side', 'amount']],
  ['2 SOL of cat', ['side']], ['buy 2 SOL', ['token']], ['sell CAT', ['amount']], ['limit buy 2 SOL CAT', ['trigger']],
  ['止损量子猫全卖', ['trigger']], ['量子猫跌到300万买', ['amount']]]) test('缺字段 ' + text, () => assert.deepEqual(read(text).missing, fields))

test('同名、同符号和名称与符号交叉匹配均不选币，按精确市值排序', () => {
  for (const key of ['双胞胎', 'TT', '$tt']) {
    const { order, problems, missing } = read('sell half of ' + key)
    assert.equal(order.token, null)
    assert.deepEqual(missing, ['token'])
    assert.equal(problems[0].code, 'ambiguous_token')
    assert.deepEqual(problems[0].candidates, [twins[1], twins[0], ...key === '双胞胎' ? [] : [twins[2]]].map(t => t.address))
  }
})
test('地址前缀匹配多个候选、缺现价', () => {
  const other = { ...dog, priceUsd: null, address: cat.address.slice(0, -1) + 'a' }
  const both = { markets: [cat, other] }
  assert.equal(read('buy 1 SOL of 1ec6…', both).problems[0].code, 'ambiguous_token')
  assert.equal(read('buy 1 SOL of DOG at $2', both).problems[0].code, 'missing_reference')
})
test('美元前缀不能排除同名币，保留字可用 $ 指明币种', () => {
  const options = { markets: [cat, coin(8, '$CAT', 'SOL')] }
  const result = read('sell half of $CAT', options)
  assert.equal(result.order.token, null)
  assert.equal(result.problems[0].code, 'ambiguous_token')
  assert.equal(valid('buy 1 SOL of $SOL', options).token, options.markets[1].address)
})
test('标注按 UTF-16 原文切片，表情不影响后面的下标', () => {
  const text = '量子猫 X 🚀 涨到 1000万 卖一半 within 24h'
  const { spans } = read(text)
  assert.deepEqual(spans.map(s => [s.field, text.slice(s.start, s.end)]), [
    ['token', '量子猫 X 🚀'], ['trigger', '涨到 1000万'], ['side', '卖'], ['amount', '一半'], ['expiry', 'within 24h'],
  ])
})
test('超长输入直接拒绝，边界输入和恶意正则字符', { timeout: 1500 }, () => {
  const huge = ' '.repeat(2_000_000) + '量子猫'
  assert.deepEqual(read(huge, { markets: null }).problems.map(p => p.code), ['too_long'])
  for (const s of [' '.repeat(279) + 'x', '🐱'.repeat(280), '亿'.repeat(280), '1,'.repeat(140), '('.repeat(280)])
    assert.ok(!read(s).problems.some(p => p.code === 'too_long'))
})
