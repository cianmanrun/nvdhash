import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { identity } from '../identity.mjs'
import { simulator } from '../tools/simulator.mjs'
import { verify } from '../client/verify.js'
import { tdx } from '../client/cpu.js'
import { authentic, base58 } from '../client/wire.js'

const random = () => randomBytes(32).toString('hex')

// 固定哈希的官方原始样本可独立验证生产 Intel 路径，不能证明本次部署或回答新挑战。
if (process.env.SELORA_INTEL_FIXTURE === '1') test('original Intel-signed SDK fixture and live collateral', async () => {
  const data = await readFile(new URL('../.cache/dstack/dstack-0.6.9/sdk/simulator/attestation.bin',import.meta.url))
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256',data)).toString('hex')
  assert.equal(digest,'555709d537b1bb518f4d4584ec3639c9de96d8383f58542c5868078807babff2')
  const quote = new Uint8Array(data.subarray(4,5014))
  assert.deepEqual(await tdx(quote),quote.subarray(568,632))
  quote[636] ^= 1
  await assert.rejects(tdx(quote))
})

test('production rejects simulator sockets and invalid KMS epochs', async () => {
  await assert.rejects(identity({NODE_ENV:'production',SELORA_SIM_SOCKET:'x'}), /disabled/)
  for (const value of ['-1','1.5','4294967296','']) {
    await assert.rejects(identity({DSTACK_ROOT_EPOCH:value}), /invalid/)
    await assert.rejects(identity({DSTACK_APP_EPOCH:value}), /invalid/)
  }
})

test('signed dstack simulator evidence, key stability and tampering', {
  skip: process.platform !== 'linux' ? 'The SDK simulator requires Linux or WSL.' : false
}, async t => {
  const {env,policy,close} = await simulator()
  t.after(close)
  const a = await identity(env), b = await identity(env)
  assert.equal(a.machine,b.machine)
  assert.equal(a.box,b.box)
  assert.ok(timingSafeEqual(a.seal,b.seal))
  assert.equal(a.privateBox.asymmetricKeyType,'x25519')
  assert.equal(a.seal.length,32)
  const nonce = random(), proof = await a.attest(nonce), msg = randomBytes(64)
  assert.ok(await authentic(a.machine,msg,b.sign(msg)))
  assert.deepEqual(await verify(proof,nonce,policy),{machine:a.machine,box:a.box})
  await assert.rejects(a.attest('00'))
  await assert.rejects(identity({...env,DSTACK_ROOT_EPOCH:'1'}))
  await assert.rejects(identity({...env,DSTACK_APP_EPOCH:'1'}))
  await assert.rejects(verify(proof,nonce))
  await assert.rejects(verify(proof,random(),policy))
  for (const delta of [{appId:random().slice(0,40)},{composeHash:random()},{bootHash:random()},
    {simulatorRoot:random()},{simulatorRoot:undefined},{simulator:false}])
    await assert.rejects(verify(proof,nonce,{...policy,...delta}))
  for (const delta of [{machine:base58(randomBytes(32))},{box:random()},{report_data:random()},
    {request_nonce:random()},{event_log:proof.event_log.slice(1)},{simulator:false}])
    await assert.rejects(verify({...proof,...delta},nonce,policy))
  for (const offset of [168,184,520,568,636,700,1154,1300]) {
    const bytes = Buffer.from(proof.intel_quote,'hex')
    bytes[offset] ^= 1
    await assert.rejects(verify({...proof,intel_quote:bytes.toString('hex')},nonce,policy))
  }
  await assert.rejects(verify({...proof,simulator:false},nonce,{...policy,simulator:false}))
})
