import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {native,program,openssl} from './build.mjs'
import {hex,review,hash} from './collateral.mjs'
import {bytes,kit,signed,client,decode,ID} from './client.mjs'
import {lookup,checkBirth} from './lookup.mjs'
import f from './fixtures/real-quote-1.json' with {type:'json'}
import rpc from './research/mainnet-features.json' with {type:'json'}

const snap=await review(f)
const features=rpc.response.result.value
const {seen,reviewed,until}=snap, rate=Number(Buffer.from(features.at(-1).data[0],'base64').readBigUInt64LE())
assert.deepEqual(features.slice(0,4).map(x=>Number(Buffer.from(x.data[0],'base64').readBigUInt64LE(1))),
  [345600000,476496000,447120000,479520000])
const [payer,sponsor,...keys]=await Promise.all(Array.from({length:5},()=>kit.generateKeyPairSigner()))
const quorum=keys.slice(0,2)
writeFileSync('.cache/witness.bin',Buffer.concat(keys.map(k=>bytes(k.address))))
native()
const elf=program()
const c=await client(payer,f,snap)
const publisher=await client(sponsor,f,snap)
const vm=spawn(resolve('target/debug/attest-vm.exe'),[],{stdio:['pipe','pipe','inherit'],windowsHide:true,
  env:{...process.env,PATH:openssl+';'+process.env.PATH,RAYON_NUM_THREADS:'2'}})
const reader=createInterface({input:vm.stdout})[Symbol.asyncIterator]()
async function call(req){
  vm.stdin.write(JSON.stringify(req)+'\n')
  const {done,value}=await reader.next()
  if(done) throw Error('LiteSVM exited')
  return JSON.parse(value)
}
const get=async get=>(await call({get})).account
const rent=async rent=>(await call({rent})).rent
const good=[],cases=[],report={program:ID,elf:elf.length,elfSha256:hash(elf).toString('hex'),rate,
  testPublicKeys:{sponsor:sponsor.address,submitter:payer.address,witnesses:keys.map(x=>x.address)},
  snapshot:snap.summary,success:good,tests:cases}
