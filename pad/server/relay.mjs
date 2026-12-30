import { createRequire } from 'node:module'
import { Fault,coalesce,sha } from '../../server/common.mjs'
import { noteAttempt } from './recovery.mjs'
import { migrationAttempts,migrationModel,migrationState } from './keeper.mjs'
import { rebroadcast } from './rebroadcast.mjs'
import {readBudget,units} from '../launch/priority.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const system='11111111111111111111111111111111', memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
const invalid=()=>new Fault('INVALID_TRANSACTION','The signed transaction is invalid or unsupported.')
const check=ok=>{if (!ok) throw invalid()}
const migrated=()=>new Fault('MIGRATED','The pool has already migrated.',409)

export function relay({db,rpc,config,now,signal,queue=rebroadcast({rpc,signal})}) {
  const once=coalesce(),attempts=migrationAttempts(db,rpc)
  // 只落盘消息摘要和查证所需的有效期。签完的原始交易仅在重播期间留在内存里。
  db.exec(`CREATE TABLE IF NOT EXISTS prepared_messages(hash TEXT PRIMARY KEY, expires INTEGER, migrationHeight INTEGER, lastValidBlockHeight INTEGER);
    CREATE TABLE IF NOT EXISTS relay_lifetimes(signature TEXT PRIMARY KEY,blockhash TEXT,height INTEGER,expires INTEGER,hash TEXT);
    CREATE INDEX IF NOT EXISTS relay_expires ON relay_lifetimes(expires)`)
  const columns=db.prepare('PRAGMA table_info(prepared_messages)').all()
  for(const name of ['migrationHeight','lastValidBlockHeight']) if(!columns.some(c=>c.name===name))
    db.exec('ALTER TABLE prepared_messages ADD COLUMN '+name+' INTEGER')
  function remember(result) {
    if (!result.transactions?.length) return result
    db.prepare('DELETE FROM prepared_messages WHERE expires<=?').run(now())
    const height=Number(result.lastValidBlockHeight)
    const valid=Number.isSafeInteger(height) && height>0 ? height : null
    const migration=result.status==='awaiting_signature' && result.dammPool ? valid : null
    for (const tx of result.transactions) {
      const wire=Buffer.from(tx,'base64'), start=1+64*wire[0]
      if (wire.length>start && wire[0]<=(migration?3:2))
        db.prepare('INSERT OR REPLACE INTO prepared_messages(hash,expires,migrationHeight,lastValidBlockHeight) VALUES(?,?,?,?)')
          .run(sha(wire.subarray(start)),now()+300000,migration,valid)
    }
    return result
  }
  async function verify(wire) {
    const kit=load('@solana/kit'), token=load('@solana-program/token')
    const d=load('@meteora-ag/dynamic-bonding-curve-sdk'), a=load('@meteora-ag/cp-amm-sdk')
    const spl=token.TOKEN_PROGRAM_ADDRESS,ata=token.ASSOCIATED_TOKEN_PROGRAM_ADDRESS,sol=config.quote
    const dbc=config.dbcProgram, damm=a.CP_AMM_PROGRAM_ADDRESS
    check(config.platformWallet && [1,2,3].includes(wire[0]))
    const tx=kit.getTransactionDecoder().decode(wire), message=kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
    const keys=message.staticAccounts,payer=keys[0], ix=message.instructions
    check(message.version===0 && !message.addressTableLookups?.length && ix.length && ix.length<=10 &&
      message.header.numSignerAccounts===wire[0] && new Set(keys).size===keys.length &&
      wire.equals(kit.getTransactionEncoder().encode(tx)) && Buffer.from(tx.messageBytes).equals(kit.getCompiledTransactionMessageEncoder().encode(message)))
    const prepared=db.prepare('SELECT migrationHeight,lastValidBlockHeight FROM prepared_messages WHERE hash=? AND expires>?').get(sha(tx.messageBytes),now())
    const migration=prepared?.migrationHeight
    check(wire[0]<=2 || migration)
    const budget=readBudget(message)
    const instructions=ix.slice(budget?2:0).map(i=>{
      const program=keys[i.programAddressIndex], accounts=Array.from(i.accountIndices || [],n=>keys[n])
      check((migration ? [dbc] : [dbc,damm,system,spl,ata,memo]).includes(program) && accounts.every(Boolean))
      return {program,k:accounts,data:Buffer.from(i.data || [])}
    })
    for (const key of keys.slice(0,wire[0])) {
      const sig=tx.signatures[key]
      check(sig && await kit.verifySignature(await kit.getPublicKeyFromAddress(key),sig,tx.messageBytes))
    }
    const signature=kit.getSignatureFromTransaction(tx), blockhash=message.lifetimeToken
    const valid=prepared?.lastValidBlockHeight ?? migration ?? rpc.validUntil?.(blockhash)
    if (migration) {
      const [move]=instructions
      check(instructions.length===1 && budget?.limit===units.migration &&
        move.program===dbc && move.data.equals(d.MIGRATION_DAMM_V2_DISCRIMINATOR))
      const {k}=move, row=migrationModel(db,k[13])
      check(row && row.dbc===k[0] && row.config===k[2] && k[12]===damm && k[14]===sol && k[19]===payer &&
        wire[0]===(k[8]===dbc?2:3) && keys.slice(1,wire[0]).every(key=>key===k[5] || key===k[8]))
      return {signature,row,valid,blockhash}
    }
    if (prepared) return {signature,valid,blockhash}
    // 浏览器交易必须命中已核验的模型和池。拒绝夹带平台领费、任意转账和额外程序。
    let model,swap,claim=false,migrationTarget
    const pairs=[],claims=new Set()
    for (const {program,k,data} of instructions) {
      if (program!==dbc && program!==damm) continue
      const curve=program===dbc, tag=data.subarray(0,8)
      if (curve && tag.equals(d.WITHDRAW_MIGRATION_FEE_DISCRIMINATOR)) {
        model ??= db.prepare('SELECT * FROM models WHERE config=? AND dbc=?').get(k[1],k[2])
        check(!swap && !migrationTarget && model && payer===model.creator && model.config===k[1] && model.dbc===k[2] &&
          k.length===10 && k[5]===sol && k[6]===payer && k[7]===spl && data.length===9 && data[8]===1 &&
          k[4]===await d.deriveDbcTokenVaultAddress(model.dbc,sol))
        migrationTarget=k[3]
        claim=true
        continue
      }
      const trade=tag.equals(curve?d.SWAP2_DISCRIMINATOR:a.SWAP_DISCRIMINATOR)
      check(trade || tag.equals(curve?d.CLAIM_CREATOR_TRADING_FEE_DISCRIMINATOR:a.CLAIM_POSITION_FEE_DISCRIMINATOR))
      const offset=trade?Number(curve):Number(!curve)
      const mint=k[6+offset]
      model ??= db.prepare('SELECT * FROM models WHERE mint=?').get(mint)
      check(model && model.mint===mint && k[7+offset]===sol && k[curve && trade?2:1]===(curve?model.dbc:model.pool))
      if (trade) {
        check(!swap && !claim && wire[0]===1 && curve===!model.graduated && k[8+offset]===payer && (!curve || k[1]===model.config))
        check(k.length===14+offset && data.length===24+offset && data.readBigUInt64LE(8) && data.readBigUInt64LE(16))
        swap=data
      } else {
        check(!swap && !claims.has(program) && payer===model.creator && k[curve?8:10]===payer && (curve || model.graduated))
        check(k.length===(curve?13:15) && data.length===(curve?24:8))
        claims.add(program)
        claim=true
      }
      pairs.push(k.slice(2+offset,4+offset))
    }
    check(swap || claim)
    check(budget?.limit===units[swap?'swap':'claim'])
    const associated=async mint=>(await token.findAssociatedTokenPda({owner:payer,mint,tokenProgram:spl}))[0]
    const [wsol,base]=await Promise.all([associated(sol),associated(model.mint)])
    const seeded=await kit.createAddressWithSeed({baseAddress:payer,programAddress:spl,seed:'selora-wsol'})
    const temp=claim && wire[0]===2 ? keys[1] : seeded
    if(migrationTarget) check(migrationTarget===(wire[0]===2?temp:wsol))
    const buy=swap && pairs[0][0]===wsol
    for (const [from,to] of pairs)
      check(buy ? to===base : from===base && (claim ? to===(wire[0]===2 ? temp : wsol) : [wsol,seeded].includes(to)))
    let transfer=false
    for (const {program,k,data} of instructions) {
      if (program===dbc || program===damm) continue
      if (program===ata) {
        check(k.length===6 && data.length===1 && data[0]<=1 && k[0]===payer && k[2]===payer && k[4]===system && k[5]===spl &&
          (k[3]===model.mint && k[1]===base || k[3]===sol && k[1]===wsol))
      } else if (program===system) {
        const op=data.readUInt32LE()
        check(op===2 && !transfer && data.length===12 && swap && k[0]===payer &&
          (buy ? k[1]===wsol && data.readBigUInt64LE(4)===swap.readBigUInt64LE(8) : k[1]===seeded && pairs[0][1]===seeded) ||
          op===9 && swap && k[0]===seeded && k[1]===payer ||
          op===0 && claim && wire[0]===2 && k[0]===payer && k[1]===temp && data.subarray(20).equals(kit.getAddressEncoder().encode(spl)))
        if (op===2) transfer=true
      } else {
        check(program===spl && (data[0]===17 && k[0]===wsol ||
          data[0]===18 && k[0]===temp && k[1]===sol && data.subarray(1).equals(kit.getAddressEncoder().encode(payer)) ||
          data[0]===9 && k[1]===payer && k[2]===payer && (k[0]===temp || k[0]===wsol || claim && k[0]===base)))
      }
    }
    check(!buy || transfer)
    return {signature,valid,blockhash}
  }
  async function reserve(verified) {
    const {row}=verified
    if(row.graduated) throw migrated()
    const state=await migrationState(rpc,row,config)
    if(state==='migrated') throw migrated()
    if(state!=='ready') throw new Fault('NOT_READY','The bonding curve has not reached the migration stage.',409)
    return attempts.check(row.mint,verified)
  }
  async function send({tx}) {
    check(typeof tx==='string' && tx.length<=1644)
    const bytes=Buffer.from(tx,'base64')
    check(bytes.length<=1232 && bytes.toString('base64')===tx)
    const verified=await verify(bytes).catch(()=>{throw invalid()})
    const {signature,row,blockhash,valid}=verified
    return once(signature,async()=>{
      try {
        return await queue.submit(verified,tx,async()=>{
          if(valid) {
            db.prepare('DELETE FROM relay_lifetimes WHERE expires<=?').run(now())
            db.prepare('INSERT OR IGNORE INTO relay_lifetimes VALUES(?,?,?,?,?)')
              .run(signature,blockhash,valid,now()+86400000,sha(bytes.subarray(1+bytes[0]*64)))
          }
          noteAttempt(db,bytes,signature)
          return !row || reserve(verified)
        })
      } catch(e) {
        if(row && e.code==='FAILED') {
          attempts.forget(row.mint,signature)
          if(await migrationState(rpc,row,config)==='migrated') throw migrated()
        }
        throw e
      }
    },120000)
  }
  const lifetime=signature=>db.prepare('SELECT blockhash,height FROM relay_lifetimes WHERE signature=? AND expires>?').get(signature,now())
  return {send,remember,lifetime,stop:queue.stop}
}
