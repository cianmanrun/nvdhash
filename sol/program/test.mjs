import {compile} from './build.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {fixture,stats,bad,eventsByType,substitutions} from './testlib.mjs'
import {testSameSide} from '../client/split-test.mjs'
import {market,production} from './market.mjs'
import {benchmark} from './bench.mjs'
import {proofChecks,rules} from './rules.mjs'
import {real} from './real.mjs'

const start=performance.now()
const build=await compile()
console.log('SBPF v3',build)
testSameSide()
await proofChecks()
await rules()
const bench=await benchmark()
console.log('Mollusk',bench)
const f=await fixture(true,true,production,'USELESS')
let flow
try{flow=await real(f)}finally{await f.stop()}
console.log('WASM',flow)
const markets=[]
for(const pair of [['USELESS','TWO'],['CATE','2027'],['SIMBO','WATER']]){
  const rows=await Promise.all(pair.map(market))
  markets.push(...rows.flat())
  console.log(pair.join(' / '),rows.flat().map(x=>x.combined.cu))
}
const groups={}
for(const x of stats){
  const key=(x.real?'release/':'local/')+x.label
  const g=groups[key]??={cu:[],accounts:x.accounts,data:x.data,bytes:x.bytes}
  g.cu.push(x.cu)
  g.bytes=Math.max(g.bytes,x.bytes)
}
for(const g of Object.values(groups)){
  const x=g.cu
  g.min=Math.min(...x)
  g.avg=Math.round(x.reduce((a,b)=>a+b,0)/x.length)
  g.max=Math.max(...x)
  g.n=x.length
  delete g.cu
}
const slots={}
for(const [name,i,err] of substitutions){
  assert(err!=='accepted'&&err!=='Invalid transaction'&&!err.includes('ProgramFailedToComplete'))
  ;(slots[name]??=new Set()).add(i)
}
for(const [name,n] of Object.entries({init:6,register:12,deposit:8,lock:12,begin0:3,begin1:2,query:2,
  buy:30,sell:30,exit:12,exit_token:18,meter_open:12,meter_close0:8,meter_close2049:8,meter_close4096:8,meter_refund:8,append1:3,
  pin:4,unpin:2,admin:2,close_session:2})){
  assert.equal(slots[name].size,n,name)
}
for(const [,e] of bad)assert(!/ProgramFailedToComplete|ComputationalBudgetExceeded|Invalid transaction/.test(e),e)
assert.equal(Object.keys(eventsByType).length,8)
const result={build,flow,bench,markets,groups,eventsByType,
  rejects:{rules:bad.length,accounts:substitutions.length,total:bad.length+substitutions.length},
  ms:Math.round(performance.now()-start),bad,substitutions}
writeFileSync('results.json',JSON.stringify(result,null,2)+'\n')
console.log('OK',result.rejects,result.ms+' ms')
