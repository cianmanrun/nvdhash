import { setTimeout as wait } from 'node:timers/promises'
import { Fault, clean, isMint } from '../../server/common.mjs'
import { checkCard } from './issuance.mjs'
import { atomic, projection, json } from './store.mjs'
import { prepayment,paid } from '../launch/payment.mjs'
import { feePolicy } from '../launch/config.mjs'
import { settingsFor } from './terms.mjs'

const signature = x => typeof x === 'string' && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(x)
const txOptions = { encoding:'json', maxSupportedTransactionVersion:1, commitment:'confirmed' }
const positive = n => Number.isFinite(+n) && +n > 0
const canonical = x => typeof x === 'string' && /^(0|[1-9]\d{0,18})$/.test(x) && BigInt(x) <= 9223372036854775807n

export function indexer({ db, rpc, config, chain, issue, machines, now, usd, signal, notify }) {
  const store = projection(db,config), active = new Map(), time = () => Math.floor(now()/1000)
  db.exec(`CREATE TABLE IF NOT EXISTS scans(address TEXT PRIMARY KEY,head TEXT,before TEXT,top TEXT,due INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY,address TEXT,tx TEXT,UNIQUE(address,tx));
    CREATE TABLE IF NOT EXISTS configs(address TEXT PRIMARY KEY);`)

  async function validate(x) {
    const out = []
    if (x.meta.err) return out
    const signers = x.transaction.message.accountKeys.filter((k,i) => k.signer ?? (i < x.transaction.message.header.numRequiredSignatures)).map(k => k.pubkey || k)
    const events = await chain.events(x,{ db, config, rpc, machines:machines() })
    for (const e of events) {
      if (e.kind==='migrationFee' && e.role==='platform' &&
          config.platformWallet && e.recipient===config.platformWallet && isMint(e.pool) && isMint(e.config) && canonical(e.lamports)) {
        // 领取指令不含模型 mint，冷启动时可能先扫到领取，必须用原曲线账户反查。
        const row=db.prepare('SELECT mint FROM models WHERE dbc=? AND config=?').get(e.pool,e.config)
        const mint=row?.mint??await chain.migrationMint(e.pool,e.config)
        if (isMint(mint)) out.push({kind:e.kind,mint,pool:e.pool,config:e.config,recipient:e.recipient,computeLamports:e.lamports})
        continue
      }
      const { kind, mint, pool } = e
      if (!isMint(mint)) continue
      if (kind === 'launch' || kind === 'version') {
        const version = kind === 'version'
        let proof,settings
        if (!version) {
          if (!isMint(pool) || !isMint(e.config) || !config.platformWallet) continue
          settings=settingsFor(db,config,mint)
          proof = await chain.verify(mint,rpc,{ transaction:x, event:e, config,settings, machines:machines() })
          if (proof?.ok !== true || (proof.pool && proof.pool !== pool) || (proof.config && proof.config !== e.config)) continue
        }
        let card
        try { card = checkCard(e.card ?? proof?.card,machines()) }
        catch (err) { if (err instanceof Fault) continue; throw err }
        if (!signers.includes(card.owner) || (e.creator && e.creator !== card.owner)) continue
        if (version) {
          // 只接受解析器从链上恢复并与 mint 绑定的 memo，不信任 confirm 的请求体。
          out.push({ kind, mint, card }); continue
        }
        const draft = issue.pending(mint), uri = e.uri ?? proof.uri ?? ''
        if (draft && (uri !== draft.uri || json(card) !== json(draft.card))) continue
        const name = clean(draft?.name ?? e.name ?? proof.name).trim(), symbol = clean(draft?.symbol ?? e.symbol ?? proof.symbol).trim()
        if (!name || !symbol || /[<>]/.test(name + symbol)) continue
        let prepay
        if (settings.fee.prepay?.enabled) {
          try { prepay=prepayment(settings,card.commitment) } catch { continue }
          if(!paid(x,card.owner,config.platformWallet,prepay.lamports,prepay.memo)) continue
        }
        out.push({ kind,mint,pool,card,config:e.config,uri,name,symbol,about:draft?.about ?? '',verified:proof.ok,prepay,
          creatorPct:feePolicy(settings.fee).creatorPct })
      } else if (kind === 'trade' && isMint(pool) && ['buy','sell'].includes(e.side) && positive(e.sol) && positive(e.amount)) {
        out.push({ kind,mint,pool,side:e.side,sol:String(e.sol),amount:String(e.amount),usd:usd(x.blockTime),trader:isMint(e.trader) ? e.trader : null })
      } else if (kind === 'migration' && isMint(e.from) && isMint(pool)) {
        out.push({ kind,mint,pool,from:e.from,positions:e.positions })
      } else if (kind==='graduation' && isMint(pool) && canonical(e.quoteReserve)) {
        out.push({ kind,mint,pool,quoteReserve:e.quoteReserve })
      } else if (kind === 'fee' && e.role!=='creator' && isMint(pool) && config.platformWallet && e.recipient === config.platformWallet && canonical(String(e.platformLamports))) {
        const n = e.computeLamports == null ? null : String(e.computeLamports)
        if (n !== null && (!canonical(n) || BigInt(n) > BigInt(e.platformLamports))) throw Error('Invalid fee split')
        out.push({ kind,mint,pool,position:e.position,platformLamports:String(e.platformLamports),computeLamports:n })
      }
    }
    // 首买与发行在同一笔内。发行未通过核验时，不能单独提交首买并占用整笔签名。
    const rejected=new Set(events.filter(e=>e.kind==='launch' && !out.some(r=>r.kind==='launch' && r.mint===e.mint)).map(e=>e.mint))
    return out.filter(e=>!rejected.has(e.mint))
  }
  async function ingest(tx) {
    if (db.prepare('SELECT 1 FROM records WHERE tx=?').get(tx)) return true
    if (active.has(tx)) return active.get(tx)
    const run = (async () => {
      const x = await rpc('getTransaction',[tx,txOptions])
      if (!x) return false
      if (x.transaction?.signatures?.[0] !== tx || !x.meta || !Number.isSafeInteger(x.slot)) throw Error('Invalid transaction response')
      const events = await validate(x)
      if (events.length && !Number.isSafeInteger(x.blockTime)) throw Error('Missing block time')
      if (events.length && store.commit({ tx,slot:x.slot,at:x.blockTime,events })) notify(new Set(events.map(e=>e.mint)),{tx})
      return true
    })().finally(() => active.delete(tx))
    active.set(tx,run)
    return run
  }
  async function confirm({ mint, tx, signature: sig, commitment }, version) {
    tx ??= sig
    if (!isMint(mint) || !signature(tx)) throw new Fault('INVALID_INPUT','The mint address or transaction signature is invalid.')
    for (let i=0; i<6; i++) {
      if (await ingest(tx)) {
        const row = db.prepare('SELECT * FROM events WHERE mint=? AND tx=? AND kind=?').get(mint,tx,version?'version':'launch')
        const card = row && JSON.parse(row.data).card
        if (!card || (commitment && commitment !== card.commitment) ||
          !db.prepare('SELECT 1 FROM versions WHERE mint=? AND tx=? AND commitment=?').get(mint,tx,card.commitment))
          throw new Fault('NOT_VERIFIED','The transaction does not register the specified model certificate.',422)
        return { mint,tx,commitment:card.commitment }
      }
      await wait(500,undefined,{signal})
    }
    throw new Fault('PENDING','The transaction has not reached confirmed status.',409)
  }

  async function discover() {
    // PoolConfig 的 quoteMint 与 feeClaimer 紧跟 8 字节的 Anchor discriminator。
    const filters = [[0,Buffer.from([26,108,14,123,116,230,129,43]).toString('base64'),'base64'],[8,config.quote],[40,config.platformWallet]]
      .map(([offset,bytes,encoding='base58']) => ({ memcmp:{ offset,bytes,encoding } }))
    const list = await rpc('getProgramAccounts',[config.dbcProgram,{ filters,commitment:'confirmed',encoding:'base64',dataSlice:{offset:0,length:0} }])
    for (const { pubkey } of list) if (isMint(pubkey)) db.prepare('INSERT OR IGNORE INTO configs VALUES(?)').run(pubkey)
  }
  // 页游标与待处理签名一起写入。最早一笔还没成功时，绝不把整页标记为完成。
  const due = new Map(), register=db.prepare('INSERT OR IGNORE INTO scans(address) VALUES(?)')
  const cursorFor=db.prepare('SELECT * FROM scans WHERE address=?')
  const unlisted=db.prepare('SELECT address FROM configs WHERE address NOT IN (SELECT config FROM models)')
  const listed=db.prepare('SELECT mint FROM models')
  async function scan(address, period=3000, limit=24) {
    if (!due.has(address)) register.run(address)
    const cursor = cursorFor.get(address)
    due.set(address,now()+period)
    if (cursor.before || !cursor.top) {
      const opt = { commitment:'confirmed',limit:500 }
      if (cursor.head) opt.until = cursor.head
      if (cursor.before) opt.before = cursor.before
      const rows = await rpc('getSignaturesForAddress',[address,opt])
      if (!Array.isArray(rows) || rows.some(r=>!signature(r.signature))) throw Error('Invalid signatures')
      if (!rows.length && !cursor.top) return
      const before = rows.length === opt.limit ? rows.at(-1).signature : null
      atomic(db, () => {
        for (const r of rows) if (!r.err) db.prepare('INSERT OR IGNORE INTO queue(address,tx) VALUES(?,?)').run(address,r.signature)
        db.prepare('UPDATE scans SET before=?,top=coalesce(top,?),due=0 WHERE address=?').run(before,rows[0]?.signature ?? null,address)
      })
      if (before) { due.set(address,0); return }
    }
    for (const r of db.prepare('SELECT id,tx FROM queue WHERE address=? ORDER BY id DESC LIMIT ?').all(address,limit)) {
      if (!await ingest(r.tx)) {
        // 分叉上的待扫签名可能永久消失，保留上次已完成的 head，重新取本页。
        atomic(db, () => {
          db.prepare('DELETE FROM queue WHERE address=?').run(address)
          db.prepare('UPDATE scans SET before=NULL,top=NULL WHERE address=?').run(address)
        })
        return
      }
      db.prepare('DELETE FROM queue WHERE id=?').run(r.id)
    }
    if (!db.prepare('SELECT 1 FROM queue WHERE address=?').get(address))
      db.prepare('UPDATE scans SET head=top,top=NULL WHERE address=?').run(address)
    else due.set(address,now()+500)
  }
  const missingStatus=new Set()
  async function settle() {
    const recent = db.prepare('SELECT * FROM records WHERE final=0 ORDER BY slot LIMIT 256').all()
    if (!recent.length) return
    const { value } = await rpc('getSignatureStatuses',[recent.map(r=>r.tx),{searchTransactionHistory:true}])
    if (value?.length !== recent.length) throw Error('Invalid statuses')
    let root
    for (const [i,r] of recent.entries()) {
      const s = value[i]
      if (s && !s.err && s.slot === r.slot) {
        missingStatus.delete(r.tx)
        if (s.confirmationStatus === 'finalized') db.prepare('UPDATE records SET final=1 WHERE tx=?').run(r.tx)
        continue
      }
      root ??= await rpc('getSlot',[{commitment:'finalized'}])
      if (root < r.slot) continue
      // 单次 null 也可能来自滞后节点。用已定根的区块签名表再次核对。
      const slots = await rpc('getBlocks',[r.slot,r.slot,{commitment:'finalized'}])
      if (!Array.isArray(slots)) continue
      if (slots.length) {
        const block = await rpc('getBlock',[r.slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:1}])
        if (!Array.isArray(block?.signatures)) continue
        if (block.signatures.includes(r.tx)) {
          if (missingStatus.has(r.tx)) {
            const x=await rpc('getTransaction',[r.tx,{...txOptions,commitment:'finalized'}])
            if(x?.slot===r.slot && x.meta?.err===null && x.transaction?.signatures[0]===r.tx) {
              db.prepare('UPDATE records SET final=1 WHERE tx=?').run(r.tx)
              missingStatus.delete(r.tx)
            }
          } else missingStatus.add(r.tx)
          continue
        }
      }
      const mints = db.prepare('SELECT mint FROM events WHERE tx=?').all(r.tx).map(e=>e.mint)
      missingStatus.delete(r.tx)
      store.rollback(r.tx,time()); notify(new Set(mints),{rollback:true})
      if (s && !s.err) await ingest(r.tx)
    }
  }
  let nextDiscovery=0, nextSettle=0
  async function tick(picks=[]) {
    if (!config.platformWallet || !chain.events || !machines().length) return
    if (now() >= nextSettle) { nextSettle = now()+12000; await settle() }
    let failure
    if (now() >= nextDiscovery) {
      nextDiscovery = now()+60000
      try { await discover() } catch (e) { failure=e }
    }
    const targets = new Map([[config.platformWallet,12000]])
    for (const r of unlisted.all()) targets.set(r.address,30000)
    // 两种池的成交、迁移、领取和新版 memo 都带 mint。用同一个游标跨过毕业。
    for (const {mint} of listed.all()) {
      const watched=picks.includes(mint)
      targets.set(mint,watched?3000:60000)
      // 进入交易页后别继续等大厅的一分钟扫链周期。
      if (watched && due.get(mint)>now()+3000) due.set(mint,0)
    }
    for(const a of due.keys()) if (!targets.has(a)) due.delete(a)
    const ready = [...targets].filter(([a])=>!(due.get(a)>now())).sort(([a],[b])=>(due.get(a)||0)-(due.get(b)||0))
    for (const [a,ms] of ready.slice(0,6)) {
      signal.throwIfAborted()
      try { await scan(a,ms,8) } catch (e) { failure=e }
    }
    if (failure) throw failure
  }
  return { tick,settle,scan,ingest,confirm,discover }
}
