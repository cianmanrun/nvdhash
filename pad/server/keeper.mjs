import {createRequire} from 'node:module'
import {migrate} from '../launch/fees.mjs'
import {Fault,isMint,coalesce} from '../../server/common.mjs'
import {unbase58} from '../../app/pool/wire.mjs'
import {json} from './store.mjs'
import {autoMigration} from './migration.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const encoded={commitment:'confirmed',encoding:'base64'}
const address=s=>isMint(s) && unbase58(s).length===32
const unavailable=()=>new Fault('RPC_UNAVAILABLE','The migration state or execution cost could not be verified.',503)
const notReady=()=>new Fault('NOT_READY','The bonding curve has not reached the migration stage.',409)
const pendingSignature=()=>new Fault('PENDING','A migration transaction is awaiting confirmation.',409)
const expired=()=>new Fault('EXPIRED','The migration transaction has expired.',409)
const eligible=`EXISTS (SELECT 1 FROM events WHERE mint=m.mint AND kind='launch'
  AND coalesce(json_extract(data,'$.verified'),1)=1 AND json_extract(data,'$.pool')=m.dbc
  AND json_extract(data,'$.config')=m.config)`
const waiting=`SELECT m.* FROM models m WHERE graduated=0 AND ${eligible} AND (
  EXISTS (SELECT 1 FROM prices WHERE mint=m.mint AND pool=m.dbc AND progress>=1)
  OR EXISTS (SELECT 1 FROM events WHERE mint=m.mint AND kind='graduation' AND json_extract(data,'$.pool')=m.dbc))`

function curve(value,row,config) {
  const d=load('@meteora-ag/dynamic-bonding-curve-sdk')
  if(value?.owner!==config.dbcProgram || value.data?.[1]!=='base64') throw unavailable()
  const bytes=Buffer.from(value.data[0],'base64')
  if(bytes.length!==d.getVirtualPoolSize() || !bytes.subarray(0,8).equals(d.VIRTUAL_POOL_DISCRIMINATOR)) throw unavailable()
  const s=d.getVirtualPoolDecoder().decode(bytes).poolState
  if(s.baseMint!==row.mint || s.config!==row.config) throw unavailable()
  return s.isMigrated || s.migrationProgress===3 ? 'migrated' : s.migrationProgress===2 ? 'ready' : 'curve'
}
export async function migrationState(rpc,row,config) {
  const {value}=await rpc('getAccountInfo',[row.dbc,encoded])
  return curve(value,row,config)
}
export function migrationModel(db,mint) {
  return db.prepare(`SELECT m.* FROM models m WHERE mint=? AND ${eligible}`).get(mint)
}

