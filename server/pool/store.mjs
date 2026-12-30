import { createCipheriv, createDecipheriv, randomBytes, createHmac, timingSafeEqual } from 'node:crypto'
import { check, bin, fixed } from './protocol.mjs'

export function store(db, key) {
  check(key?.length===32,'STORAGE')
  key=Buffer.from(key)
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,status TEXT NOT NULL,box BLOB,tx TEXT,slot INTEGER,code TEXT);
    CREATE TABLE IF NOT EXISTS claims(tag BLOB PRIMARY KEY,id TEXT);
    CREATE TABLE IF NOT EXISTS cleanup(tag TEXT PRIMARY KEY,box BLOB);
    CREATE TABLE IF NOT EXISTS maintenance(k TEXT PRIMARY KEY,v TEXT);
    CREATE INDEX IF NOT EXISTS pending_jobs ON jobs(status) WHERE box IS NOT NULL;`)
  const mac = x => createHmac('sha256',key).update(x).digest()
  function seal(id,data) {
    const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',key,iv)
    c.setAAD(Buffer.from(id))
    return Buffer.concat([iv,c.update(JSON.stringify(data)),c.final(),c.getAuthTag()])
  }
  function open(id,box) {
    const d=createDecipheriv('aes-256-gcm',key,box.subarray(0,12))
    d.setAAD(Buffer.from(id))
    d.setAuthTag(box.subarray(-16))
    return JSON.parse(Buffer.concat([d.update(box.subarray(12,-16)),d.final()]).toString())
  }
  const atomic = fn => {
    db.exec('BEGIN IMMEDIATE')
    try { const r=fn(); db.exec('COMMIT'); return r } catch(e) { db.exec('ROLLBACK'); throw e }
  }
  const get=db.prepare('SELECT * FROM jobs WHERE id=?')
  const reserve=db.prepare('INSERT OR IGNORE INTO claims VALUES(?,?)')
  const tag = id=>mac(id).toString('hex')
  // 并发轮询时只允许持有上一版密文的进程占单。撤单成功后旧回调不能重新写入条款。
  function save(row,state,value,tx=null,slot=null) {
    const box=seal(row.id,value)
    check(db.prepare('UPDATE jobs SET status=?,box=?,tx=?,slot=? WHERE id=? AND box=?')
      .run(state,box,tx,slot,row.id,row.box).changes,'BUSY',409)
    row.box=box
  }
  function status(id) {
    const row=get.get(id)
    check(row,'NOT_FOUND',404)
    return {id,status:row.status,...row.tx && {signature:row.tx,slot:row.slot},...row.code && {code:row.code}}
  }
  function claim(j,secret,priority) {
    atomic(()=>{
      if(get.get(j.id)) return
      for(const n of j.nfs) check(reserve.run(mac(n.slice(0,32)),j.id).changes,'DUPLICATE',409)
      const v={body:j.body,priority,cancel:secret && tag(secret)}
      db.prepare("INSERT INTO jobs(id,status,box) VALUES(?,'queued',?)").run(j.id,seal(j.id,v))
    })
    return status(j.id)
  }
  function finish({id,box},state,code,clean={}) {
    atomic(()=>{
      const t=tag('clean'+id)
      if(clean.root || clean.session) db.prepare('INSERT OR REPLACE INTO cleanup VALUES(?,?)').run(t,seal(t,clean))
      check(db.prepare('UPDATE jobs SET status=?,box=NULL,code=? WHERE id=? AND box=?')
        .run(state,code??null,id,box).changes,'BUSY',409)
      db.prepare('DELETE FROM claims WHERE id=?').run(id)
    })
  }
  function cancel(id,secret) {
    const row=get.get(id)
    check(row,'NOT_FOUND',404)
    check(row.status==='held','NOT_HELD',409)
    const v=open(id,row.box)
    check(fixed(secret,32) && timingSafeEqual(bin(v.cancel),mac(secret)),'CANCEL_KEY',403)
    finish(row,'cancelled',null,{root:v.pin,session:v.session})
    return status(id)
  }
  return {claim,status,cancel,save,finish,exists:id=>!!get.get(id),
    active:()=>db.prepare('SELECT id FROM jobs WHERE box IS NOT NULL ORDER BY rowid').all(),
    load(id){const r=get.get(id); if(r?.box) return {...r,v:open(id,r.box)}},
    clean:()=>db.prepare('SELECT * FROM cleanup').all().map(r=>[r.tag,open(r.tag,r.box)]),
    remove:t=>db.prepare('DELETE FROM cleanup WHERE tag=?').run(t),
    since:()=>Number(db.prepare("SELECT v FROM maintenance WHERE k='since'").get()?.v),
    time:t=>db.prepare("INSERT OR REPLACE INTO maintenance VALUES('since',?)").run(String(t)),
    wipe:()=>key.fill(0)}
}
