import {createRequire} from 'node:module'
import {constants,openSync,closeSync,fstatSync,readFileSync} from 'node:fs'
import {isAbsolute} from 'node:path'
import {Fault,coalesce} from '../../server/common.mjs'
import {migrate} from '../launch/fees.mjs'
import {asRpc,txOptions} from '../launch/common.mjs'
import {launchPrice,priorityFee,readBudget,units} from '../launch/priority.mjs'
import {atomic,json} from './store.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const confirmed={commitment:'confirmed'}, finalized={commitment:'finalized'}
const unavailable=()=>new Fault('RPC_UNAVAILABLE','The migration state could not be verified.',503)
const check=ok=>{if(!ok) throw unavailable()}
function height(n) {
  check(Number.isSafeInteger(Number(n)) && n>0)
  return Number(n)
}

// 只接受运维配置的本机文件。密钥、文件内容及解析异常均不进数据库或响应。
async function fromFile(file) {
  check(isAbsolute(file))
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  let bytes,values,secret
  try {
    const s=fstatSync(fd)
    check(s.isFile() && s.size>0 && s.size<=2048 && !(s.mode & 0o037) && [0,process.getuid()].includes(s.uid))
    bytes=readFileSync(fd)
    values=JSON.parse(bytes.toString())
    check(Array.isArray(values) && values.length===64 && values.every(n=>Number.isInteger(n)&&n>=0&&n<=255))
    secret=Uint8Array.from(values)
    return await load('@solana/kit').createKeyPairSignerFromBytes(secret)
  } finally {
    closeSync(fd)
    bytes?.fill(0)
    if(Array.isArray(values)) values.fill(0)
    secret?.fill(0)
  }
}

