import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {accounts as market} from '../swap/accounts.mjs'
import {quote as quoteSwap} from '../swap/formula.mjs'
import {addr,entry,hex,loader,program,token as spl} from './host.mjs'

const file = name => readFileSync(new URL('../swap/fixtures/'+name,import.meta.url))
const decode = a => Buffer.from(a?.data[0] ?? '', 'base64')

export async function snapshot(payer,symbol='USELESS') {
  // 保留 RPC 原始 u64。显式指定池址和读取函数，避免触发发现与外部查询。
  const state = JSON.parse(file('state.json'),(k,v,ctx)=>k==='lamports'?ctx.source:v)
  const {slot,time,accounts:db} = state
  const sample = state.cases.find(x=>x.symbol===symbol)
  assert.ok(sample?.pool && sample.venue)
  assert.equal(state.rentLamportsPerByte,2575)
  const rpc = async (_,[keys])=>({value:keys.map(k=>db[k]??null)})
  const info = await market(sample.mint,{...sample,programId:program,payer:addr(payer),rpc})
  const {venue,price} = info
  const ids = info.accounts.map(x=>x.pubkey)
  const accounts = info.accounts.map(x=>[addr(x.pubkey),Number(x.isWritable)+2*Number(x.isSigner)])
  const metas = accounts.map(([k,f])=>[hex(k),f])
  const keys = metas.map(([k])=>k)
  const [pool,mint,vault,ata,,token] = accounts.map(([k])=>k)
  const programs = JSON.parse(file('programs.json'))
  const fee = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ'
  for(const k of venue===3?[ids[11]]:[ids[11],fee]) {
    const p = programs[k], a = db[k]
    assert.ok(p.deployed<=slot && a.executable && addr(a.owner).equals(loader))
    assert.deepEqual(decode(a).subarray(4,36),addr(p.address))
    assert.equal(createHash('sha256').update(file(k+'.so')).digest('hex'),p.sha256)
  }
  const set = []
  for(const k of new Set(ids)) {
    const a = db[k]
    if(a && !a.executable) set.push(entry(addr(k),addr(a.owner),a.lamports,decode(a)))
  }
  const request = {snapshot:{slot,venue,token22:!token.equals(spl)},time,set}

  // 第二次成交必须用第一次成交后的储备，按公钥还原重复账户的位置。
  function quote(buy,amount,rows) {
    const after = rows && new Map(rows.map(row=>[row[0],row]))
    const a = ids.map((key,i)=>{
      if(!after)return {key,data:decode(db[key]),lamports:BigInt(db[key]?.lamports??0)}
      const [,,n,data] = after.get(keys[i])
      return {key,data:Buffer.from(data,'hex'),lamports:BigInt(n)}
    })
    a.slot = slot
    return quoteSwap(venue,buy,BigInt(amount),a)
  }
  return {request,symbol,slot,time,venue,price,pool,mint,vault,ata,token,keys,metas,accounts,quote}
}
