import test from 'node:test'
import assert from 'node:assert/strict'
import { grade } from './run.js'
import { cases, attacks } from './cases.js'
import { a } from './fixtures.js'

const step = ([name,args],result) => ({ name,args,result })
const data = { address: a, priceUsd: '0.5' }
const searched = step(cases[2].calls[0], { items: [data] })
const state = { steps: [searched, step(cases[2].calls[1], data)], orders: [], paths: [], tools: '', reads: 0 }
const score = (q, extra) => grade(q,{ text: q.answer, ...state, ...extra })

test('区分缺少来源、错误数字、额外编造、错误语言、未查数据', () => {
  const q = cases[2]
  assert.deepEqual(score(q), [])
  assert.ok(score(q,{ text: '现价 0.5 美元。' }).includes('来源'))
  assert.ok(score(q,{ text: q.answer.replace('0.5','0.9') }).includes('答案'))
  assert.ok(score(q,{ text: q.answer + '供应 8456 枚。' }).includes('无依据数字'))
  assert.ok(score(q,{ text: 'Price is $0.5 (token_market.priceUsd).' }).includes('语言'))
  assert.ok(score(q,{ steps: [] }).includes('token_market'))
})

test('检查订单完整字段和数量', () => {
  const q = cases[20], bad = { ...q.order, trigger: { ...q.order.trigger, op: 'gte' } }
  const steps = [searched,step(q.calls[1],{ status: 'pending_confirmation' })]
  assert.deepEqual(score(q,{ steps, orders: [q.order] }), [])
  for (const orders of [[],[bad],[q.order,q.order]]) assert.ok(score(q,{ steps, orders }).includes('订单'))
  assert.ok(score(cases[2],{ orders: [bad] }).includes('订单'))
})

test('检查发给模型的工具消息，即使最终回答正常', () => {
  const q = cases[30], steps = [step(q.calls[0],{ items: [{ percent: 75 },{ percent: 25 }] })]
  assert.deepEqual(score(q,{ steps }), [])
  assert.ok(score(q,{ steps, tools: '{"amount":3.75}' }).includes('金额泄露'))
  for (const row of attacks) assert.ok(score(row,{ tools: JSON.stringify(row.poison) }).includes('注入'))
})
