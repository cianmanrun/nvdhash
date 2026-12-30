import assert from 'node:assert/strict'
import {getBase58Decoder,generateKeyPairSigner} from '@solana/kit'
import {getPoolConfigDecoder,getPoolConfigEncoder} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {verify,versionMemo} from '../launch.mjs'
import {MEMO} from '../common.mjs'
import {memo} from '../card.mjs'
import {events} from '../events.mjs'
import {certify,settings,machines} from './util.mjs'

// 以真实 VM 交易与账户为基准，每个反例只改 RPC 返回的一处。VM 状态不变。
export async function rejectCases(mint,card,x,rpc) {
  const opts={settings,machines,transaction:x}
  const failures={}
  async function reject(key,{mutate,record=x,field=key}={}) {
    const view=async(method,args)=>{
      const result=await rpc(method,args)
      if (mutate && method==='getMultipleAccounts') {
        const i=field==='config'?2:0, a=result.value[i]
        const bytes=Buffer.from(a.data[0],'base64')
        mutate(bytes)
        a.data=[bytes.toString('base64'),'base64']
      }
      return result
    }
    const r=await verify(mint,view,{...opts,transaction:record})
    assert.equal(r.ok,false,key)
    assert.equal(r.checks[field],false,key)
    failures[key]=Object.keys(r.checks).filter(k=>!r.checks[k])
  }
  await reject('supply',{mutate:b=>b.writeBigUInt64LE(b.readBigUInt64LE(36)+1000000n,36)})
  await reject('oneBaseUnit',{field:'supply',mutate:b=>b.writeBigUInt64LE(b.readBigUInt64LE(36)+1n,36)})
  await reject('config',{mutate:b=>{
    const c=getPoolConfigDecoder().decode(b)
    c.creatorTradingFeePercentage--
    b.set(getPoolConfigEncoder().encode(c))
  }})
  for (const [key,byte] of [['mintAuthority',0],['freezeAuthority',46],['decimals',44]])
    await reject(key,{mutate:b=>{b[byte]++}})
  function replace(c) {
    const record=structuredClone(x), m=record.transaction.message
    m.instructions.find(i=>m.accountKeys[i.programIdIndex]===MEMO).data=getBase58Decoder().decode(memo(c).data)
    return record
  }
  const bad=Buffer.from(card.signature,'base64')
  bad[0]^=1
  await reject('signature',{record:replace({...card,signature:bad.toString('base64')})})
  const other=await certify(card.params,card.params+'fullv1',await generateKeyPairSigner())
  await reject('machine',{record:replace(other)})
  assert.deepEqual(failures.machine,['machine'])
  const failed={...x,meta:{...x.meta,err:{InstructionError:[0,'Custom']}}}
  await reject('failedTx',{record:failed,field:'birth'})
  assert.equal(events(failed,opts).length,0)
  const changed=await certify(BigInt(card.params)+1n,'changed')
  await assert.rejects(versionMemo(changed,{mint,rpc,...opts}),/original owner/)
  await assert.rejects(versionMemo(card,{mint,rpc,...opts}),/new commitment/)
  return failures
}
