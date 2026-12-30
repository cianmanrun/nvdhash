import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { unbase58 } from '../../app/pool/wire.mjs'
import { clean, Fault, isMint, sha } from '../../server/common.mjs'
import config from '../config.json' with { type: 'json' }
import { atomic } from './store.mjs'
import { uploadSize } from './terms.mjs'

const sharp = createRequire(new URL('../../server/package.json', import.meta.url))('sharp')
sharp.concurrency(1)
const u64 = (1n << 64n) - 1n
const supply = s => typeof s === 'string' && /^[1-9]\d{0,19}$/.test(s) && BigInt(s) * 10n ** BigInt(config.decimals) <= u64
const wallet = s => isMint(s) && unbase58(s).length === 32
const invalid = message => new Fault('INVALID_INPUT', message)
const unavailable = () => new Fault('UNAVAILABLE', 'The launch service is unavailable.', 503)

export function checkCard(card, machines) {
  // 机器单独返回签名，索引和发币库使用合并后的出生证。
  if (card?.card && typeof card.card === 'object' && !Array.isArray(card.card) &&
      Object.keys(card).every(k => ['card', 'signature', 'accepted'].includes(k)) && Object.keys(card.card).length === 6) {
    card = { ...card.card, signature: card.signature }
  }
  const { v, commitment, params, owner, machine, at, signature } = card ?? {}
  const unsigned = { v, commitment, params, owner, machine, at }
  if (v !== 1 || typeof commitment !== 'string' || !/^[a-f0-9]{64}$/.test(commitment) || !supply(params) ||
      !wallet(owner) || !wallet(machine) || !Number.isSafeInteger(at) || at < 0 || typeof signature !== 'string' ||
      signature.length !== 88 || Object.keys(card).length !== 7) throw new Fault('INVALID_CARD', 'The model certificate is invalid.')
  if (!machines?.some(m => m.publicKey === machine)) throw new Fault('UNTRUSTED_MACHINE', 'The signing machine is not registered.', 403)
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(unbase58(machine)).toString('base64url') } })
  const digest = createHash('sha256').update(JSON.stringify(unsigned)).digest(), sig = Buffer.from(signature, 'base64')
  if (sig.length !== 64 || sig.toString('base64') !== signature || !verify(null, digest, key, sig)) {
    throw new Fault('INVALID_SIGNATURE', 'The model certificate signature is invalid.', 403)
  }
  return { ...unsigned, signature }
}