let time=reviewed,track=good
async function send(name,ix,signers=[],expected,feePayer=payer){
  const {blockhash}=await call({time})
  const wire=await signed(blockhash,feePayer,ix,signers)
  const {error,logs,cu,fee,debit}=await call({tx:wire.toString('base64')})
  const ticks=logs.map(s=>s.match(/Program consumption: (\d+) units remaining/)?.[1]).filter(Boolean).map(Number)
  const row={name,bytes:wire.length,cu,fee,rent:debit-fee}
  if(ticks.length===2) row.metered=ticks[0]-ticks[1]-100
  if(error) row.error=error
  track.push(row)
  if(process.argv.includes('--trace')) console.log(row,logs)
  if(expected===undefined?error:!(error && expected.test(error)))
    throw Error(name+' expected '+(expected??'success')+' got '+JSON.stringify(row)+'\n'+logs.join('\n'))
  return row
}
const err=n=>new RegExp('Custom\\('+n+'\\)')
const failed=async(name,run)=>{
  const tx=[]
  const saved=time
  await call({fork:true})
  track=tx
  await run()
  assert(tx.some(r=>r.error),name)
  cases.push({name,tx})
  await call({restore:true})
  time=saved
  track=good
}
const stageTest=async(name,point,expect,mutate=()=>{},clock=reviewed+61)=>{
  await failed(name,async()=>{
    const input=structuredClone(f)
    mutate(input)
    const trial=await client(payer,input,snap)
    const at=trial.plan.findIndex(([label])=>label===point)
    assert(at>=0)
    for(const [label,ix] of trial.plan.slice(0,at)) await send(label,ix)
    time=clock
    await send(name,trial.plan[at][1],[],expect)
    const saved=await get(trial.record)
    assert.deepEqual(saved,original)
    await send('退暂存',trial.abort)
    assert.equal(await get(trial.stage),null)
  })
}
function flip(i){
  return input=>{
    const q=hex(input.proof.intel_quote)
    q[i]^=1
    input.proof.intel_quote=q.toString('hex')
  }
}
const precompile=/^InstructionError\(0, Custom\(2\)\)$/
let original=null
try {
  await call({program:ID,payer:payer.address,sponsor:sponsor.address,rate,time})
  const deposit=(await rent(36))+(await rent(elf.length+45))
  assert.equal(deposit,(elf.length+337)*rate)
  report.deployment={deposit,buffer:await rent(elf.length+37)}
  await failed('未授权见证',async()=>{
    const outsider=await kit.generateKeyPairSigner(),members=[outsider,keys[0]]
    await send('未授权见证',c.publish(members),members,err(15))
    assert.equal(await get(c.receipt),null)
  })
  await failed('Intel 材料到期',async()=>{
    time=until
    await send('过期材料',c.publish(quorum),quorum,err(12))
    assert.equal(await get(c.receipt),null)
  })
  await failed('见证方延长 Intel 有效期',async()=>{
    const body=Buffer.from(snap.body)
    body.writeBigInt64LE(BigInt(until+1),137)
    await send('超长有效期',c.publish(quorum,body),quorum)
    time=reviewed+61
    for(const step of c.plan.slice(0,-1)) await send(...step)
    await send('超过 Intel 签名上限',c.plan.at(-1)[1],[],err(19))
    assert.equal(await get(c.record),null)
    await send('退暂存',c.abort)
  })
  await send('见证',publisher.publish(quorum),quorum,undefined,sponsor)
  await failed('相同 QE 身份不能推翻快照',()=>send('同版本',c.newer,[],err(17)))
  await failed('篡改 Intel 签名的 QE Identity',async()=>{
    for(const step of c.plan.slice(0,-1)) await send(...step)
    const [r1,reg]=c.plan.at(-1)[1],data=Buffer.from(r1.data)
    data[113+30]^=1
    time=reviewed+61
    await send('无效 Intel 签名',[{...r1,data},reg],[],precompile)
    assert.equal(await get(c.record),null)
    await send('退暂存',c.abort)
  })
  await stageTest('未过异议期','登记',err(14),undefined,reviewed+59)
  await stageTest('TD 调试位','QE',err(31),flip(168))
  await stageTest('尾部非零','QE',err(30),flip(5009))
  await stageTest('quote 正文改一字节','Quote',precompile,flip(40))
  await stageTest('QE 签名改一字节','QE',precompile,flip(1154))
  await stageTest('证书更改','QE',err(32),flip(1410))
  await stageTest('AK 绑定更改','QE',err(34),flip(1220))
  await stageTest('替换公钥','Quote',err(36),x=>{x.proof.machine=keys[1].address})
  await stageTest('替换 nonce','Quote',err(36),x=>{x.proof.request_nonce='00'.repeat(32)})
  await stageTest('替换 box','Quote',err(36),x=>{x.proof.box='00'.repeat(32)})
  await stageTest('事件少一条','登记',err(40),x=>x.proof.event_log.shift())
  await stageTest('compose 不匹配','登记',err(41),x=>{x.proof.event_log[2].event_payload='00'.repeat(32)})
  await stageTest('App ID 不匹配','登记',err(41),x=>{x.proof.event_log[1].event_payload='00'.repeat(20)})
  await stageTest('快照超时','登记',err(13),undefined,seen+600)
  await stageTest('登记前材料到期','登记',err(12),undefined,until)
  await failed('预编译与暂存不一致',async()=>{
    const other=structuredClone(f)
    flip(40)(other)
    const trial=await client(payer,other,snap)
    const n=trial.plan.findIndex(([name])=>name==='Quote')
    for(const [label,ix] of trial.plan.slice(0,n)) await send(label,ix)
    await send('独立有效的另一消息',c.plan[n][1],[],err(21))
    await send('退暂存',c.abort)
  })
  await failed('跳过分片',async()=>{
    await send(...c.plan[0])
    await send('乱序',c.plan[2][1],[],err(6))
    await send('退暂存',c.abort)
  })
  await failed('第三方不能关闭暂存',async()=>{
    await send(...c.plan[0])
    const [abort]=c.abort
    const accounts=[{address:sponsor.address,role:3},abort.accounts[1]]
    await send('非提交人退款',[{...abort,accounts}],[],err(1),sponsor)
    await send('退暂存',c.abort)
    assert.equal(await get(c.stage),null)
  })
  await failed('预编译指令偏移表',async()=>{
    const n=c.plan.findIndex(([name])=>name==='QE')
    for(const step of c.plan.slice(0,n)) await send(...step)
    const [r1,qe]=c.plan[n][1],data=Buffer.from(r1.data)
    data.writeUInt16LE(0,4)
    await send('非规范索引',[{...r1,data},qe],[],err(20))
  })
  await failed('最后一步前冻结',async()=>{
    for(const step of c.plan.slice(0,-1)) await send(...step)
    await send('异议',c.dispute(keys[2],hash('local dissent')),[keys[2]])
    time=reviewed+61
    await send('冻结后登记',c.plan.at(-1)[1],[],err(11))
    assert.equal(await get(c.record),null)
    await send('退暂存',c.abort)
  })
  time=reviewed+61
  for(const step of c.plan) await send(...step)
  assert.equal(await get(c.stage),null)
  original=await get(c.record)
  assert.equal(original.owner,ID)
  const rec=decode(Buffer.from(original.data,'base64'))
  assert.deepEqual(rec,{machine:f.proof.machine,composeHash:f.policy.composeHash,appId:f.policy.appId,
    bootHash:f.policy.bootHash,verifiedAt:time,snapshot:c.receipt,quoteSha256:hash(hex(f.proof.intel_quote)).toString('hex'),
    nextUpdate:until,nonce:f.nonce})
  const intel=await get(c.receipt)
  assert.equal(intel.owner,ID)
  assert.equal(original.lamports,await rent(229))
  assert.equal(intel.lamports,await rent(279))
  report.record={address:c.record,...rec}
  const status=async t=>(await lookup(get,rec.machine,f.policy,t)).state
  assert.equal(await status(time),'registered')
  assert.equal(await status(time-1),'early')
  assert.equal(await status(until),'expired')
  assert.equal((await lookup(get,keys[0].address,f.policy,time)).state,'missing')
  await assert.rejects(lookup(get,rec.machine,{...f.policy,bootHash:'00'.repeat(32)},time),/policy/)
  await assert.rejects(lookup(async()=>({...original,owner:keys[2].address}),rec.machine,f.policy,time),/owner/)
  const bad={v:1,commitment:'ab'.repeat(32),params:'1',owner:payer.address,machine:rec.machine,
    at:time,signature:Buffer.alloc(64).toString('base64')}
  assert.equal((await checkBirth(get,bad,f.policy,time)).state,'invalid-signature')
  assert.equal(good.filter(r=>r.metered).length,2)
  assert.equal(good.length,10)
  assert.equal(good[1].rent,await rent(5210))
  assert(good.every(r=>r.bytes<=1232 && r.cu<=400000))
  report.total=Object.fromEntries(['bytes','cu','fee','rent'].map(k=>[k,good.reduce((sum,r)=>sum+r[k],0)]))
  assert.equal(report.total.rent,original.lamports+intel.lamports)
  assert.equal(report.total.fee,(good.length+5)*5000)
  console.table(good)
  console.log(report.deployment,report.total,c.record,elf.length)
  await stageTest('重复登记','登记',err(2))
  await failed('公开提交较新 Intel 签名',async()=>{
    // 单独造一个声称使用昨日身份的旧快照。异议使用真实的本日 Intel 签名。
    const old=structuredClone(f)
    old.nonce='ab'.repeat(32)
    const prior=await client(payer,old,snap)
    const body=Buffer.from(snap.body)
    hex(old.nonce).copy(body,153)
    body.write('2026-12-28T00:04:02Z',185)
    await send('测试旧快照',prior.publish(quorum,body),quorum)
    await send('新版 QE 异议',prior.newer)
    assert.equal(Buffer.from((await get(prior.receipt)).data,'base64')[1],9)
    await send('已冻结',prior.newer,[],err(11))
  })
  await failed('未授权冻结',async()=>{
    const outsider=await kit.generateKeyPairSigner()
    await send('非见证',c.dispute(outsider,hash('evidence')),[outsider],err(15))
  })
  await failed('登记后异议阻止再次使用',async()=>{
    await send('异议',c.dispute(keys[2],hash('local dissent')),[keys[2]])
    assert.equal(Buffer.from((await get(c.receipt)).data,'base64')[1],8)
    assert.equal(await status(time),'disputed')
    const n=c.plan.findIndex(([name])=>name==='QE')
    for(const step of c.plan.slice(0,n)) await send(...step)
    await send('已冻结',c.plan[n][1],[],err(11))
    await send('退暂存',c.abort)
    assert.deepEqual(await get(c.record),original)
  })
  assert.equal(await status(time),'registered')
  report.lookup=['registered','early','expired','missing','policy','owner','invalid-signature','disputed']
  console.table(cases.map(({name,tx})=>({...tx.find(r=>r.error),name})))
  writeFileSync('results.json',JSON.stringify(report,null,2)+'\n')
  console.log('PASS',cases.length)
} finally { vm.stdin.end() }
