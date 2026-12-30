import { sha } from '../common.mjs'
import { base58, unbase58 } from '../../app/pool/wire.mjs'
import { fault } from './protocol.mjs'

const prefix = Buffer.from('SELORA\x01')
// i/s 为 u32/u16，n/u 为序号/金额，t 为 i64。h/a/m 分别是摘要、地址和 memo。
const layouts = ['', 'inhiium', 'hh', 'iiuuuuuu', 'inh', 'hsuat', 'hsuu', 'ia', 'iau']
const width = { i: 4, n: 8, u: 8, t: 8, s: 2, h: 32, a: 32 }
const syncError = (status = 503) => fault('SYNC', status)
const invalid = () => fault('INVALID_INPUT', 400)
const check = ok => { if (!ok) throw syncError() }
const nat = n => Number.isSafeInteger(n) && n >= 0
const confirmed = { commitment: 'confirmed' }
const config = { ...confirmed, maxSupportedTransactionVersion: 1 }

export function encodeEvent([type, , , , ...args]) {
  const fields = layouts[type]
  check(fields && fields.length === args.length)
  const parts = [prefix, Buffer.of(type)]
  for (const c of fields) {
    const v = args.shift()
    if (c === 'm' || c === 'h') check(typeof v === 'string' && /^(?:[0-9a-f]{2})*$/i.test(v))
    const b = c === 'a' ? Buffer.from(unbase58(v)) : c === 'h' || c === 'm' ? Buffer.from(v, 'hex') : Buffer.alloc(width[c])
    if (c === 'm') {
      const n = Buffer.alloc(2)
      n.writeUInt16LE(b.length)
      parts.push(n)
    } else check(b.length === width[c])
    if (c === 'n' || c === 'u') b.writeBigUInt64LE(BigInt(v))
    if (c === 't') b.writeBigInt64LE(BigInt(v))
    if (c === 'i' || c === 's') b.writeUIntLE(v, 0, b.length)
    parts.push(b)
  }
  return base58(Buffer.concat(parts))
}

function decode(data, slot, time, sig) {
  const b = Buffer.from(unbase58(data))
  if (!b.subarray(0, 7).equals(prefix)) return
  const type = b[7], row = [type, slot, time, sig]
  check(layouts[type])
  let p = 8
  for (const c of layouts[type]) {
    let n = width[c]
    if (c === 'm') { n = b.readUInt16LE(p); p += 2 }
    check(p + n <= b.length)
    // Meter 使用 Keccak，只有树和作废标记的摘要要求规范域编码。
    if (c === 'h' && type <= 4) for (let j = p; j < p + 32; j += 8) check(b.readBigUInt64LE(j) < 0xffffffff00000001n)
    if (c === 'h' || c === 'm') row.push(b.toString('hex', p, p + n))
    if (c === 'a') row.push(base58(b.subarray(p, p + n)))
    if (c === 'i' || c === 's') row.push(b.readUIntLE(p, n))
    if (c === 'u') row.push(String(b.readBigUInt64LE(p)))
    if (c === 'n' || c === 't') {
      const v = Number(c === 'n' ? b.readBigUInt64LE(p) : b.readBigInt64LE(p))
      check(Number.isSafeInteger(v))
      row.push(v)
    }
    p += n
  }
  check(p === b.length)
  return row
}

function events(program, tx, { slot, sig, time }) {
  check(tx?.slot === slot && tx.transaction?.signatures?.[0] === sig && tx.meta?.err === null)
  const { message } = tx.transaction, { innerInstructions, loadedAddresses } = tx.meta
  check(Array.isArray(innerInstructions))
  const keys = [...message.accountKeys, ...loadedAddresses?.writable ?? [], ...loadedAddresses?.readonly ?? []]
  const rows = []
  for (const group of innerInstructions.toSorted((a, b) => a.index - b.index)) {
    const stack = [null, keys[message.instructions[group.index].programIdIndex]]
    for (const ix of group.instructions) {
      const depth = ix.stackHeight ?? 2
      check(Number.isInteger(depth) && depth >= 2 && depth <= stack.length)
      stack.length = depth
      stack.push(keys[ix.programIdIndex])
      // 其他程序也能发起 CPI，必须核对直接调用方。
      if (stack[depth - 1] !== program || stack[depth] !== program) continue
      const row = decode(ix.data, slot, tx.blockTime ?? time ?? 0, sig)
      if (row) rows.push(row)
    }
  }
  return rows
}