const plain = s => typeof s === 'string' && !/[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(s)
const nameKey = s => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const label = (s, max) => plain(s) && s.trim() && Buffer.byteLength(s.trim()) <= max && clean(s.trim()) === s.trim()
function purchase(value) {
  if (value === undefined) return
  const s = typeof value === 'number' && value >= 0 && +value.toFixed(9) === value ? value.toFixed(9) : value
  if (typeof s !== 'string' || !/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(s)) throw invalid('The initial purchase must specify a valid amount of SOL.')
  if (Number(s) >= config.curve.graduationSol) throw invalid('The initial purchase must be below the graduation threshold.')
  return value
}
function social(body) {
  const links={}
  for (const [short,key,hosts] of [['hf','huggingface',['huggingface.co']],['gh','github',['github.com']],['x','x',['x.com','twitter.com']],['site','website']]) {
    const text=body.links?.[short] ?? body.links?.[key] ?? body[short] ?? body[key]
    if (text==null || text==='') continue
    const bad=()=>invalid('The model links must use valid HTTPS addresses.')
    if (!plain(text) || text.length>300 || !/^https:\/\/[^\s\\]+$/i.test(text) || !URL.canParse(text)) throw bad()
    const u=new URL(text)
    if (u.username || u.password || (hosts && (!hosts.includes(u.hostname) || u.port || u.pathname==='/'))) throw bad()
    links[key]=u.href
  }
  return Object.keys(links).length ? {links} : {}
}
function details(body) {
  const { name, symbol, about = '', initialBuySol }=body
  if (!label(name, 32)) throw invalid('The name must contain 1 to 32 UTF-8 bytes.')
  if (!label(symbol, 10) || /\s/u.test(symbol.trim())) throw invalid('The symbol must contain 1 to 10 UTF-8 bytes without spaces.')
  if (typeof about !== 'string' || about.length > 2000 || [...about].length > 1000 ||
      !plain(about.replace(/[\r\n\t]/g, ''))) throw invalid('The description must be plain text with a maximum of 1,000 characters.')
  purchase(initialBuySol)
  return { name: name.trim(), symbol: symbol.trim(), about: about.trim(), ...social(body) }
}

async function webp(image) {
  const bad = () => invalid('The image must be a valid PNG, JPEG, WebP or GIF file of at most 8 MiB.')
  if (typeof image !== 'string' || image.length > 11_184_848) throw bad()
  const raw = image.replace(/^data:image\/(png|jpeg|webp|gif);base64,/i, ''), data = Buffer.from(raw, 'base64')
  if (data.length > 8 * 1024 * 1024 || data.toString('base64') !== raw ||
      !/^(89504e470d0a1a0a|ffd8ff|474946383[79]61|52494646.{8}57454250)/.test(data.subarray(0, 12).toString('hex'))) throw bad()
  try {
    return await sharp(data, { pages: 1, limitInputPixels: 12_000_000 }).rotate().resize(256, 256, { fit: 'cover' }).webp({ quality: 82 }).toBuffer()
  } catch { throw bad() }
}

let queue = Promise.resolve(), jobs = 0
async function render(image) {
  // 限制排队中的原图数量，解码逐张执行。
  if (jobs >= 4) throw new Fault('IMAGE_BUSY', 'The image queue is full.', 503)
  jobs++
  const job = queue.then(() => webp(image))
  queue = job.catch(() => {})
  try { return await job } finally { jobs-- }
}

export function issuance({ db, dir, origin, chain, machines, now = Date.now, prepayRecipient }) {
  const root = join(dir, 'issuance'), site = new URL(origin).origin
  function requirePayer(owner) {
    if (prepayRecipient && owner===prepayRecipient)
      throw new Fault('SAME_WALLET','Prepayment requires a creator wallet distinct from the platform wallet.',422)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS issuance_locks (
      commitment TEXT PRIMARY KEY, owner TEXT UNIQUE, name TEXT UNIQUE, token TEXT, expires INTEGER
    );
    CREATE TABLE IF NOT EXISTS issuance_records (
      mint TEXT, commitment TEXT, version INTEGER, image TEXT, body TEXT, PRIMARY KEY(mint,commitment)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS issuance_launch ON issuance_records(mint) WHERE version = 0;
  `)
  const find = commitment => db.prepare('SELECT mint FROM versions WHERE commitment=?').get(commitment)
  function pending(mint, commitment) {
    const row = commitment === undefined
      ? db.prepare('SELECT body FROM issuance_records WHERE mint=? AND version=0').get(mint)
      : db.prepare('SELECT body FROM issuance_records WHERE mint=? AND commitment=?').get(mint, commitment)
    return row ? JSON.parse(row.body) : null
  }
  function check(model, card, version) {
    if (version) {
      const row = db.prepare('SELECT * FROM models WHERE mint=?').get(model.mint)
      if (!row) throw new Fault('NOT_FOUND', 'The model was not found.', 404)
      if (row.creator !== card.owner || String(row.params) !== card.params) throw new Fault('VERSION_MISMATCH', 'The owner and parameter count must match the original model.', 409)
      return row
    }
    if (db.prepare('SELECT 1 FROM models WHERE creator=? AND createdAt>?').get(card.owner, now() / 1000 - 60)) {
      throw new Fault('RATE_LIMIT', 'Each creator may launch one model per minute.', 429)
    }
    const key = nameKey(model.name)
    for (const row of db.prepare('SELECT name FROM models').iterate()) {
      if (nameKey(row.name) === key) throw new Fault('NAME_TAKEN', 'The model name is already registered.', 409)
    }
  }
  async function store(image, data, id, metadata) {
    const path = join(root, image), tmp = path + '.' + randomUUID()
    await mkdir(root, { recursive: true })
    await writeFile(tmp, data)
    await rename(tmp, path)
    await writeFile(join(root, id.toString('hex') + '.json'), metadata, { flag: 'wx' })
  }
  async function asset(path) {
    const short = /^\/m\/([\w-]{19})$/.exec(path)?.[1], id = /^\/api\/image\/([0-9a-zA-Z.]+)$/.exec(path)?.[1]
    let file
    if (short) {
      const key = Buffer.from(short, 'base64url')
      if (key.toString('base64url') !== short) return null
      file = key.toString('hex') + '.json'
    } else if (isMint(id)) {
      const model = db.prepare('SELECT * FROM models WHERE mint=?').get(id)
      const launch = db.prepare('SELECT image,body FROM issuance_records WHERE mint=? AND version=0').get(id)
      if (!launch || (model && model.uri !== JSON.parse(launch.body).uri)) return null
      file = launch.image
    } else file = id
    if (!short && !/^[a-f0-9]{64}\.webp$/.test(file)) return null
    try {
      const data = await readFile(join(root, file))
      return { type: short ? 'application/json; charset=utf-8' : 'image/webp', data }
    } catch (e) { if (e.code === 'ENOENT') return null; throw e }
  }
  async function prepare(body, version = false) {
    const input = body?.signature === undefined ? body?.card : { card: body.card, signature: body.signature }
    const card = checkCard(input, machines()), { owner: creator, commitment } = card
    if (body.creator !== undefined && body.creator !== creator) throw invalid('The creator must match the certificate owner.')
    if (version && !wallet(body.mint)) throw invalid('The mint address is invalid.')
    const existing = find(commitment)
    if (existing) return { mint: existing.mint, existing: true }
    if (!version) requirePayer(creator)
    const model = version ? { mint: body.mint } : details(body)
    const original = check(model, card, version), token = randomUUID(), start = now()
    // 只限制未签交易的占位时间。历史资料独立保存，过期或重启后仍可核对迟到的确认。
    db.prepare('DELETE FROM issuance_locks WHERE expires<=? OR commitment IN (SELECT commitment FROM versions)').run(start)
    const locked = db.prepare('INSERT OR IGNORE INTO issuance_locks VALUES (?,?,?,?,?)')
      .run(commitment, version ? null : creator, version ? null : nameKey(model.name), token, start + 120_000)
    if (!locked.changes) throw new Fault('PREPARE_PENDING', 'A conflicting transaction is already pending.', 409)
    const release = () => db.prepare('DELETE FROM issuance_locks WHERE token=?').run(token)
    try {
      let result, uri = '', image = null
      if (version) {
        Object.assign(model, { name: original.name, symbol: original.symbol, about: original.about ?? '' })
        uri = original.uri ?? ''
        if (!chain.versionMemo) throw unavailable()
        result = await chain.versionMemo(card, model.mint)
      } else {
        if (!chain.prepare) throw unavailable()
        const encoded = await render(body.image)
        image = sha(encoded).slice(2) + '.webp'
        const metadata = JSON.stringify({ name: model.name, symbol: model.symbol, description: model.about, image: site + '/api/image/' + image, card, links:model.links })
        // 建池、出生证和首买共用一笔交易，缩短 URI 留出指令空间。
        const id = randomBytes(14)
        uri = site + '/m/' + id.toString('base64url')
        if (Buffer.byteLength(uri) > 200) throw unavailable()
        const size=body.uploadProof===undefined ? {} : { verifiedBytes:uploadSize(card,body.uploadProof) }
        const expected = body.expectedFees
        result = await chain.prepare({ card, name: model.name, symbol: model.symbol, uri, creator, initialBuySol: body.initialBuySol,...size,
          ...body.split===true && {split:true},
          ...expected!==undefined && {expectedFees:{network:expected?.network,prepay:expected?.prepay}} })
        if (!wallet(result?.mint)) throw unavailable()
        model.mint = result.mint
        await store(image, encoded, id, metadata)
      }
      checkCard(card, machines())
      return atomic(db, () => {
        const confirmed = find(commitment)
        if (confirmed) { release(); return { mint: confirmed.mint, existing: true } }
        if (!db.prepare('SELECT 1 FROM issuance_locks WHERE token=? AND expires>?').get(token, now())) throw unavailable()
        check(model, card, version)
        const saved = { ...model, creator, card, uri, version }
        const write = db.prepare(`INSERT INTO issuance_records VALUES (?,?,?,?,?)
          ON CONFLICT(mint,commitment) DO UPDATE SET body=excluded.body WHERE issuance_records.version=1 AND excluded.version=1`)
          .run(model.mint, commitment, +version, image, JSON.stringify(saved))
        if (!write.changes) throw unavailable()
        // 旧签名迟到的过期查询只能释放它自己的准备锁，不能影响后来的一轮。
        if (result.transactions?.[0]) {
          const wire=Buffer.from(result.transactions[0],'base64')
          db.prepare('UPDATE issuance_locks SET token=? WHERE token=?').run(sha(wire.subarray(1+64*wire[0])),token)
        }
        return { ...result, mint: model.mint, uri, card }
      })
    } catch (error) { release(); throw error }
  }
  async function estimate(params, initialBuySol, creator, fileBytes, commitment) {
    if (!supply(params)) throw invalid('The parameter count must be a positive integer within the token supply limit.')
    if (creator!==undefined && !wallet(creator)) throw invalid('The creator address is invalid.')
    requirePayer(creator)
    if (!chain.estimate) throw unavailable()
    if (commitment!==undefined && !/^[0-9a-f]{64}$/.test(commitment)) throw invalid('The model commitment is invalid.')
    return chain.estimate(params, purchase(initialBuySol), creator, fileBytes, commitment)
  }
  function releaseUnsuccessful(signature) {
    db.prepare(`DELETE FROM issuance_locks WHERE token=(SELECT hash FROM relay_lifetimes WHERE signature=?)
      AND NOT EXISTS (SELECT 1 FROM launch_recovery r WHERE r.commitment=issuance_locks.commitment
        AND r.attempt IS NOT NULL AND r.sealed IS NOT NULL)`).run(signature)
  }
  return { prepare, estimate, pending, asset, releaseUnsuccessful }
}
