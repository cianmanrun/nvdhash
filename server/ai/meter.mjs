import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Fault, sha } from '../common.mjs'
import { keccak_256 } from '../../sol/client/noble/sha3.js'
import { count, units } from '../../app/js/ai/meter.js'

export const token = () => randomBytes(32).toString('hex')
export const bad = () => new Fault('INVALID_INPUT', 'The request is invalid.')
const denied = () => new Fault('SESSION', 'An active AI session is required.', 401)
const invalid = () => new Fault('METER', 'The meter could not be verified.', 403)
const proofError = () => new Fault('PROOF', 'The daily proof is invalid.', 403)
const capacity = () => new Fault('CREDIT', 'The available credit is insufficient.', 402)
const hex = x => {
  if (typeof x !== 'string' || !/^(?:0x)?[\da-f]{64}$/i.test(x)) throw bad()
  return x.slice(-64).toLowerCase()
}
function advance(x, n) {
  let a = Buffer.from(x, 'hex')
  for (let i = 0; i < n; i++) a = keccak_256(a)
  return Buffer.from(a).toString('hex')
}
export function reveal(m, pay) {
  const match = /^([1-9]\d{0,3}):((?:0x)?[0-9a-f]{64})$/i.exec(pay)
  if (!match || m.kind !== 'meter') throw invalid()
  const k = +match[1], pre = hex(match[2])
  if (k < m.k || k > m.total || advance(pre, k - m.k) !== m.pre) throw invalid()
  return { k, pre }
}

async function dayProof({ publicInputs, proof }, cfg, deps, day) {
  if (typeof publicInputs !== 'string' || !/^(?:0x)?[0-9a-f]{208}$/i.test(publicInputs) ||
    typeof proof !== 'string' || proof.length > 1048576 || !/^(?:0x)?[\da-f]+$/i.test(proof) || proof.length % 2) throw proofError()
  const b = Buffer.from(publicInputs.slice(-208), 'hex')
  const v = Array.from({ length: 13 }, (_, i) => b.readBigUInt64LE(i * 8))
  if (v.some(n => n >= 0xffffffff00000001n) || v[1] > 0xffffffffn || v[2] > 0xffffffffn ||
    v[8] > 0xffffffffn || v[0] !== BigInt(cfg.assetId) || v[3] !== BigInt(day)) throw proofError()
  const tier = cfg.tiers.find(t => BigInt(t.tier) === v[1] + (v[2] << 32n))
  if (!tier || !deps.knownRoot || !await deps.knownRoot(Number(v[8]), b.toString('hex', 32, 64))) throw proofError()
  const verify = deps.verifyDay ?? (await import('../../sol/client/index.mjs')).verifyDay
  if (!verify) throw new Fault('UNAVAILABLE', 'Daily verification is unavailable.', 503)
  if (await verify(proof, publicInputs) !== true) throw proofError()
  return { nf: sha(b.subarray(72)), weight: tier.allowance }
}

