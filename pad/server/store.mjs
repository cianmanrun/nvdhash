import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { feePolicy } from '../launch/config.mjs'
import { settingsFor } from './terms.mjs'

export const json = value => JSON.stringify(value, (_, x) => typeof x === 'bigint' ? x.toString() : x)
export function atomic(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const value = fn(); db.exec('COMMIT'); return value }
  catch (e) { db.exec('ROLLBACK'); throw e }
}
export function database(dir) {
  const db = new DatabaseSync(dir ? join(dir, 'pad.sqlite') : ':memory:')
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS records(tx TEXT PRIMARY KEY,slot INTEGER,at INTEGER,final INTEGER);
    CREATE TABLE IF NOT EXISTS launch_terms(mint TEXT PRIMARY KEY,body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS unsettled ON records(final,slot);
    CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,tx TEXT REFERENCES records ON DELETE CASCADE,
      idx INTEGER,slot INTEGER,at INTEGER,mint TEXT,kind TEXT,data TEXT,UNIQUE(tx,idx));
    CREATE INDEX IF NOT EXISTS byMint ON events(mint,slot,id);
    CREATE TABLE IF NOT EXISTS models(mint TEXT PRIMARY KEY,name TEXT,symbol TEXT,creator TEXT,params TEXT,createdAt INTEGER,
      about TEXT,uri TEXT,config TEXT,dbc TEXT,pool TEXT,graduated INTEGER);
    CREATE TABLE IF NOT EXISTS versions(mint TEXT,commitment TEXT PRIMARY KEY,at INTEGER,tx TEXT,card TEXT);
    CREATE INDEX IF NOT EXISTS history ON versions(mint);
    CREATE TABLE IF NOT EXISTS trades(id INTEGER PRIMARY KEY,mint TEXT,time INTEGER,slot INTEGER,side TEXT,amount TEXT,sol TEXT,
      usd REAL,trader TEXT,tx TEXT);
    CREATE INDEX IF NOT EXISTS tape ON trades(mint,time,slot,id);
    CREATE INDEX IF NOT EXISTS tradeSignature ON trades(tx);
    CREATE TABLE IF NOT EXISTS minutes(mint TEXT,time INTEGER,o REAL,h REAL,l REAL,c REAL,v REAL,PRIMARY KEY(mint,time));
    CREATE TABLE IF NOT EXISTS prices(mint TEXT PRIMARY KEY,pool TEXT,sol REAL,liquidity REAL,progress REAL,at INTEGER);
    CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,mint TEXT,at INTEGER,kind TEXT,lamports INTEGER,tx TEXT,
      ref TEXT,details TEXT);
    CREATE INDEX IF NOT EXISTS entries ON ledger(mint,id);
    CREATE INDEX IF NOT EXISTS reference ON ledger(mint,ref);
    CREATE TRIGGER IF NOT EXISTS immutable1 BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT,'append only'); END;
    CREATE TRIGGER IF NOT EXISTS immutable2 BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT,'append only'); END;`)
  // 旧库只有带汇率的分钟线。升级只重建行情投影，不重放发行、预付或领取。
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sol_minutes'").get()) atomic(db,()=>{
    db.exec(`CREATE TABLE sol_minutes(mint TEXT,time INTEGER,o REAL,h REAL,l REAL,c REAL,v REAL,
      missingH REAL,missingL REAL,missingV REAL,PRIMARY KEY(mint,time))`)
    for (const {mint,t} of db.prepare('SELECT DISTINCT mint,time-time%60 t FROM trades').iterate()) minute(db,mint,t)
  })
  return db
}

function minute(db, mint, time) {
  const t = Math.floor(time / 60) * 60
  const rows = db.prepare('SELECT sol,amount,usd FROM trades WHERE mint=? AND time>=? AND time<? ORDER BY time,slot,id').all(mint,t,t+60)
  const range = () => ({ h:0,l:Infinity,v:0 })
  const sol=range(), usd=range(), missing=range()
  function add(bar,price,volume) {
    bar.h=Math.max(bar.h,price); bar.l=Math.min(bar.l,price); bar.v+=volume
  }
  // 单独保留缺报价部分的区间和成交额。恢复时只折算这部分，不覆盖原成交汇率。
  for (const [i,r] of rows.entries()) {
    const p=r.sol/r.amount, dollar=r.usd>0 ? p*r.usd : null
    if (!i) { sol.o=p; usd.o=dollar }
    sol.c=p; usd.c=dollar
    add(sol,p,+r.sol)
    if (dollar) add(usd,dollar,r.sol*r.usd)
    else add(missing,p,+r.sol)
  }
  db.prepare('INSERT OR REPLACE INTO sol_minutes VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(mint,t,sol.o,sol.h,sol.l,sol.c,sol.v,missing.h,missing.v ? missing.l : null,missing.v)
  if (usd.v) db.prepare('INSERT OR REPLACE INTO minutes VALUES(?,?,?,?,?,?,?)').run(mint,t,usd.o,usd.h,usd.l,usd.c,usd.v)
}

export function projection(db, config) {
  const policy=feePolicy(config.fee)

  // 追加冲正，保留原领取凭证。一笔签名可同时包含多个模型或多条领取指令。
  function reconcile(mint, at) {
    const want = new Map(), net = new Map()
    const model = db.prepare('SELECT * FROM models WHERE mint=?').get(mint)
    const migration = db.prepare("SELECT data FROM events WHERE mint=? AND kind='migration' ORDER BY slot DESC,id DESC LIMIT 1").get(mint)
    const launch=db.prepare("SELECT data,tx FROM events WHERE mint=? AND kind='launch' ORDER BY slot,id LIMIT 1").get(mint)
    const share=launch && (JSON.parse(launch.data).creatorPct??38)
    const position=migration && share<100 && JSON.parse(migration.data).positions?.[share<50?0:1]
    if (model) for (const row of db.prepare("SELECT * FROM events WHERE mint=? AND kind IN ('fee','migrationFee','launch') ORDER BY slot,id").iterate(mint)) {
      const e = JSON.parse(row.data)
      if (!validPool(model,e)) continue
      if (row.kind==='launch' && (!e.prepay || row.tx!==launch.tx)) continue
      if (row.kind==='migrationFee' && (e.pool!==model.dbc || e.config!==model.config)) continue
      if (row.kind==='fee' && e.pool!==model.dbc && (!position || e.position!==position)) continue
      want.set(row.tx + ':' + row.idx, { ...row, ...e })
    }
    // 独立充值与额度订单只在 finalized 后落账，不能因重放发行或成交而冲掉。
    const q = db.prepare(`SELECT ref,tx,sum(lamports) n,
      sum(coalesce(CAST(json_extract(details,'$.platformRevenueLamports') AS INTEGER),0)) revenue
      FROM ledger WHERE mint=? AND tx IS NOT NULL AND kind NOT IN ('api','topup') GROUP BY ref`)
    q.setReadBigInts(true)
    for (const r of q.all(mint)) net.set(r.ref,r)
    for (const ref of new Set([...want.keys(),...net.keys()])) {
      const e = want.get(ref), old = net.get(ref)
      const delta = BigInt(e?.prepay?.lamports ?? e?.computeLamports ?? 0) - (old?.n || 0n)
      const revenue=BigInt(e?.platformRevenueLamports??0)-(old?.revenue||0n)
      if (!delta && !revenue) continue
      const kind=!e?'reversal':e.kind==='launch'?'prepay':e.kind==='migrationFee'?'migration':revenue?'trading':'credit'
      const details=e ? {pool:e.pool,position:e.position,platformLamports:e.platformLamports,computeLamports:String(delta),
        slot:e.slot,prepay:e.prepay,recipient:e.recipient} : {reason:'rollback'}
      if (revenue) details.platformRevenueLamports=String(revenue)
      db.prepare('INSERT INTO ledger(mint,at,kind,lamports,tx,ref,details) VALUES(?,?,?,?,?,?,?)')
        .run(mint,e?.at??at,kind,delta,e?.tx??old.tx,ref,json(details))
    }
  }
  const validPool = (m,e) => e.pool === m.dbc || e.pool === m.pool
  function project(row) {
    const { mint, kind, tx, at, slot, id } = row, e = JSON.parse(row.data)
    let model = db.prepare('SELECT * FROM models WHERE mint=?').get(mint)
    if (kind === 'launch' && !model) {
      const { card, name, symbol, about, uri, pool } = e
      if (db.prepare('SELECT 1 FROM versions WHERE commitment=?').get(card.commitment)) return
      db.prepare('INSERT INTO models VALUES(?,?,?,?,?,?,?,?,?,?,?,0)').run(mint,name,symbol,card.owner,card.params,at,about,uri,e.config,pool,pool)
      db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)').run(mint,card.commitment,card.at,tx,json(card))
    }
    if (!model) return
    if (kind === 'version' && e.card.owner === model.creator && e.card.params === model.params)
      db.prepare('INSERT OR IGNORE INTO versions VALUES(?,?,?,?,?)').run(mint,e.card.commitment,e.card.at,tx,json(e.card))
    if (kind === 'migration' && e.from === model.dbc)
      db.prepare('UPDATE models SET pool=?,graduated=1 WHERE mint=?').run(e.pool,mint)
    if (kind === 'trade' && validPool(model,e)) {
      db.prepare('INSERT INTO trades VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,mint,at,slot,e.side,e.amount,e.sol,e.usd,e.trader,tx)
      minute(db,mint,at)
    }
  }
  function rebuild(mint, at, rollback=false) {
    for (const table of ['models','versions','minutes','sol_minutes','trades']) db.prepare('DELETE FROM ' + table + ' WHERE mint=?').run(mint)
    if (rollback) db.prepare('DELETE FROM prices WHERE mint=?').run(mint)
    for (const r of db.prepare('SELECT * FROM events WHERE mint=? ORDER BY slot,id').all(mint)) project(r)
    reconcile(mint,at)
  }
  function commit({ tx, slot, at, events, final = false }) {
    return atomic(db, () => {
      if (!db.prepare('INSERT OR IGNORE INTO records VALUES(?,?,?,?)').run(tx,slot,at,+final).changes) return false
      const refresh = new Set(), fees = new Set()
      for (const [idx,e] of events.entries()) {
        const { mint, kind } = e
        if (kind==='launch') e.creatorPct??=policy.creatorPct
        if (kind==='migrationFee') fees.add(mint)
        if (kind === 'fee') {
          if (policy.legacy && feePolicy(settingsFor(db,config,mint).fee).legacy)
            e.computeLamports ??= String(BigInt(e.platformLamports)*4n/5n)
          else { e.computeLamports='0'; e.platformRevenueLamports=String(e.platformLamports) }
          fees.add(mint)
        }
        if (kind === 'launch' || kind === 'migration' || db.prepare('SELECT 1 FROM events WHERE mint=? AND slot>? LIMIT 1').get(mint,slot)) refresh.add(mint)
        const data = json(e)
        const { lastInsertRowid:id } = db.prepare('INSERT INTO events(tx,idx,slot,at,mint,kind,data) VALUES(?,?,?,?,?,?,?)').run(tx,idx,slot,at,mint,kind,data)
        if (!refresh.has(mint)) project({ tx,idx,slot,at,mint,kind,data,id })
      }
      for (const mint of refresh) rebuild(mint,at)
      for (const mint of fees) if (!refresh.has(mint)) reconcile(mint,at)
      return true
    })
  }
  function rollback(tx, at) {
    atomic(db, () => {
      const touched = db.prepare('SELECT DISTINCT mint FROM events WHERE tx=?').all(tx)
      db.prepare('DELETE FROM records WHERE tx=?').run(tx)
      for (const { mint } of touched) rebuild(mint,at,true)
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='scans'").get())
        db.prepare('UPDATE scans SET head=NULL,before=NULL,top=NULL WHERE head=? OR top=? OR before=?').run(tx,tx,tx)
    })
  }
  return { commit,rollback }
}
