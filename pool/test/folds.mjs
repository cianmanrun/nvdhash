import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {decodeErrorResult,hexToBytes,toHex} from 'viem'
import {c} from './common.mjs'

// Rust's deterministic sample carries no wallet input. Use its actual pruned offsets.
export async function checkFolds(vm,audit){
  const {sections}=JSON.parse(readFileSync('.tmp/params.json'))
  const offsets=Object.fromEntries(sections)
  const wire=readFileSync('.tmp/wire.bin')
  async function run(data,value=0n,test=false){
    const r=await vm.evm.runCode({code:hexToBytes(test?c.Fault.code:c.Verify.code),
      data,gasLimit:30000000n,value})
    if(!r.exceptionError){
      assert.equal(BigInt(toHex(r.returnValue)),1n)
      return 0
    }
    assert.equal(r.exceptionError.error,'revert')
    const err=decodeErrorResult({abi:c.Verify.abi,data:toHex(r.returnValue)})
    assert.equal(err.errorName,'Invalid')
    return Number(err.args[0])
  }
  assert.equal(await run(wire),0)
  assert.equal(await run(wire,0n,true),0)
  const reject=async(label,data,steps,value=0n)=>{
    const step=await run(data,value,value!==0n)
    assert(steps.includes(step),label+' step='+step)
    audit.rejected[label]='Verify.Invalid('+step+')'
  }
  const flip=i=>{const b=Buffer.from(wire);b[i]^=1;return b}
  for(let j=0;j<2;j++){
    const row=offsets['friRows'+j],path=offsets['friPath'+j],name='FRI 第'+(j+1)+'轮'
    assert.equal(path-row,35*200)
    const steps=[8,20+j]
    await reject(name+'重建开值',wire,steps,BigInt(j+1))
    await reject(name+'兄弟扩域值',flip(row+16),steps)
    const b=Buffer.from(wire)
    b.set(wire.subarray(row+24,row+48),row)
    b.set(wire.subarray(row,row+24),row+24)
    assert(!b.equals(wire))
    await reject(name+'兄弟次序',b,steps)
    await reject(name+'开值行盐',flip(row+168),steps)
    await reject(name+'路径摘要',flip(path),[20+j])
  }
  await reject('FRI 末多项式系数',flip(offsets.final+63*24+16),[4,8,10,11,12,20,21,31])
  const noncanonical=Buffer.from(wire)
  noncanonical.writeBigUInt64LE(0xffffffff00000001n,offsets.friRows0+16)
  await reject('FRI 非规范第三分量',noncanonical,[2])
  audit.checks.push('Rust 固定编码往返，正式验证器与仅本地开值故障测试对照均接受原件')
}
