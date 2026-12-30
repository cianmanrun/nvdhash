import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {reference} from './boot-config.mjs'

const fixture=name=>readFileSync(new URL('fixtures/'+name,import.meta.url))
const cpu=JSON.parse(fixture('prod9-reference.json'))
const raw=fixture('app-compose-selora-cpu-1.v2.json')
const digest='b5c5c88bc45d89ae20c014fe1f72888cfa44d1e11ba13b0ece39ce4e57ae5973'
const app='ad9280fe239c32709cc851b1745642615d0265f9'
const instance='9a9280c721db8d02992cf0956a1c31ef29eed4e6'
const expected='fd12c1e547a3572c6f2321fb328582cac4b7ca11855204df42f60ea437b60437'
const hash=regs=>createHash('sha256').update(Buffer.from(Object.values(regs).join(''),'hex')).digest('hex')

test('dstack 0.6.9 reference and manifest v3 reproduce the first CPU boot hash',()=>{
  assert.deepEqual([cpu.profile],JSON.parse(fixture('prod9-vm.json')))
  const regs=reference(cpu,raw,digest,app,instance)
  assert.deepEqual(Object.keys(regs),['MRTD','MRCONFIGID','MROWNER','MROWNERCONFIG','RTMR0','RTMR1','RTMR2'])
  assert.equal(hash(regs),expected)
  assert.notEqual(hash(reference(cpu,raw,digest,'a'.repeat(40),instance)),expected)
  assert.notEqual(hash(reference(cpu,raw,digest,app,'1'.repeat(40))),expected)
})

test('reject unapproved manifest, malformed IDs, image, machine size and missing registers',()=>{
  assert.throws(()=>reference(cpu,raw+'\n',digest,app,instance))
  assert.throws(()=>reference(cpu,raw,digest,app,undefined))
  assert.throws(()=>reference(cpu,raw,digest,app.toUpperCase(),instance))
  for(const change of [
    {os_image_hash:'0'.repeat(64)},{profile:{...cpu.profile,memory_size:13*2**30}},
    {profile:{cpu_count:4,memory_size:8*2**30}},{mrs:{...cpu.mrs,rtmr0:'0'.repeat(96)}}
  ]) assert.throws(()=>reference({...cpu,...change},raw,digest,app,instance))
})