export function ledger(cfg, deps) {
  const { dir, unitLamports, payee, ttl, idle, margin, budget } = cfg
  if (dir !== ':memory:') mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(dir === ':memory:' ? dir : join(dir, 'ai.sqlite'))
  const now = () => Math.floor((deps.now || Date.now)() / 1000)
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;" +
    "CREATE TABLE IF NOT EXISTS meters(id TEXT PRIMARY KEY, auth TEXT UNIQUE NOT NULL, kind TEXT NOT NULL," +
    "total INTEGER NOT NULL, expires INTEGER NOT NULL, solUsd REAL NOT NULL, unitLamports INTEGER NOT NULL," +
    "k INTEGER NOT NULL, pre TEXT, nanos INTEGER NOT NULL, spent INTEGER NOT NULL, touched INTEGER NOT NULL," +
    "state TEXT NOT NULL, weight INTEGER NOT NULL) STRICT; CREATE INDEX IF NOT EXISTS expiry ON meters(state,expires)")
  db.exec('CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, signature TEXT NOT NULL, until INTEGER NOT NULL) STRICT')
  const sql = q => db.prepare(q)
  const read = sql('SELECT * FROM meters WHERE auth=?'), exists = sql('SELECT state FROM meters WHERE id=?')
  const insert = sql("INSERT INTO meters VALUES(?,?,?,?,?,?,?,?,?,0,0,?,'active',?)")
  const pending = new Map(), work = new Map()
  function serial(key, fn) {
    const p = (work.get(key) || Promise.resolve()).catch(() => {}).then(fn)
    work.set(key, p)
    return p.finally(() => { if (work.get(key) === p) work.delete(key) })
  }
  function active(auth) {
    const m = read.get(auth) ?? pending.get(auth)
    if (!m || m.state !== 'active' || m.expires <= now()) throw denied()
    return m
  }
  const withSession = (auth, fn) => serial(active(auth).id, () => fn(active(auth)))
  const open = m => m?.status === 'open' && m.confirmed === true && m.payee === payee &&
    +m.unitLamports === unitLamports && count(+m.units) && +m.units > 0 && +m.units <= 4096 && count(+m.expiresAt)

  async function session(root, solUsd) {
    const id = hex(root)
    if (!payee || !deps.getMeter || !(deps.closeMeter || deps.tx)) throw invalid()
    const m = await deps.getMeter(id)
    if (!open(m) || hex(m.root) !== id || m.expiresAt <= now() + margin || m.expiresAt > now() + ttl + 30 ||
      exists.get(id) || pending.size >= 4096) throw invalid()
    // root 公开。只有拿出第一份有效原像才占有会话，防止旁观者抢注或关账。
    const sid = token(), auth = sha(sid)
    pending.set(auth, { id, auth, total: +m.units, expires: +m.expiresAt, solUsd, unitLamports,
      k: 0, pre: id, nanos: 0, spent: 0, kind: 'meter', state: 'active', touched: now() })
    return { sid, solUsd, total: +m.units, resetsAt: +m.expiresAt }
  }

  async function claim(body, solUsd) {
    if (!budget || !cfg.assetId) throw capacity()
    const day = Math.floor(now() / 86400), expires = (day + 1) * 86400
    const { nf, weight } = await dayProof(body, cfg, deps, day)
    const sid = token(), auth = sha(sid)
    db.exec('BEGIN IMMEDIATE')
    try {
      if (now() >= expires) throw proofError()
      if (exists.get(nf)) throw new Fault('CLAIMED', 'The daily allowance has already been claimed.', 409)
      insert.run(nf, auth, 'free', weight, expires, solUsd, unitLamports, 0, null, now(), weight)
      const rows = sql("SELECT id,weight,spent FROM meters WHERE kind='free' AND expires=? AND state='active' ORDER BY rowid").all(expires)
      const used = sql("SELECT SUM(spent) AS n FROM meters WHERE kind='free' AND expires=?").get(expires).n
      const demand = rows.reduce((a, r) => a + r.weight - r.spent, 0)
      let remaining = Math.min(demand, budget - used), sum = demand
      const resize = sql('UPDATE meters SET total=? WHERE id=?')
      // 已消费的份额不能收回。按未消费的权重分余量，逐行扣除整数余数。
      for (const r of rows) {
        const w = r.weight - r.spent
        const share = sum ? Number(BigInt(remaining) * BigInt(w) / BigInt(sum)) : 0
        resize.run(r.spent + share, r.id)
        remaining -= share
        sum -= w
      }
      const allowance = read.get(auth).total
      if (allowance <= 0) throw capacity()
      db.exec('COMMIT')
      return { sid, solUsd, allowance, resetsAt: expires }
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  function pay(m, header, need) {
    const { k, pre } = reveal(m, header)
    if (need != null && k !== need) throw invalid()
    if (pending.has(m.auth)) {
      if (exists.get(m.id)) throw invalid()
      insert.run(m.id, m.auth, m.kind, m.total, m.expires, m.solUsd, m.unitLamports, k, pre, now(), 0)
      pending.delete(m.auth)
    } else if (k > m.k) {
      sql('UPDATE meters SET k=?,pre=?,spent=?,touched=? WHERE auth=?').run(k, pre, need ?? m.spent, now(), m.auth)
      if (need != null) m.spent = need
    }
    Object.assign(m, { k, pre })
  }
  function record(m, nanos) {
    const need = units(nanos, m)
    if (m.kind === 'free') m.total = read.get(m.auth).total
    const spent = Math.min(need, m.kind === 'free' ? m.total : m.k)
    if (nanos < m.nanos || spent < m.spent) throw invalid()
    if (m.nanos !== nanos || m.spent !== spent) {
      sql('UPDATE meters SET nanos=?,spent=?,touched=? WHERE auth=?').run(nanos, spent, now(), m.auth)
      Object.assign(m, { nanos, spent })
    }
    return need
  }

  function due(m) {
    return m.state === 'closing' || m.kind === 'meter' &&
      (m.expires <= now() + margin || m.touched + idle <= now() || m.spent >= m.total || units(m.nanos, m) > m.k)
  }
  async function settle(m, ownership) {
    if (m.state === 'closed') return
    if (pending.has(m.auth)) pay(m, ownership, 1)
    const finish = () => sql("UPDATE meters SET state='closed',pre=NULL WHERE id=?").run(m.id)
    if (m.kind === 'free') { finish(); return }
    sql("UPDATE meters SET state='closing' WHERE id=?").run(m.id)
    const on = await deps.getMeter(m.id)
    if (!on || hex(on.root) !== m.id) throw invalid()
    if (['closed', 'refunded'].includes(on.status) && on.confirmed === true) { finish(); return }
    if (!open(on) || +on.units !== m.total || +on.expiresAt !== m.expires ||
      m.expires <= now() || m.unitLamports !== unitLamports) throw invalid()
    // 预揭是授权上限。哈希回实际用量，多揭的部分随退款回池。
    const args = { root: m.id, k: m.spent, preimage: advance(m.pre, m.k - m.spent) }
    if (deps.tx) {
      // 只存签名和截止高度。签名去向不明时，等过期并二次回查才允许生成下一笔。
      const prev = sql('SELECT signature,until FROM attempts WHERE id=?').get(m.id)
      if (prev) {
        const s = await deps.tx.lookup(prev)
        if (s?.slot != null && !s.error) { finish(); return }
        if (!s?.expired && !s?.error) return
      }
      const t = await deps.tx.prepare({ kind: 'meter_close', ...args }, 0)
      await deps.tx.simulate(t)
      sql('INSERT OR REPLACE INTO attempts VALUES(?,?,?)').run(m.id, t.signature, t.until)
      await deps.tx.send(t)
      return
    }
    const result = await deps.closeMeter({ ...args, idempotencyKey: 'meter_close:' + m.id })
    if (result?.confirmed === true) finish()
  }
  async function sweep() {
    for (const [a, m] of pending) if (m.touched + idle <= now() || m.expires <= now()) pending.delete(a)
    sql("UPDATE meters SET state='closed' WHERE kind='free' AND expires<=? AND state='active'").run(now())
    const rows = sql("SELECT id,auth FROM meters WHERE kind='meter' AND state<>'closed'").all()
    await Promise.allSettled(rows.filter(r => !work.has(r.id)).map(r => serial(r.id, async () => {
      const m = read.get(r.auth)
      if (m.state !== 'closed' && due(m)) await settle(m)
    })))
  }
  return { session, claim, withSession, pay, record, settle, sweep, now,
    async stop() { await Promise.allSettled([...work.values()]); await sweep(); db.close() } }
}
