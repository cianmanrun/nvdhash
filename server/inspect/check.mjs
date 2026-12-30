import test from 'node:test'
import assert from 'node:assert/strict'
import './chain.test.mjs'
import './history.test.mjs'
import './inspect.test.mjs'
import '../../app/js/agent/agent.test.mjs'
import '../../app/js/agent/encrypted.test.mjs'
import '../../app/js/agent/eval/grade.test.mjs'
import { replay } from '../../app/js/agent/eval/run.js'
import { live } from './live.mjs'
import { sales } from './sales.mjs'

test('40 bilingual cases and 16 forced injection attempts', async () => assert.ok(await replay()))
if (!process.argv.includes('--offline')) test('five public mainnet inspections', async () => {
  const save = process.argv.includes('--save')
  const report = await live(save)
  if (process.argv.includes('--sales')) await sales(save, report)
})
