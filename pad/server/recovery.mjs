import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { unbase58 } from '../../app/pool/wire.mjs'
import { Fault, isMint, sha } from '../../server/common.mjs'
import { checkCard } from './issuance.mjs'
import { atomic,json } from './store.mjs'
import { launchTerms,settingsFor } from './terms.mjs'
import { asRpc } from '../launch/common.mjs'
import { budget,launchPrice,priorityFee,readBudget,units } from '../launch/priority.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const kit=()=>load('@solana/kit')
const decode=s=>kit().getTransactionDecoder().decode(Buffer.from(s,'base64'))
const address=s=>isMint(s) && unbase58(s).length===32
const signature=s=>typeof s==='string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s) && unbase58(s).length===64
const invalid=()=>new Fault('INVALID_INPUT','The creator, mint or transaction signature is invalid.')
const blocked=()=>new Fault('PENDING','The previous launch transaction has not been resolved.',409)
const unavailable=()=>new Fault('RECOVERY_UNAVAILABLE','The launch recovery record could not be verified.',503)
const ensure=ok=>{ if (!ok) throw unavailable() }
const height=x=>{ ensure((typeof x==='bigint'||typeof x==='number') && Number.isSafeInteger(Number(x)) && x>=0); return Number(x) }

// 只记录已验签的第二笔。即使发送超时或进程退出，也能用同一签名核对状态。
export function noteAttempt(db,bytes,tx) {
  if (bytes[0]!==2 || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='launch_recovery'").get()) return
  db.prepare('UPDATE launch_recovery SET attempt=? WHERE hash=? AND sealed IS NOT NULL').run(tx,sha(bytes.subarray(129)))
}

// 本机密封密钥与 SQLite 分开保管，丢失后不得替已有记录生成另一把密钥。
function secret(dir,db) {
  const path=join(dir,'.launch-recovery-key')
  try {
    try { return readFileSync(path) } catch (e) {
      if (e.code!=='ENOENT' || db.prepare('SELECT 1 FROM launch_recovery WHERE sealed IS NOT NULL LIMIT 1').get()) throw e
    }
    try { writeFileSync(path,randomBytes(32),{mode:0o600,flag:'wx',flush:true}) }
    catch(e) { if (e.code!=='EEXIST') throw e }
    return readFileSync(path)
  } catch { throw unavailable() }
}
const aad=row=>Buffer.from(json(['selora-launch-v1',row.mint,row.creator,row.hash,row.config,row.commitment]))
function seal(key,row,seed,data) {
  const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(aad(row))
  return Buffer.concat([iv,cipher.update(seed),cipher.update(json(data)),cipher.final(),cipher.getAuthTag()])
}
function open(key,row) {
  try {
    const b=row.sealed, cipher=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
    cipher.setAAD(aad(row))
    cipher.setAuthTag(b.subarray(-16))
    const plain=cipher.update(b.subarray(12,-16))
    try { cipher.final(); return {...JSON.parse(plain.subarray(32).toString()),seed:Buffer.from(plain.subarray(0,32))} }
    finally { plain.fill(0) }
  } catch { throw unavailable() }
}

export function recovery({db,dir,chain,rpc,config,machines,now=Date.now}) {
  db.exec(`CREATE TABLE IF NOT EXISTS launch_recovery(
      mint TEXT PRIMARY KEY, creator TEXT NOT NULL, hash TEXT UNIQUE NOT NULL, attempt TEXT, sealed BLOB, created INTEGER NOT NULL,
      config TEXT NOT NULL, commitment TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_launch_owner ON launch_recovery(creator,created) WHERE sealed IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS retire_launch_key AFTER UPDATE OF final ON records WHEN NEW.final=1
    BEGIN
      UPDATE launch_recovery SET sealed=NULL WHERE mint IN (SELECT mint FROM events WHERE tx=NEW.tx AND kind='launch');
    END;
    CREATE TRIGGER IF NOT EXISTS retire_final_launch_key AFTER INSERT ON events
    WHEN NEW.kind='launch' AND EXISTS(SELECT 1 FROM records WHERE tx=NEW.tx AND final=1)
    BEGIN
      UPDATE launch_recovery SET sealed=NULL WHERE mint=NEW.mint;
    END;`)
  const key=()=>{ const k=secret(dir,db); ensure(k.length===32); return k }
  const indexed=row=>db.prepare('SELECT 1 FROM models WHERE mint=? UNION ALL SELECT 1 FROM versions WHERE commitment=?')
    .get(row.mint,row.commitment)
  // 先批量筛掉从未发送过配置交易的记录，避免逐条解密和查询签名历史。
  async function candidates(creator,commitment=null) {
    const rows=db.prepare(`SELECT mint,config FROM launch_recovery WHERE creator=? AND sealed IS NOT NULL
      AND (? IS NULL OR commitment=?) AND mint NOT IN (SELECT mint FROM models) ORDER BY created DESC`)
      .all(creator,commitment,commitment)
    const result=[]
    for (let i=0;i<rows.length;i+=100) {
      const group=rows.slice(i,i+100)
      const {value}=await rpc('getMultipleAccounts',[group.map(r=>r.config),
        {commitment:'confirmed',encoding:'base64',dataSlice:{offset:0,length:0}}])
      ensure(Array.isArray(value) && value.length===group.length && value.every(a=>a===null || address(a?.owner)))
      group.forEach((row,j)=>{ if (value[j]) result.push(row.mint) })
    }
    return result
  }
  async function prepare(input) {
    const {creator,card:{commitment}}=input
    if ((await candidates(creator,commitment)).length)
      throw new Fault('LAUNCH_INCOMPLETE','The previous launch must be resolved before another configuration can be created.',409)
    const seed=randomBytes(32)
    try {
      const signer=await kit().createKeyPairSignerFromPrivateKeyBytes(seed)
      const terms=launchTerms(config,commitment,input.verifiedBytes)
      const settings={...config,...terms}
      const result=await chain.prepare(input,signer,settings), {mint,transactions}=result
      ensure(mint===signer.address && transactions.length===2)
      const hash=sha(decode(transactions[1]).messageBytes)
      const {prepayment}=await import('../launch/payment.mjs')
      const split=input.split===true
      const sealed=seal(key(),{mint,creator,hash,config:result.config,commitment},seed,
        {input:{...input,verifiedBytes:undefined},result,cost:prepayment(settings,commitment),...split && {withheld:true}})
      atomic(db,()=>{
        db.prepare('INSERT INTO launch_terms VALUES(?,?)').run(mint,json(terms))
        db.prepare('INSERT INTO launch_recovery(mint,creator,hash,sealed,created,config,commitment) VALUES(?,?,?,?,?,?,?)')
          .run(mint,creator,hash,sealed,now(),result.config,commitment)
      })
      return split?{...result,split,transactions:[transactions[0]]}:result
    } finally { seed.fill(0) }
  }

  async function inspect(row,data,hint) {
    const {input,result:r}=data, {mint,creator}=row, [setup,second]=r.transactions.map(decode)
    const {card}=input, {pool}=r
    ensure(sha(second.messageBytes)===row.hash && mint===r.mint && creator===input.creator && creator===card.owner)
    const {prepayment}=await import('../launch/payment.mjs')
    const original=settingsFor(db,config,mint)
    ensure(json(data.cost)===json(prepayment(original,card.commitment)))
    const payer=await kit().getPublicKeyFromAddress(creator)
    const matches=(tx,msg)=>signature(tx) && kit().verifySignature(payer,unbase58(tx),msg.messageBytes)
    let tx=row.attempt??hint??null
    if (hint && !(await matches(hint,second))) throw invalid()
    if (tx) ensure(await matches(tx,second))
    const last=height(Number(r.lastValidBlockHeight))
    const summary={mint,creator,config:r.config,pool,name:input.name,symbol:input.symbol,prepayLamports:data.cost.lamports,
      initialBuySol:input.initialBuySol??0,stagedWsol:r.stagedWsol,lastValidBlockHeight:last}
    const view={commitment:'confirmed'}, withheld=data.withheld===true
    const state=status=>({item:{...summary,status,tx},view})
    // 仅未交付的第二笔可跳过旧哈希的过期判定。旧记录缺少标志，一律视为已交付。
    let expired,valid
    if (withheld) ensure(input.split===true && !tx)
    else {
      expired=height(await rpc('getBlockHeight',[{commitment:'finalized'}]))>last
      valid=await rpc('isBlockhashValid',[r.blockhash,{commitment:expired?'finalized':view.commitment}])
      ensure(typeof valid?.value==='boolean')
      view.minContextSlot=height(valid.context?.slot)
    }
    const snapshot=await rpc('getMultipleAccounts',[[r.config,mint,pool],{...view,encoding:'base64'}])
    ensure(height(snapshot?.context?.slot)>=(view.minContextSlot??0) && snapshot?.value?.length===3)
    const [account,token,curve]=snapshot.value
    if (account===null) return null
    ensure(account?.owner===config.dbcProgram && !account.executable && account.data?.[1]==='base64')
    const dbc=load('@meteora-ag/dynamic-bonding-curve-sdk'), {matchConfig}=await import('../launch/config.mjs')
    const bytes=Buffer.from(account.data[0],'base64')
    ensure(bytes.length===dbc.getPoolConfigSize() &&
      Object.values(matchConfig(dbc.getPoolConfigDecoder().decode(bytes),card.params,original)).every(Boolean) &&
      pool===await dbc.deriveDbcPoolAddress(config.quote,mint,r.config))
    checkCard(card,machines())
    view.minContextSlot=height(snapshot.context.slot)
    async function history(address) {
      const rows=await rpc('getSignaturesForAddress',[address,{...view,limit:64}])
      ensure(Array.isArray(rows) && rows.every(i=>signature(i?.signature) && i.err!==undefined))
      return rows
    }
    // 第一笔的钱包签名覆盖完整消息，包括可能已前移的 WSOL 备款。
    const first=await history(r.config)
    if (withheld && !first.length) return state('pending')
    let confirmed=false
    for (const i of first) if (i.err===null && await matches(i.signature,setup)) { confirmed=true; break }
    ensure(confirmed)
    const [mints,pools]=await Promise.all([history(mint),history(pool)])
    for (const i of [...mints,...pools]) if (await matches(i.signature,second)) { tx=i.signature; break }
    if (token!==null || curve!==null) {
      ensure(token && curve && token.owner===load('@solana-program/token').TOKEN_PROGRAM_ADDRESS && curve.owner===config.dbcProgram)
      return state('landed')
    }
    if ([mints,pools].some(rows=>rows.length>=64 || rows.some(i=>i.err===null))) return state('pending')
    if (withheld) return state(tx?'pending':'active')
    if (tx) {
      const status=await rpc('getSignatureStatuses',[[tx],{searchTransactionHistory:true}])
      ensure(height(status?.context?.slot)>=view.minContextSlot && status?.value?.length===1)
      const s=status.value[0], seen=[mints,pools].map(rows=>rows.some(i=>i.signature===tx))
      if (s!==null) {
        if (!s?.err || s.confirmationStatus!=='finalized' || !seen.every(Boolean)) return state('pending')
        return state('failed')
      }
      if (seen.some(Boolean)) return state('pending')
    }
    if (expired===valid.value) return state('pending')
    return state(expired?'expired':'active')
  }

  async function list(creator) {
    if (!address(creator)) throw invalid()
    const items=[]
    for (const mint of await candidates(creator)) {
      const row=db.prepare('SELECT * FROM launch_recovery WHERE mint=? AND sealed IS NOT NULL').get(mint)
      if (!row || indexed(row)) continue
      const data=open(key(),row)
      data.seed.fill(0)
      const item=(await inspect(row,data))?.item
      if (item) items.push(item)
    }
    return {creator,items}
  }
  async function resume({mint,creator,tx}) {
    if (!address(mint) || !address(creator) || (tx!=null && !signature(tx))) throw invalid()
    const row=db.prepare('SELECT * FROM launch_recovery WHERE mint=? AND creator=?').get(mint,creator)
    if (!row) throw new Fault('NOT_FOUND','The launch record was not found.',404)
    const complete=()=>new Fault('ALREADY_LAUNCHED','The model launch is already on chain.',409)
    if (!row.sealed || indexed(row)) throw complete()
    const k=key(), data=open(k,row)
    try {
      const inspection=await inspect(row,data,tx), status=inspection?.item.status
      if (status==='landed') throw complete()
      if (!status || status==='pending') throw blocked()
      const r=data.result, reused=status==='active' && !data.withheld
      let {hash,sealed}=row
      if (!reused) {
        const signer=await kit().createKeyPairSignerFromPrivateKeyBytes(data.seed)
        ensure(signer.address===mint)
        const second=decode(r.transactions[1]), msg=kit().getCompiledTransactionMessageDecoder().decode(second.messageBytes)
        ensure(msg.lifetimeToken===r.blockhash && msg.staticAccounts[0]===creator && msg.staticAccounts[1]===mint)
        const previous=readBudget(msg)
        if(previous && !data.withheld) {
          const kind=r.initialQuote?'initial':'launch', price=await launchPrice(asRpc(rpc))
          ensure(previous.limit===units[kind])
          msg.instructions[1].data=budget(kind,price)[1].data
          const delta=priorityFee(kind,price)-priorityFee(kind,previous.price)
          r.networkLamports+=delta
          r.priorityLamports+=delta
          r.microLamportsPerCu=price
        }
        // 报价、验链完成后再取哈希，节点视图不能早于已核验配置的快照。
        const fresh=(await rpc('getLatestBlockhash',[inspection.view]))?.value
        if (!address(fresh?.blockhash) || fresh.blockhash===r.blockhash ||
            height(fresh.lastValidBlockHeight)<=Number(r.lastValidBlockHeight)) throw blocked()
        const messageBytes=kit().getCompiledTransactionMessageEncoder().encode({...msg,lifetimeToken:fresh.blockhash})
        const signed=await kit().partiallySignTransactionWithSigners([signer],{messageBytes,signatures:{[creator]:null,[mint]:null}})
        r.transactions[1]=kit().getBase64EncodedWireTransaction(signed)
        r.blockhash=fresh.blockhash
        r.lastValidBlockHeight=height(fresh.lastValidBlockHeight)
        hash=sha(messageBytes)
        // 与新消息摘要在同一次条件更新中撤销 withheld，响应丢失或重启后只返回原消息。
        sealed=seal(k,{...row,hash},data.seed,{input:data.input,result:r,cost:data.cost})
      }
      // 只有一个进程可以更新原消息，广播和收录的竞态也要挡住。
      if (indexed(row) || !db.prepare(`UPDATE launch_recovery SET hash=?,attempt=?,sealed=?
        WHERE mint=? AND hash=? AND attempt IS ? AND sealed IS NOT NULL`)
        .run(hash,reused?row.attempt:null,sealed,mint,row.hash,row.attempt).changes) throw blocked()
      return {...r,transactions:[r.transactions[1]],uri:data.input.uri,card:data.input.card,reused}
    } finally { data.seed.fill(0) }
  }
  return {prepare,list,resume}
}
