import assert from 'node:assert/strict'
import {wordlist} from './english.mjs'
import {bytes,hex,join,le} from './codec.mjs'
import {P,leaf,nf,partial} from './hash.mjs'
import {generateSeed,keys,prepareDeposit,recover,seal} from './memo.mjs'

export async function testMemo(){
  const seed=await generateSeed(),other=await generateSeed(),k=await keys(seed)
  const words=seed.split(' ')
  assert.equal(words.length,24)
  assert.deepEqual((await keys(' '+words.join('\n')+' ')).pk,k.pk)
  assert.equal(k.aes.algorithm.name,'AES-GCM')
  assert.equal(k.aes.algorithm.length,256)
  assert.equal(k.aes.extractable,false)
  words[23]=wordlist[wordlist.indexOf(words[23])^1]
  await assert.rejects(keys(words.join(' ')),{code:'SEED'})
  await assert.rejects(keys(words.slice(0,23).join(' ')),{code:'SEED'})
  const max=(1n<<64n)-1n
  for(const args of [[0,1],[2**32,1],[1,0],[1,max+1n],[1,1,2]])
    await assert.rejects(prepareDeposit(seed,...args),e=>!!e.code)

  const event=({part,memo},index,asset,value,unlockDay=0,amount=value)=>({
    type:'Note',tree:0,index,asset,unlockDay,leaf:leaf(part,asset,value,unlockDay),amount:String(amount),memo
  })
  const dep=event(await prepareDeposit(seed,1,max,false),0,1,max)
  const change=event(await seal(k,42n),1,1,42n,0,0)
  const empty=event(await seal(k,0n),2,1,0n)
  const fill=event(await seal(k,null),3,2,75n)
  const refund=event(await seal(k,null),4,1,21n)
  const lock=event(await prepareDeposit(seed,2,80n,true),5,2,80n,21000)
  const all=[dep,change,empty,fill,refund,lock]
  for(const n of all)assert.equal(bytes(n.memo).length,60)
  assert.equal(new Set(all.map(n=>n.memo.slice(2,26))).size,6)
  const found=await recover(seed,all)
  assert.deepEqual(found.map(n=>[n.asset,n.amount,n.unlockDay]),[
    [1,max,0],[1,42n,0],[2,75n,0],[1,21n,0],[2,80n,21000]
  ])
  for(const n of found){
    assert.equal(leaf(partial(k.pk,n.rho),n.asset,n.amount,n.unlockDay),all[n.index].leaf)
    assert.equal(n.nf,nf(k.sk,n.leaf,n.index,n.tree))
  }
  assert.deepEqual(await recover(other,all),[])
  const spent={type:'Spent',nf:[found[0].nf,found[2].nf]}
  const rest=[found[1],found[3],found[4]]
  assert.deepEqual(await recover(seed,[...all,spent]),rest)
  assert.deepEqual(await recover(seed,[spent,...all,lock]),rest)
  assert.deepEqual(await recover(seed,all.map(args=>({eventName:'Note',args}))),found)
  const rows=all.map(n=>[1,0,0,'',n.tree,n.index,n.leaf.slice(2),n.asset,n.unlockDay,n.amount,n.memo.slice(2)])
  rows.push([2,1,1,'',...spent.nf.map(x=>x.slice(2))])
  assert.deepEqual(await recover(seed,rows),rest)
  const copy={...dep,tree:1}
  const [again]=await recover(seed,[dep,spent,copy])
  assert.equal(again.nf,nf(k.sk,dep.leaf,0,1))
  assert.notEqual(again.nf,found[0].nf)

  const corrupt=[null,'','0xgg',dep.memo.slice(2,-2),dep.memo+'00']
  for(const i of [0,12,59]){
    const b=bytes(dep.memo)
    b[i]^=1
    corrupt.push(hex(b))
  }
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const bad=await crypto.subtle.encrypt({name:'AES-GCM',iv},k.aes,join(le(P,8),new Uint8Array(24)))
  corrupt.push(hex(join(iv,new Uint8Array(bad))))
  const invalid=[...corrupt.map(memo=>({...dep,memo})),{...dep,asset:2},{...dep,amount:1},
    {...dep,leaf:lock.leaf},{...lock,unlockDay:0},{...refund,amount:5}]
  assert.deepEqual(await recover(seed,[...invalid,change]),[found[1]])
  await assert.rejects(recover(seed,[dep,{type:'Spent',nf:[found[0].nf]}]),{code:'EVENTS'})
}