export function autoMigration({db,config,rpc,now,payer,file,signer,waiting,candidates,save,current,
  attempts,state,simulate,balance,index,desk,queue,signal}) {
  const automatic=!!(file||signer), once=coalesce(), hidden=new Set(config.hidden)
  db.exec(`CREATE TABLE IF NOT EXISTS migration_expenses(
    signature TEXT PRIMARY KEY,mint TEXT NOT NULL,dbc TEXT NOT NULL,payer TEXT NOT NULL,
    blockhash TEXT,valid INTEGER,wire TEXT,estimate INTEGER,created INTEGER,
    status TEXT NOT NULL,costLamports INTEGER,feeLamports INTEGER,slot INTEGER,final INTEGER DEFAULT 0,settled INTEGER DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS migration_inflight ON migration_expenses(dbc) WHERE status='pending';
    CREATE INDEX IF NOT EXISTS migration_reserved ON migration_expenses(payer) WHERE status='pending';
    CREATE INDEX IF NOT EXISTS migration_history ON migration_expenses(mint,created)`)
  const outstanding=db.prepare("SELECT * FROM migration_expenses WHERE settled=0 ORDER BY created")
  const active=db.prepare("SELECT 1 FROM migration_expenses WHERE dbc=? AND status IN ('pending','confirmed')")
  const reserved=db.prepare("SELECT coalesce(sum(estimate),0) n FROM migration_expenses WHERE payer=? AND status='pending'")
  const model=db.prepare('SELECT * FROM models WHERE mint=?')
  const job=mint=>JSON.parse(current.get(mint)?.body??'{}')
  const mark=(mint,status,fields)=>save.run(mint,now(),json({mint,status,...fields}))
  const key=()=>once('signer',async()=>{
    try {
      check(payer && config.platformWallet && payer!==config.platformWallet)
      const user=signer||await fromFile(file)
      check(user.address===payer)
      return user
    } catch {throw new Fault('PAYER_UNAVAILABLE','The migration payer is unavailable.',503)}
  },60000)
  const funds=()=>rpc('getBalance',[payer,confirmed])
  // DAMM 池、两个金库，每仓另建 NFT mint、持有账户和仓位。保留付款账户免租额。
  const rents=()=>once('rent',async()=>{
    const rent=async n=>height(await rpc('getMinimumBalanceForRentExemption',[n,confirmed]))
    const [reserve,pool,vault,mint,position]=await Promise.all([0,1112,165,465,408].map(rent))
    return {reserve,fixed:pool+2*vault,perPosition:mint+vault+position}
  },60000)
  async function estimate(count,price) {
    const {reserve,fixed,perPosition}=await rents()
    const cost=fixed+perPosition*count+5000*(count+1)+priorityFee('migration',price)
    return {cost,reserve}
  }
  async function report() {
    const rows=db.prepare(`SELECT * FROM (${waiting}) UNION ALL SELECT * FROM models WHERE graduated=1
      ORDER BY graduated,createdAt DESC`).all()
    const expenses=new Map()
    for(const r of db.prepare(`SELECT mint,dbc,payer,signature,status,costLamports,feeLamports,slot,created
      FROM migration_expenses ORDER BY created`).iterate()) {
      if(!expenses.has(r.dbc)) expenses.set(r.dbc,[])
      expenses.get(r.dbc).push(r)
    }
    let error=automatic?null:'DISABLED',balanceLamports=null,shortfallLamports=0
    const items=rows.map(({mint,dbc,name,symbol,graduated})=>{
      const j=job(mint), costs=expenses.get(dbc)??[]
      const status=graduated || j.status==='migrated'?'migrated':costs.some(e=>['pending','confirmed'].includes(e.status))?'sending':
        ['insufficient','retrying'].includes(j.status)?j.status:'pending'
      return {mint,name,symbol,hidden:hidden.has(mint),status,expenses:costs,shortfallLamports:0}
    })
    if(automatic) try {
      await key()
      balanceLamports=Number(balance((await funds()).value))
      const price=await launchPrice(asRpc(rpc))
      const {cost,reserve}=await estimate(2,price)
      let required=reserve
      for(const item of items) {
        if(item.status==='migrated' || item.expenses.some(e=>e.status==='confirmed')) continue
        const amount=job(item.mint).cost??cost
        required+=amount
        item.shortfallLamports=Math.max(0,amount+reserve-balanceLamports)
      }
      shortfallLamports=Math.max(0,(required===reserve?reserve+cost:required)-balanceLamports)
    } catch(e) {error=e.code==='PAYER_UNAVAILABLE'?e.code:'RPC_UNAVAILABLE'}
    return {enabled:automatic,payer:automatic?payer:null,error,balanceLamports,shortfallLamports,items}
  }

  async function refresh(row) {
    if(!model.get(row.mint)?.graduated) return false
    mark(row.mint,'migrated')
    await desk.refresh(true,row.mint)
    return true
  }
  // 其他 keeper 可能刚抢先提交。先从原池回补真实交易，完整历史仍由常规索引负责。
  async function external(row) {
    if(await refresh(row)) return
    const recent=await rpc('getSignaturesForAddress',[row.dbc,{...confirmed,limit:8}])
    for(const {err,signature} of recent) if(!err) {
      await index.ingest(signature)
      if(await refresh(row)) return
    }
    mark(row.mint,'migrated')
  }
  function record(e,status,cost,fee,slot,final,settled=final) {
    queue.stop(e.signature)
    atomic(db,()=>{
      db.prepare(`UPDATE migration_expenses SET status=?,costLamports=?,feeLamports=?,slot=?,final=?,settled=?,
        wire=CASE WHEN ? THEN NULL ELSE wire END WHERE signature=? AND settled=0`)
        .run(status,cost,fee,slot,+final,+settled,+final,e.signature)
      if(final) attempts.forget(e.mint,e.signature)
    })
  }
  async function receipt(e,x,final) {
    const {transaction,meta,slot}=x
    check(transaction?.signatures?.[0]===e.signature && transaction.message.accountKeys[0]===e.payer &&
      Number.isSafeInteger(slot) && meta?.err!==undefined)
    const debit=balance(meta.preBalances[0])-balance(meta.postBalances[0]), fee=balance(meta.fee)
    check(debit>=fee && debit<=BigInt(Number.MAX_SAFE_INTEGER))
    if(!meta.err && !model.get(e.mint)?.graduated) {
      check(await index.ingest(e.signature))
      check(await refresh(e))
    }
    record(e,meta.err?'failed':'confirmed',Number(debit),Number(fee),slot,final)
    if(meta.err && !model.get(e.mint)?.graduated) mark(e.mint,'retrying')
  }
  async function submit(e) {
    const {signature,blockhash,valid,wire}=e
    if(queue.has(signature)) return
    const k=load('@solana/kit'), tx=k.getTransactionDecoder().decode(Buffer.from(wire,'base64'))
    check(k.getSignatureFromTransaction(tx)===signature && Object.keys(tx.signatures)[0]===e.payer)
    const ready=async()=>{
      const row=model.get(e.mint)
      return !!row && row.dbc===e.dbc && !row.graduated && await state(row)==='ready'
    }
    await queue.submit({signature,blockhash,valid},wire,async()=>{
      check(height(await rpc('getBlockHeight',[confirmed]))<=valid && await ready())
      return true
    },ready)
  }
  async function reconcile(e) {
    const {signature,valid,blockhash}=e
    const statuses=()=>rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}])
    const latest=e.final?null:await statuses()
    const s=e.final?{confirmationStatus:'finalized'}:latest.value?.[0]
    check(s!==undefined)
    if(['confirmed','finalized'].includes(s?.confirmationStatus)) {
      queue.stop(signature)
      const final=s.confirmationStatus==='finalized'
      // 签名先于明细到达时先释放代付预算，不能按模拟值记账。继续追收据。
      if((e.status==='pending'||final && !e.final) && s.err!==undefined && Number.isSafeInteger(s.slot)) {
        record(e,s.err?'failed':'confirmed',e.costLamports,e.feeLamports,s.slot,final,false)
      }
      const x=await rpc('getTransaction',[signature,{...txOptions,...(final?finalized:confirmed)}])
      if(x) await receipt(e,x,final)
      return
    }
    const row=model.get(e.mint)
    if(row?.graduated) queue.stop(signature)
    if(height(await rpc('getBlockHeight',[confirmed]))<=valid) {
      if(row && !row.graduated && e.status==='pending' && e.payer===payer) {
        if(await state(row)==='migrated') {
          queue.stop(signature)
          return external(row)
        }
        if(!queue.has(signature)) await submit(e)
      }
      return
    }
    queue.stop(signature)
    if(height(await rpc('getBlockHeight',[finalized]))<=valid) return
    const invalid=await rpc('isBlockhashValid',[blockhash,finalized])
    if(invalid.value!==false) return
    const past=await statuses()
    if(height(past.context?.slot)<Math.max(height(invalid.context?.slot),height(latest.context?.slot))) return
    const x=await rpc('getTransaction',[signature,{...txOptions,...finalized}])
    if(x) return receipt(e,x,true)
    if(x===null && past.value?.[0]===null) record(e,'expired',0,0,null,true)
  }
  async function start(row,user) {
    const {mint,dbc:pool,config:address}=row
    if(active.get(pool)) return
    const old=job(mint)
    if(old.retryAt>now()) return
    const move=await migrate(mint,{pool,config:address,payer,rpc,settings:config})
    if(!move.transactions.length) return external(row)
    await attempts.check(mint)
    const k=load('@solana/kit'), [tx]=move.transactions
    const {blockhash,lastValidBlockHeight}=tx.lifetimeConstraint,valid=height(lastValidBlockHeight)
    const msg=k.getCompiledTransactionMessageDecoder().decode(tx.messageBytes),budget=readBudget(msg)
    const ix=msg.instructions[2], accounts=Array.from(ix.accountIndices,n=>msg.staticAccounts[n])
    const d=load('@meteora-ag/dynamic-bonding-curve-sdk'),a=load('@meteora-ag/cp-amm-sdk')
    check(msg.staticAccounts[0]===payer && msg.instructions.length===3 && budget?.limit===units.migration &&
      budget.price>=20000 && move.transactions.length===1 && [1,2].includes(move.positions.length) &&
      msg.header.numSignerAccounts===1+move.positions.length && !msg.addressTableLookups?.length &&
      msg.staticAccounts[ix.programAddressIndex]===d.DYNAMIC_BONDING_CURVE_PROGRAM_ID &&
      Buffer.from(ix.data).equals(d.MIGRATION_DAMM_V2_DISCRIMINATOR) &&
      accounts[0]===pool && accounts[2]===address && accounts[4]===move.dammPool &&
      accounts[12]===a.CP_AMM_PROGRAM_ADDRESS && accounts[13]===mint && accounts[14]===d.NATIVE_MINT && accounts[19]===payer)
    const {cost,reserve}=await estimate(move.positions.length,budget.price)
    const initial=await funds(),before=Number(balance(initial.value))
    if(before<cost+reserve+reserved.get(payer).n) return mark(mint,'insufficient',{cost})
    const debit=await simulate(k.getBase64EncodedWireTransaction(tx),initial)
    check(debit<=cost)
    const signed=await k.signTransactionWithSigners([user],tx)
    const wire=k.getBase64EncodedWireTransaction(signed), signature=k.getSignatureFromTransaction(signed)
    const e={mint,dbc:pool,payer,wire,signature,valid,blockhash}
    // 签名后、广播前，原子占用池和代付余额。重启只重播这一份，绝不签数据库提供的消息。
    atomic(db,()=>{
      const fresh=model.get(mint)
      check(fresh?.dbc===pool && !fresh.graduated && fresh.config===address)
      check(before>=debit+reserve+reserved.get(payer).n)
      db.prepare('INSERT INTO migration_attempts VALUES(?,?,?)').run(mint,signature,valid)
      db.prepare(`INSERT INTO migration_expenses(signature,mint,dbc,payer,blockhash,valid,wire,estimate,created,status)
        VALUES(?,?,?,?,?,?,?,?,?,'pending')`).run(signature,mint,pool,payer,blockhash,valid,wire,debit,now())
      mark(mint,'sending',{cost:debit})
    })
    await submit(e)
  }
  async function run() {
    const user=await key()
    let issue
    for(const e of outstanding.all()) {
      signal?.throwIfAborted()
      try {await reconcile(e)} catch(err) {issue=err}
    }
    for(const row of candidates.all()) {
      signal?.throwIfAborted()
      if(queue.full()) break
      try {await start(row,user)}
      catch(err) {
        issue=err
        if(active.get(row.dbc)) continue
        const failures=Math.min(5,(job(row.mint).failures??0)+1)
        mark(row.mint,'retrying',{failures,retryAt:now()+1000*2**failures})
      }
    }
    if(issue) throw issue
  }
  return {automatic,report,tick:()=>once('tick',run)}
}
