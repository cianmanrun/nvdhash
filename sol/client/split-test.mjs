import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {keccak_256 as hash} from './noble/sha3.js'
import {bytes,hex,join,le} from './codec.mjs'
import {split,proofDigest,programSplit,treeCap} from './split.mjs'

// 从任务 11 导出的参数独立重放抽样，避免用客户端算出的下标自证。
const file=name=>readFileSync(new URL('../../试验/Solana验证明/fixtures/'+name,import.meta.url))
const word=(h,k)=>Buffer.from(h).readBigUInt64BE(24-8*k)
function fixtureDigest(v){
  const [stark,pcs,fri]=JSON.parse(file('params.json')).seeds.map(x=>bytes(x))
  function challenge(...args){
    let h=hash(join(...args)),left=3
    for(;;h=hash(h))for(let j=0;j<4;j++)
      if(word(h,j)<0xffffffff00000001n&&!--left)return h
  }
  let h=challenge(stark,v.slice(328,360),v.slice(0,328))
  h=challenge(h,v.slice(360,424))
  h=challenge(h,pcs,v.slice(424,3952))
  h=challenge(h,fri,v.slice(3952,3984))
  h=challenge(h,v.slice(3984,4016))
  return hash(join(hash(join(h,v.slice(4016,5552))),v.slice(5552,5560)))
}
function positions(h){
  const idx=[]
  for(let i=0;i<9;i++,h=hash(h))
    for(let j=0;j<4;j++)idx.push(Number(word(h,j)%131072n))
  assert.equal(idx.shift(),0)
  return idx
}

// 只向树顶恢复函数传合成下标，不更改证明抽样或 Fiat–Shamir。
export function testSameSide(){
  for(const side of [0,1]){
    const idx=Array.from({length:35},(_,i)=>side*65536+(i*1889)%65536)
    const tops=[],roots=[],extra=[],expected=[]
    for(let j=0;j<5;j++){
      const nodes=Array.from({length:4},(_,k)=>hash(Uint8Array.of(j,k)))
      const parents=new Map([[0,hash(join(nodes[0],nodes[1]))],[1,hash(join(nodes[2],nodes[3]))]])
      const children=new Map([[2*side,nodes[2*side]],[2*side+1,nodes[2*side+1]]])
      tops.push([children,parents])
      roots.push(hash(join(...parents.values())))
      expected.push(...nodes)
      extra.push(nodes[2*(1-side)],nodes[2*(1-side)+1])
    }
    const tail=join(...extra),cap=x=>treeCap(idx,tops,roots,x)
    assert.deepEqual(cap(tail),join(...expected))
    for(const bad of [tail.slice(0,0),tail.slice(32),join(tail,tail),join(...extra.reverse())])
      assert.throws(()=>cap(bad),{code:'INVALID_PROOF'})
    for(let k=0;k<10;k++){
      const bad=tail.slice()
      bad[k*32]^=1
      assert.throws(()=>cap(bad),{code:'INVALID_PROOF'})
    }
    roots[4][0]^=1
    assert.throws(()=>cap(tail),{code:'INVALID_PROOF'})
  }
}

export function testSplit({proof,publicInputs}){
  testSameSide()
  const p=bytes(proof),pv=bytes(publicInputs),v=join(pv,p)
  const result=split(p,pv),{begin:[a,b],queries:q}=result
  assert.deepEqual(split(hex(p),hex(pv).slice(2)),result)
  assert.deepEqual(Object.keys(result),['begin','queries'])
  assert.deepEqual([a.length,b.length,a.at(-1),b.at(-1),q.length],[2825,3377,100,101,35])
  q.forEach((x,i)=>assert.deepEqual([x.length,x.at(-1)],[3673,i]))
  const program=programSplit(proof,publicInputs)
  assert.deepEqual(program.digest,proofDigest(p,pv))
  for(const group of ['begin','queries']){
    assert.equal(program[group].length,result[group].length)
    program[group].forEach((x,i)=>{
      assert.equal(x[0],i)
      assert.deepEqual(x.subarray(1),result[group][i].subarray(0,-1))
    })
  }
  assert.throws(()=>programSplit(p.slice(32),pv),{code:'INVALID_PROOF'})
  const raw=[a.slice(0,424)]
  let u=424,w=0
  for(const [n,air] of [[7,0],[38,1],[4,0],[38,1],[4,0],...Array(8).fill([[3,1],[4,0]]).flat()])
    raw.push(air?a.slice(u,u+=n*24):b.slice(w,w+=n*24))
  raw.push(b.slice(w,2736))
  const idx=positions(program.digest),extra=[]
  const side=idx[0]>>16,same=idx.every(k=>(k>>16)===side)
  let row=0,path=1560
  for(const [j,[height,size,root]] of [[17,88,392],[17,368,328],[17,704,360],[14,200,3952],[11,200,3984]].entries()){
    const cap=b.slice(2736+128*j,2864+128*j)
    const top=join(hash(cap.slice(0,64)),hash(cap.slice(64)))
    assert.deepEqual(hash(top),v.slice(root,root+32))
    if(same)extra.push(cap.slice((1-side)*64,(2-side)*64))
    const rows=q.map(x=>x.slice(row,row+size))
    raw.push(...rows)
    const hs=j<3?rows.map(x=>hash(x)):null
    for(let d=height;d>0;d--){
      const nodes=new Map()
      for(const [i,x] of q.entries()){
        const k=idx[i]>>(17-d)
        const sib=d<=2?(d===1?top:cap).slice((k^1)*32,(k^1)*32+32):x.slice(path,path+32)
        if(nodes.has(k))assert.deepEqual(nodes.get(k),sib)
        nodes.set(k,sib)
        if(hs)hs[i]=hash(k&1?join(sib,hs[i]):join(hs[i],sib))
      }
      for(const k of [...nodes.keys()].sort((a,b)=>a-b))if(!nodes.has(k^1))raw.push(nodes.get(k))
      if(d>2)path+=32
    }
    if(hs)for(const h of hs)assert.deepEqual(h,v.slice(root,root+32))
    row+=size
  }
  assert.deepEqual([row,path],[1560,3672])
  assert.deepEqual(join(...raw,...extra),v)
  for(const bad of [p.slice(32),join(p,new Uint8Array(32)),join(p,new Uint8Array(320)),new Uint8Array(116000),'0xyz',null])
    assert.throws(()=>split(bad,pv),e=>!!e.code)
  for(const i of [0,328,424,3952,4016,5552,5560,v.length-1]){
    const bad=v.slice()
    bad[i]^=1
    assert.throws(()=>split(bad.slice(328),bad.slice(0,328)),{code:'INVALID_PROOF'})
  }
  for(const i of [128,424,4016,5552,5560]){
    const bad=v.slice()
    bad.set(le(0xffffffff00000001n,8),i)
    assert.throws(()=>split(bad.slice(328),bad.slice(0,328)),{code:'INVALID_PROOF'})
  }
}

if(import.meta.main)for(const name of ['a.bin','b.bin']){
  const v=file(name)
  assert.deepEqual(proofDigest(v.subarray(328),v.subarray(0,328)),fixtureDigest(v))
  testSplit({proof:v.subarray(328),publicInputs:v.subarray(0,328)})
  console.log(name,v.length,'OK')
}
