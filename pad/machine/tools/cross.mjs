import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
const result = JSON.parse(await readFile('.cache/checked-card.json','utf8'))
const machines = [{publicKey:result.card.machine}]
if (existsSync('../launch/card.mjs') && existsSync('../launch/node_modules/@solana/kit')) {
  const {checkCard} = await import('../../launch/card.mjs')
  assert.deepEqual(await checkCard(result,machines),{card:true,signature:true,machine:true})
  console.log('launch: verified')
}
if (existsSync('../server/issuance.mjs')) {
  const {checkCard} = await import('../../server/issuance.mjs')
  assert.equal(checkCard(result,machines).signature,result.signature)
  console.log('backend: verified')
}
