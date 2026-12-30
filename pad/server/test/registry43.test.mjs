import test from 'node:test'
import assert from 'node:assert/strict'
import { registry } from '../fleet.mjs'
import { pad } from '../pad.mjs'
import { key, machine, http, temp } from './helpers.mjs'

const site='https://site.example'
const cpu=machine('https://cpu.example').pin
const vm={publicKey:machine().pin.publicKey,address:'https://gpu.site.example',platform:'tdx-vm',
  vmHash:'a'.repeat(64),gpu:'nvidia',gpuUeid:'9'.repeat(50),mint:null}

test('两种策略共存，保留 VM 全部字段、UEID 精度、dstack 规范化和本地模拟器',()=>{
  const sim={...machine().pin,simulator:true,simulatorRoot:'c'.repeat(64)}
  const [a,b,c]=registry([{...cpu,composeHash:'0x'+cpu.composeHash.toUpperCase(),address:cpu.address+'/'},vm,sim],site)
  assert.deepEqual(a,{...cpu,mint:null,appId:undefined,bootHash:undefined})
  assert.deepEqual(b,vm)
  assert.deepEqual(c,{...sim,mint:null,appId:undefined,bootHash:undefined})
  const dedicated={...vm,mint:key(),address:vm.address+':8443',gpuUeid:'1'}
  assert.deepEqual(registry([dedicated]),[dedicated])
  assert.deepEqual(registry([]),[])
})

test('未知平台、混合字段、缺项、伪造类型和无效身份使整份名单失效',()=>{
  const invalid = row => assert.throws(()=>registry([cpu,row],site))
  for (const name of Object.keys(vm)) {
    const row={...vm}
    delete row[name]
    invalid(row)
  }
  for (const field of ['composeHash','bootHash','appId','simulator','simulatorRoot','policy','constructor','__proto__','extra']) {
    invalid({...vm,[field]:false})
  }
  for (const changes of [{vmHash:vm.vmHash},{gpu:'nvidia'},{gpuUeid:'1'},{platform:'x'},{platform:null},{policy:{}}]) {
    assert.throws(()=>registry([{...cpu,...changes},vm]))
  }
  for (const [name,values] of Object.entries({
    platform:['dstack','other',null],gpu:['amd',null,['nvidia']],
    vmHash:[vm.vmHash.toUpperCase(),'a'.repeat(63),'0x'+vm.vmHash,[vm.vmHash]],
    gpuUeid:[1,0,null,'','0','01','1e5','-1',' 1','1.0','9'.repeat(51),['1']],
    mint:['',false,0,'abc','z'.repeat(44),[key()]], publicKey:['abc','1'.repeat(32),'z'.repeat(44),[key()]],
    address:[site,'https://www.site.example','https://localhost','https://a.localhost','https://127.0.0.1',
      'https://[::1]','http://gpu.site.example','https://u@gpu.site.example','https://bad_host.example',
      vm.address+'/',vm.address+'?x',vm.address+'#foo',vm.address+':443',[vm.address],cpu.address]
  })) for (const value of values) invalid({...vm,[name]:value})
  for (const row of [null,[],false,{...vm,publicKey:cpu.publicKey}]) invalid(row)
  for (const row of [{...vm,address:'https://gpu2.site.example'},{...vm,publicKey:key()}]) assert.throws(()=>registry([vm,row]))
  assert.throws(()=>registry([vm,{...cpu,address:vm.address+'/path'}]))
  assert.throws(()=>registry({}))
  assert.throws(()=>pad({PUBLIC_ORIGIN:vm.address,MACHINES_JSON:JSON.stringify([cpu,vm])},{offline:true}),/Invalid VM/)
})

test('分配和状态检查接收完整名单。两台自报相同目录时，VM 与 dstack 不互相接管',async t=>{
  const dir=temp(),seen=[],rows=[cpu,vm]
  const cards=rows.map(p=>({mint:key(),commitment:machine().pin.composeHash,machine:p.publicKey}))
  let offline
  const app=await http(0,dir.path,{status:async p=>{
    seen.push(p)
    return p.publicKey===offline ? null : {machine:p.publicKey,models:cards.map(c=>c.commitment)}
  }},{MACHINES_JSON:JSON.stringify(rows),MACHINES_LIVE:'0',PUBLIC_ORIGIN:site,SOL_USD:'59'})
  t.after(async()=>{await app.close();dir.remove()})
  for (const c of cards) {
    app.db.prepare('INSERT INTO models(mint) VALUES(?)').run(c.mint)
    app.db.prepare('INSERT INTO versions(mint,commitment,card) VALUES(?,?,?)').run(c.mint,c.commitment,JSON.stringify(c))
  }
  await app.host.tick()
  assert.deepEqual(seen,registry(rows))
  assert.deepEqual((await app.call('machines')).items,[{...cpu,mint:null},vm])
  for (const [i,c] of cards.entries()) {
    assert.deepEqual(app.host.status(c.mint).machines,[c.machine])
    assert.equal(app.host.status(c.mint).endpoint,rows[i].address+'/v1/chat/completions')
  }
  for (const c of cards) {
    offline=c.machine
    await app.host.refresh()
    assert.equal(app.host.status(c.mint).endpoint,null)
  }
})