export function createIndex({ db, programId, startSlot = 0, rpc, pageSize = 512 }) {
  check(programId && nat(startSlot) && nat(pageSize) && pageSize)
  db.exec(`
    CREATE TABLE IF NOT EXISTS pool_cursor(id INTEGER PRIMARY KEY, program TEXT, start INTEGER, slot INTEGER, frozen INTEGER);
    CREATE TABLE IF NOT EXISTS pool_events(seq INTEGER PRIMARY KEY, slot INTEGER, kind INTEGER, tree INTEGER, body TEXT);
    CREATE INDEX IF NOT EXISTS pool_by_slot ON pool_events(slot);
    CREATE INDEX IF NOT EXISTS pool_by_tree ON pool_events(tree,kind,seq);
    CREATE TABLE IF NOT EXISTS pool_work(slot INTEGER PRIMARY KEY, hash TEXT, batch TEXT, body TEXT);
    CREATE TEMP TABLE IF NOT EXISTS pool_list(sig TEXT PRIMARY KEY, slot INTEGER, time INTEGER);
    CREATE INDEX IF NOT EXISTS temp.pool_by_sig_slot ON pool_list(slot);`)
  db.prepare('INSERT OR IGNORE INTO pool_cursor VALUES(1,?,?,NULL,-1)').run(programId, startSlot)
  const tip = db.prepare('SELECT * FROM pool_cursor WHERE id=1')
  check(tip.get().program === programId && tip.get().start === startSlot)
  const add = db.prepare('INSERT OR IGNORE INTO pool_list VALUES(?,?,?)')
  const slots = db.prepare('SELECT DISTINCT slot FROM pool_list WHERE slot>? ORDER BY slot LIMIT 64')
  const signatures = db.prepare('SELECT * FROM pool_list WHERE slot=? ORDER BY sig')
  const work = db.prepare('SELECT hash,batch FROM pool_work WHERE slot=?')
  const save = db.prepare('INSERT OR REPLACE INTO pool_work VALUES(?,?,?,?)')
  const insert = db.prepare('INSERT INTO pool_events(slot,kind,tree,body) VALUES(?,?,?,?)')
  const last = db.prepare('SELECT body FROM pool_events WHERE tree=? AND kind=1 ORDER BY seq DESC LIMIT 1')
  const size = db.prepare('SELECT coalesce(max(seq),0) n FROM pool_events')
  const page = db.prepare('SELECT body FROM pool_events WHERE seq>? ORDER BY seq LIMIT ?')
  async function call(method, ...params) {
    try { return await rpc(method, params) }
    catch { throw fault('RPC_UNAVAILABLE', 503) }
  }
  async function list(lo, hi) {
    db.exec('DELETE FROM pool_list')
    let before
    const cursors = new Set()
    for (;;) {
      const batch = await call('getSignaturesForAddress', programId, { ...confirmed, limit: 1000, ...before && { before } })
      check(Array.isArray(batch))
      if (!batch.length) return
      for (const { slot, signature, err, blockTime } of batch) {
        check(nat(slot) && signature && err !== undefined)
        if (slot < lo) return
        if (slot <= hi && !err) add.run(signature, slot, blockTime ?? null)
      }
      before = batch.at(-1).signature
      check(!cursors.has(before))
      cursors.add(before)
    }
  }
  async function load(slot, frozen) {
    const group = signatures.all(slot), prev = work.get(slot)
    let hash = null
    // 同一 slot 的签名分页可能乱序，未最终确认的签名也可能在分叉上重放。
    if (group.length > 1 || slot > frozen || prev?.hash) {
      const block = await call('getBlock', slot, { ...config, transactionDetails: 'signatures', rewards: false })
      check(Array.isArray(block?.signatures))
      hash = block.blockhash ?? null
      const rank = new Map(block.signatures.map((s, i) => [s, i]))
      check(group.every(t => rank.has(t.sig)))
      group.sort((a, b) => rank.get(a.sig) - rank.get(b.sig))
    }
    const batch = sha(JSON.stringify(group))
    if (prev?.batch === batch && prev.hash === hash && (hash || slot <= frozen)) return
    const rows = []
    for (let i = 0; i < group.length; i += 4) {
      const txs = await Promise.all(group.slice(i, i + 4).map(async t =>
        events(programId, await call('getTransaction', t.sig, { ...config, encoding: 'json' }), t)))
      for (const items of txs) rows.push(...items)
    }
    save.run(slot, hash, batch, JSON.stringify(rows))
  }
  function publish(lo, hi, frozen) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM pool_events WHERE slot>=?').run(lo)
      const rows = db.prepare('SELECT body FROM pool_work WHERE slot IN (SELECT slot FROM pool_list) ORDER BY slot')
      for (const { body } of rows.iterate()) for (const row of JSON.parse(body)) {
        const [kind, slot, , , tree, index] = row
        if (kind === 1 || kind === 4) {
          const n = last.get(tree), count = n ? JSON.parse(n.body)[5] + 1 : 0
          if (kind === 1 ? index !== count || count >= 2**20 : index > count) throw Object.assign(syncError(), { gap: true })
        }
        insert.run(slot, kind, kind === 1 || kind === 4 ? tree : null, JSON.stringify(row))
      }
      db.prepare('UPDATE pool_cursor SET slot=?,frozen=? WHERE id=1').run(hi, frozen)
      db.prepare('DELETE FROM pool_work WHERE slot<=? OR slot NOT IN (SELECT slot FROM pool_list)').run(frozen)
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  async function scan() {
    const frozen = await call('getSlot', { commitment: 'finalized' }), hi = await call('getSlot', confirmed)
    check(nat(hi) && nat(frozen) && frozen <= hi && hi >= startSlot && frozen >= tip.get().frozen)
    for (let retry = false; ; retry = true) {
      const lo = retry ? startSlot : Math.max(startSlot, tip.get().frozen + 1)
      await list(lo, hi)
      let cursor = lo - 1
      while (cursor < hi) {
        const group = slots.all(cursor)
        if (!group.length) break
        for (const { slot } of group) await load(slot, frozen)
        cursor = group.at(-1).slot
      }
      try { return publish(lo, hi, frozen) }
      catch (e) {
        if (!e.gap || retry) throw e
        db.exec('DELETE FROM pool_work')
      }
    }
  }
  let running
  const sync = () => running ??= scan().catch(e => { throw e.status ? e : syncError() }).finally(() => { running = null })
  function read(from = 0) {
    if (!nat(from)) throw invalid()
    const { slot } = tip.get()
    if (slot === null) throw syncError()
    const total = size.get().n
    if (from > total) throw syncError(409)
    const items = page.all(from, pageSize).map(r => JSON.parse(r.body))
    return { from, next: from + items.length, total, items, slot }
  }
  function serve(req, res, params) {
    const raw = params.get('from')
    if (params.size && (params.size !== 1 || !/^(0|[1-9]\d{0,15})$/.test(raw ?? ''))) throw invalid()
    const body = JSON.stringify(read(Number(raw))), tag = '"' + sha(body) + '"'
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
    res.setHeader('ETag', tag)
    const match = req.headers['if-none-match']?.split(',').some(x => ['*', tag, 'W/' + tag].includes(x.trim()))
    if (match) { res.writeHead(304); return res.end() }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(body)
  }
  return { sync, read, serve }
}

export { pool } from './service.mjs'

