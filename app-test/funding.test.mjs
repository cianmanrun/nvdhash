import assert from 'node:assert/strict'
import test from 'node:test'
import {checkFunding} from '../app/js/flow/core.js'

test('funding check reads the connected account and handles exact, low and invalid balances', async t => {
  const owner = '1'.repeat(32)
  let lamports='38419525'
  const f=t.mock.method(globalThis,'fetch',async (path,opts)=>{
    assert.equal(path,'/api/balance/'+owner)
    assert.equal(opts.cache,'no-store')
    assert.equal(opts.method,undefined)
    return Response.json({lamports})
  })
  await assert.rejects(checkFunding('bad',1n))
  await assert.rejects(checkFunding(owner,0n))
  assert.equal(f.mock.calls.length,0)
  await checkFunding(owner,38419525n)
  await assert.rejects(checkFunding(owner,38419526n),{code:'balance',required:38419526n,available:38419525n})
  lamports='0'
  await assert.rejects(checkFunding(owner,1n),{code:'balance',available:0n})
  for(lamports of ['-1','1.5','999e5',9007199254740992,null]) await assert.rejects(checkFunding(owner,1n),{code:'other'})
  lamports='9007199254740993'
  await checkFunding(owner,9007199254740993n)
  await assert.rejects(checkFunding(owner,9007199254740994n),{code:'balance'})
})