// 超时或进程重启后，只在旧交易失败或过期时允许新签名。广播前以 mint 为主键登记。
export function migrationAttempts(db,rpc) {
  db.exec('CREATE TABLE IF NOT EXISTS migration_attempts(mint TEXT PRIMARY KEY, signature TEXT, valid INTEGER)')
  const current=db.prepare('SELECT * FROM migration_attempts WHERE mint=?')
  const forget=(mint,signature)=>db.prepare('DELETE FROM migration_attempts WHERE mint=? AND signature=?').run(mint,signature)
  async function check(mint,{signature,valid}={}) {
    const old=current.get(mint)
    if(!old && !signature) return
    const height=Number(await rpc('getBlockHeight',[{commitment:'confirmed'}]))
    if(!Number.isSafeInteger(height) || height<=0) throw unavailable()
    if(signature && height>valid) throw expired()
    if(old) {
      if(old.signature===signature) return false
      if(height<=old.valid) {
        const {value:[s]}=await rpc('getSignatureStatuses',[[old.signature],{searchTransactionHistory:false}])
        if(!s?.err || !['confirmed','finalized'].includes(s.confirmationStatus)) throw pendingSignature()
      }
      forget(mint,old.signature)
    }
    if(signature && !db.prepare('INSERT OR IGNORE INTO migration_attempts VALUES(?,?,?)').run(mint,signature,valid).changes)
      throw pendingSignature()
    return true
  }
  return {check,forget}
}
function balance(value) {
  if(!['string','number','bigint'].includes(typeof value) || !/^\d{1,20}$/.test(value) ||
    typeof value==='number' && !Number.isSafeInteger(value) || BigInt(value)>=(1n<<64n)) throw unavailable()
  return BigInt(value)
}
async function simulate(rpc,tx,payer,initial) {
  const opts={...encoded,sigVerify:false,replaceRecentBlockhash:false,accounts:{encoding:'base64',addresses:[payer]}}
  for(let i=0;i<2;i++) {
    const {value,context}=await rpc('simulateTransaction',[tx,opts])??{}
    if(value?.err==='BlockhashNotFound') throw expired()
    if(value?.err) throw new Fault('FAILED','Migration simulation failed.',422)
    if(value?.err!==null) throw unavailable()
    let pre,post
    if(Array.isArray(value.preBalances) && Array.isArray(value.postBalances)) {
      pre=value.preBalances[0]
      post=value.postBalances[0]
    }
    // 旧 RPC 仅回传模拟后的账户。代付钱包可在模拟前后夹读，跨槽时要求余额未变。
    if(pre==null && post==null && value.accounts?.[0] && Number.isSafeInteger(context?.slot)) {
      const before=await rpc('getBalance',[payer,{commitment:'confirmed',minContextSlot:context.slot}])
      if(before.context?.slot!==context.slot &&
        !(Number.isSafeInteger(initial?.context?.slot) && initial.context.slot<=context.slot &&
          before.context?.slot>context.slot && balance(initial.value)===balance(before.value))) continue
      pre=before.value
      post=value.accounts[0].lamports
    }
    const cost=balance(pre)-balance(post)
    if(cost<=0n || cost>BigInt(Number.MAX_SAFE_INTEGER) || value.fee!=null && cost<balance(value.fee)) throw unavailable()
    return Number(cost)
  }
  throw unavailable()
}

