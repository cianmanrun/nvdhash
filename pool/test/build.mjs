import {readFileSync,writeFileSync,copyFileSync,existsSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import solc from 'solc'
import {createHash} from 'node:crypto'
import {airCode} from '../air-code.mjs'

const read=p=>readFileSync(p,'utf8')
const p=JSON.parse(read('.tmp/params.json'))
const vals={N:p.air.height,W:p.width,K:p.chunks,Q:p.queries,R:p.rounds,H:p.log+Math.log2(p.blowup),
  PUB:p.air.publicCount,END:p.end,S:p.seeds[0],C:p.seeds[1],F:p.seeds[2],POW:p.pow,GLDE:p.gLde,GQ:p.gQ,G:p.g,G8:p.g8,
  DISTINCT:'if(raw32(160)==raw32(192))revert Invalid(9);',AIR:airCode(p.air)}
const src=read('Verify.sol.in').replace(/@(\w+)@/g,(_,k)=>vals[k]??assert.fail(k))
writeFileSync('Verify.sol',src)
copyFileSync('target/wasm32-unknown-unknown/release/selora_lab.wasm','client/prover.wasm')
const files=['Tree.sol','Vect.sol','Verify.sol','SeloraPool.sol','test/Local.sol','test/Batch.sol'].filter(existsSync)
const settings={viaIR:true,optimizer:{enabled:true,runs:1},evmVersion:'cancun',
  outputSelection:{'*':{'*':['abi','storageLayout','evm.bytecode.object','evm.deployedBytecode.object']}}}
const sources=Object.fromEntries(files.map(f=>[f,{content:read(f)}]))
// The queried value is reconstructed, never present on the wire. Only the local
// test build can inject a one-bit fault into that value at either round.
const tap='digests[i]=friLeaf(row,pos,ptr,s.y[i]);'
assert(src.includes(tap))
sources['test/Fault.sol']={content:src.replace('contract Verify {','contract Fault {')
  .replace('external returns(bytes memory)','external payable returns(bytes memory)')
  .replace('function folds(State memory s,uint ptr) internal pure','function folds(State memory s,uint ptr) internal view')
  .replace(tap,'if(msg.value==j+1&&i==0)s.y[i]^=1; '+tap)}
const input=JSON.stringify({language:'Solidity',sources,settings})
const key=createHash('sha256').update(solc.version()).update(input).digest('hex')
const cache='.tmp/solc-'+key+'.json'
const result=existsSync(cache)?JSON.parse(read(cache)):JSON.parse(solc.compile(input))
for(const e of result.errors??[])if(e.severity==='error')throw Error(e.formattedMessage)
if(!existsSync(cache))writeFileSync(cache,JSON.stringify(result))
const contracts={}
for(const group of Object.values(result.contracts))for(const [k,c] of Object.entries(group))
  contracts[k]={abi:c.abi,init:'0x'+c.evm.bytecode.object,code:'0x'+c.evm.deployedBytecode.object}
const sizes=Object.fromEntries(['SeloraPool','Verify'].map(k=>[k,contracts[k].code.length/2-1]))
const bound=h=>Array.from({length:h-1},(_,i)=>Math.min(p.queries,2**(i+1))).reduce((s,x)=>s+x,2-p.queries)
assert.deepEqual([p.extension,p.blowup,p.arity,p.rounds,p.queries,p.pow,p.end,p.security.batched],[3,32,8,2,35,17,64,147])
const rows=8*p.queries*(p.width+8+(p.extension+8)*(1+p.chunks)+(p.extension*(p.arity-1)+4)*p.rounds)
const paths=3*bound(vals.H)+Array.from({length:p.rounds},(_,j)=>bound(vals.H-3*(j+1))).reduce((x,y)=>x+y)
const maxBytes=Object.fromEntries(p.sections).inputRows0+rows+32*paths
const maxTrade=1316+32*Math.ceil((maxBytes-328)/32)
const active=JSON.parse(read('参数.json')).filter(x=>x.active)
assert.equal(active.length,1)
assert.equal(active[0].bytes,maxTrade)
assert.equal(active[0].bits,p.security.proven)
console.log({maxBytes,maxTrade,sizes})
assert(maxBytes===116320&&maxTrade<=118000&&p.security.proven>=100&&Object.values(sizes).every(x=>x<=24576))
const layout=Object.fromEntries(result.contracts['SeloraPool.sol'].SeloraPool.storageLayout.storage.map(x=>[x.label,BigInt(x.slot).toString()]))
const metrics={solc:solc.version(),sizes,maxBytes,maxTrade,extension:p.extension,blowup:p.blowup,arity:p.arity,queries:p.queries,pow:p.pow,rounds:p.rounds,rows:vals.N,width:vals.W,security:p.security}
writeFileSync('.tmp/build.json',JSON.stringify({contracts,metrics,layout}))
writeFileSync('client/abi.mjs','export const abi='+JSON.stringify(contracts.SeloraPool.abi)+'\n')
console.log(metrics)
