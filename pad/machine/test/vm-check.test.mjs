import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tdx, tdxFailure } from '../client/cpu.js'
import { gpuDevice } from '../client/gpu.js'
import { gpuBundles } from '../vm-gpu.mjs'
import { checkEvidence } from '../tools/vm-check-evidence.mjs'

const probe = Buffer.from(Array.from({length:64},(_,i)=>i))
const nonce = probe.subarray(0,32).toString('hex')
const collect = row => JSON.stringify({result_code:0,evidences:[row]})
async function fixture(name,digest) {
  try {
    const b = await readFile(new URL('../.cache/'+name,import.meta.url))
    assert.equal(createHash('sha256').update(b).digest('hex'),digest)
    return b
  } catch (e) { if (e.code!=='ENOENT') throw e }
}
const intel = await fixture('dstack/dstack-0.6.9/sdk/simulator/attestation.bin',
  '555709d537b1bb518f4d4584ec3639c9de96d8383f58542c5868078807babff2')
const report = await fixture('gpu-attest/hopperAttestationReport.txt',
  '6637193a75d34923cbbf5597741818c60e54db01476560f5815e96932179b1f5')
const cert = await fixture('gpu-attest/hopperCertChain.txt',
  '6aaea7be4a70070c6abdd45cc07184988e7d13c7f2682cb49d049c6f9d232cae')

async function directory(t) {
  const tmp = await mkdtempDisposable(join(import.meta.dirname,'vm-check-'))
  t.after(()=>tmp.remove())
  return tmp.path
}

test('probe refuses missing and malformed input without echoing it',async t=>{
  const dir = await directory(t)
  await writeFile(join(dir,'gpu.json'),'private-test-marker')
  await writeFile(join(dir,'quote.hex'),'ab'.repeat(65537))
  const {ok,lines} = await checkEvidence(dir), stdout = lines.join('\n')
  assert.equal(ok,false)
  for (const name of ['quote.hex','cc.txt','devtools.txt','gpu.json']) assert.ok(stdout.includes('FAIL '+name))
  assert.doesNotMatch(stdout,/private-test-marker|abababab/)
  for (const key of ['TCB','vmHash','ueid','driver','vbios']) assert.ok(stdout.includes(key+'=unknown'))
})

test('Intel fixture reaches collateral offline, preserves failures and hides unverified values',
  {skip:!intel},async t=>{
    const dir = await directory(t), q = intel.subarray(4,5014)
    const blocked = t.mock.method(globalThis,'fetch',async ()=>{throw Error('private-network-error')})
    for (const [offset,stage] of [[0,'quote v4 structure'],[168,'TD or QE debug flags'],[818,'TD or QE debug flags'],
      [636,'quote signature'],[700,'attestation key binding'],[1154,'QE signature']]) {
      const copy = Uint8Array.from(q)
      copy[offset] ^= offset===818?2:1
      await assert.rejects(tdx(copy),e=>{
        assert.equal(e.message,'Invalid platform evidence.')
        assert.equal(JSON.stringify(e),'{}')
        assert.equal(tdxFailure(e).stage,stage)
        return true
      })
    }
    assert.equal(blocked.mock.callCount(),0)
    await writeFile(join(dir,'quote.hex'),q.toString('hex')+'\n')
    const {ok,lines} = await checkEvidence(dir)
    assert.equal(ok,false)
    assert.ok(blocked.mock.callCount()>0)
    for (const line of ['FAIL TDX probe report_data','FAIL TDX PCCS download','TCB=unknown','vmHash=unknown'])
      assert.ok(lines.includes(line),line)
    assert.doesNotMatch(lines.join('\n'),/private-network-error/)
    const copy = Buffer.from(q)
    probe.copy(copy,568)
    await writeFile(join(dir,'quote.hex'),copy.toString('hex')+'\n')
    const changed = await checkEvidence(dir)
    assert.ok(changed.lines.includes('PASS TDX probe report_data'))
    assert.ok(changed.lines.includes('FAIL TDX quote signature'))
    assert.ok(changed.lines.includes('vmHash=unknown'))
  })

test('probe checks CC and DevTools independently of the signed GPU evidence',async t=>{
  const dir = await directory(t)
  await writeFile(join(dir,'gpu.json'),collect({arch:'HOPPER',nonce}))
  for (const [cc,dev,expected] of [['ON','OFF','PASS'],['OFF','OFF','FAIL'],['ON','ON','FAIL']]) {
    await writeFile(join(dir,'cc.txt'),'CC status: '+cc+'\n')
    await writeFile(join(dir,'devtools.txt'),'DevTools Mode: '+dev+'\n')
    const {ok,lines} = await checkEvidence(dir)
    assert.equal(ok,false)
    assert.ok(lines.some(line=>line.startsWith(expected+' CC ON and DevTools OFF (unsigned')))
    assert.ok(lines.includes('FAIL NVIDIA device certificate chain'))
  }
})

test('official GH100 evidence cannot be replayed or relabeled as the probe challenge',
  {skip:!cert || !report},async t=>{
    const dir = await directory(t), data = Buffer.from(report.toString().trim(),'hex')
    const row = {arch:'HOPPER',nonce:data.subarray(4,36).toString('hex'),
      evidence:data.toString('base64'),certificate:cert.toString('base64')}
    const device = await gpuDevice(gpuBundles(collect(row)),row.nonce)
    assert.equal(device.driver,'580.159.03')
    assert.equal(device.vbios,'96.00.74.00.20')
    const changed = Buffer.from(data)
    probe.copy(changed,4,0,32)
    for (const [delta,reason] of [[{},'probe nonce mismatch'],[{nonce},'SPDM request or nonce mismatch'],
      [{nonce,evidence:changed.toString('base64')},'SPDM signature']]) {
      await writeFile(join(dir,'gpu.json'),collect({...row,...delta}))
      const {ok,lines} = await checkEvidence(dir)
      assert.equal(ok,false)
      assert.ok(lines.includes('FAIL NVIDIA '+reason))
      assert.ok(lines.includes('ueid=unknown'))
      assert.ok(!lines.join('\n').includes(device.ueid))
    }
  })