// 外部签名队列固定付款人。网页请求只为自己的钱包生成独立消息，不写入该队列。
export function migrationQueue(options) {
  const {db,config,rpc,now,payer=config.platformWallet}=options
  if(payer && !address(payer)) throw Error('Invalid migration payer')
  db.exec('CREATE TABLE IF NOT EXISTS migration_jobs(mint TEXT PRIMARY KEY,checked INTEGER,body TEXT)')
  const candidates=db.prepare(`${waiting}
    ORDER BY abs(coalesce((SELECT checked FROM migration_jobs WHERE mint=m.mint),0)),m.mint LIMIT 8`)
  const current=db.prepare('SELECT * FROM migration_jobs WHERE mint=?')
  const save=db.prepare('INSERT OR REPLACE INTO migration_jobs VALUES(?,?,?)')
  const once=coalesce(),attempts=migrationAttempts(db,rpc)
  const worker=autoMigration({...options,payer,waiting,candidates,save,current,attempts,
    state:row=>migrationState(rpc,row,config),simulate:(wire,initial)=>simulate(rpc,wire,payer,initial),balance})
  async function pending() {
    const rows=db.prepare(`${waiting} ORDER BY createdAt,m.mint`).all(), items=[]
    for(let i=0;i<rows.length;i+=100) {
      const batch=rows.slice(i,i+100)
      const {value}=await rpc('getMultipleAccounts',[batch.map(r=>r.dbc),encoded])
      for(const [j,row] of batch.entries()) {
        const {mint,name,symbol}=row
        if(curve(value[j],row,config)==='ready') items.push({mint,name,symbol})
      }
    }
    return {items}
  }
  async function prepare({mint,payer}) {
    if(worker.automatic) throw new Fault('DISABLED','The server handles pool migration automatically.',409)
    if(!config.platformWallet) throw new Fault('DISABLED','The platform wallet is unavailable.',409)
    if(!address(mint) || !address(payer)) throw new Fault('INVALID_INPUT','The mint or payer address is invalid.')
    return once(mint+':'+payer,async()=>{
      const row=migrationModel(db,mint)
      if(!row) throw new Fault('NOT_FOUND','The requested model was not found.',404)
      const {dbc:pool,config:address}=row
      const result=await migrate(mint,{pool,config:address,payer,rpc,settings:config}).catch(e=>{
        if(e.code==='NOT_READY') throw notReady()
        throw e
      })
      const [tx]=result.transactions
      const done=()=>({mint,payer,pool,config:address,dammPool:result.dammPool,positions:[],
        status:'migrated',costLamports:0,transactions:[],lastValidBlockHeight:null})
      if(!tx) return done()
      const wire=load('@solana/kit').getBase64EncodedWireTransaction(tx)
      const {blockhash,lastValidBlockHeight}=tx.lifetimeConstraint
      if(!Number.isSafeInteger(Number(lastValidBlockHeight)) || lastValidBlockHeight<=0) throw unavailable()
      try {
        await attempts.check(mint)
        const costLamports=await simulate(rpc,wire,payer)
        return {...result,payer,status:'awaiting_signature',costLamports,transactions:[wire],
          blockhash,lastValidBlockHeight:Number(lastValidBlockHeight)}
      } catch(e) {
        if(await migrationState(rpc,row,config)==='migrated') return done()
        throw e
      }
    })
  }
  async function check(row) {
    const {mint,dbc:pool,config:address}=row
    const cached=JSON.parse(current.get(mint)?.body??'null')
    if(cached?.status==='awaiting_signature' && cached.payer===payer && cached.config===address) {
      const height=Number(await rpc('getBlockHeight',[{commitment:'confirmed'}]))
      if(!Number.isSafeInteger(height)) throw Error('Invalid block height')
      if(height<=cached.lastValidBlockHeight) {
        if(await migrationState(rpc,row,config)==='ready')
          return {...cached,remainingBlocks:cached.lastValidBlockHeight-height}
        return {mint,status:'rechecking'}
      }
    }
    const result=await migrate(mint,{pool,config:address,payer,rpc,settings:config})
    const [tx]=result.transactions
    if(!tx) return {mint,status:'migrated',dammPool:result.dammPool}
    const {blockhash,lastValidBlockHeight}=tx.lifetimeConstraint
    return {...result,transactions:[load('@solana/kit').getBase64EncodedWireTransaction(tx)],payer,status:'awaiting_signature',
      blockhash,lastValidBlockHeight:Number(lastValidBlockHeight)}
  }
  async function tick() {
    if(!payer || !config.platformWallet) return
    let issue
    for(const row of candidates.all()) {
      let job
      try { job=await check(row) }
      catch(e) {
        issue=e
        // RPC 故障期间隐藏旧结果，保留同一份签名，避免网络恢复时产生两份有效交易。
        const old=current.get(row.mint)
        if (old) { save.run(row.mint,-Math.abs(now()),old.body); continue }
        job={mint:row.mint,status:'rechecking'}
      }
      save.run(row.mint,now(),json(job))
    }
    if(issue) throw issue
  }
  async function list() {
    if(worker.automatic) return {payer,items:[]}
    if(!payer) throw new Fault('DISABLED','The migration payer is unavailable.',409)
    const jobs=db.prepare(`SELECT body FROM migration_jobs JOIN models USING(mint)
      WHERE graduated=0 AND checked>0 AND checked>? AND json_extract(body,'$.config')=models.config
      AND json_extract(body,'$.payer')=? AND json_extract(body,'$.status')='awaiting_signature'`).all(now()-30000,payer)
    if (!jobs.length) return {payer,items:[]}
    const height=Number(await rpc('getBlockHeight',[{commitment:'confirmed'}]))
    if(!Number.isSafeInteger(height) || height<=0) throw new Fault('PENDING','The current block height is unavailable.',503)
    const items=jobs.map(({body})=>JSON.parse(body)).map(j=>({...j,remainingBlocks:j.lastValidBlockHeight-height}))
    return {payer,items:items.filter(j=>j.remainingBlocks>15)}
  }
  return {...worker,tick:worker.automatic?worker.tick:tick,list,prepare,pending}
}
