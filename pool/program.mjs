import { base58 } from './wire.mjs'
import { derive } from './pda.mjs'
import { address, bytes, hex, le, join, fail } from './client/codec.mjs'
import { zero } from './client/hash.mjs'
import { proofDigest as digest } from './client/split.mjs'

const sys = '1'.repeat(32), ataProgram = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const enc = new TextEncoder(), full = 1 << 20, roots = 2712, sessionSize = 6744, extOffset = sessionSize - 328 + 64
const conf = { encoding: 'base64', commitment: 'confirmed' }
const need = (v, code = 'SYNC') => { if (!v) fail(code) }
const view = b => new DataView(b.buffer, b.byteOffset, b.length)
const u16 = (b, i) => view(b).getUint16(i, true)
const u32 = (b, i) => view(b).getUint32(i, true)
const u64 = (b, i) => view(b).getBigUint64(i, true)
const word = n => le(n, 4)
const key = (b, i) => base58(b.subarray(i, i + 32))
const hash = (b, i = 0) => hex(b.subarray(i, i + 32)).slice(2)
const normalized = x => hash(bytes(x, 32))
const meta = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
const write = pubkey => meta(pubkey, true)
const bucket = b => (b[0] << 2) | (b[1] >> 6)
export const pda = (program, ...seeds) => base58(derive(address(program), seeds.map(s => typeof s === 'string' ? enc.encode(s) : s)))
const ata = (owner, a) => pda(ataProgram, address(owner), address(a.tokenProgram), address(a.mint))

export function createProgram({ programId, rpc, assets = [], tradeAccounts, proofDigest = digest,
  emptyRoot = zero[20], pieces = 'split', signature }) {
  const pd = (...s) => pda(programId, ...s)
  const cfg = pd('config'), vault = pd('vault'), event = [meta(pd('event')), meta(programId)]
  const tree = n => pd('tree', word(n)), rev = n => pd('asset-id', word(n))
  const page = b => pd('nf', le(bucket(b), 2)), pin = b => pd('root', bytes(b, 32))
  const sessionAddress = (payer, d) => pd('session', address(payer), bytes(d, 32))
  const ix = (op, keys, ...data) => ({ programId, keys, data: join(le(op, 1), ...data) })
  const append = (n, count) => ix(10, [write(tree(n)), ...event], word(n), le(count, 1))
  function unpack(a, tag, size) {
    need(a && a.owner === programId && !a.executable && a.lamports > 0)
    let d = a.data
    if (Array.isArray(d)) {
      need(d[1] === 'base64')
      d = Uint8Array.from(atob(d[0]), c => c.charCodeAt(0))
    }
    need(d instanceof Uint8Array && d[0] === tag && (!size || d.length === size))
    return d
  }
  async function read(pubkey, tag, size, optional = false) {
    const a = (await rpc('getAccountInfo', [pubkey, conf]))?.value
    return a === null && optional ? null : unpack(a, tag, size)
  }
  const config = () => read(cfg, 1, 112)
  async function range(from, end, keyOf, parse) {
    const out = []
    for (let i = from; i < end; i += 100) {
      const keys = Array.from({ length: Math.min(100, end - i) }, (_, j) => keyOf(i + j))
      const list = (await rpc('getMultipleAccounts', [keys, conf]))?.value
      need(Array.isArray(list) && list.length === keys.length)
      list.forEach((a, j) => out.push(parse(a, i + j)))
    }
    return out
  }
  function treeState(d, treeId) {
    need((d.length === roots || d.length === roots + 8192) && u32(d, 4) === treeId)
    const count = u32(d, 8), inserted = u32(d, 12), batches = u32(d, 16)
    need(inserted <= count && count <= full && count - inserted <= 64 && batches <= inserted &&
      (!batches === !inserted) && (!batches || d.length > roots))
    const root = batches ? hash(d, roots + 32 * ((batches - 1) & 255)) : normalized(emptyRoot)
    return { treeId, count, inserted, root }
  }
  async function trees(c) {
    c ??= await config()
    return range(0, u32(c, 84) + 1, tree, (a, i) => treeState(unpack(a, 3), i))
  }
  async function queue() {
    const q = (await trees()).find(x => x.count > x.inserted)
    return q ? { treeId: q.treeId, count: q.count - q.inserted } : { count: 0 }
  }
  function assetData(d, id) {
    need(u32(d, 4) === id)
    const mint = key(d, 8), extra = assets.find(x => x.id === id || x.mint === mint)
    need(!extra || (!extra.mint || extra.mint === mint) && (!extra.id || extra.id === id))
    return { ...extra, id, mint, tokenProgram: key(d, 40), decimals: d[1] }
  }
  const asset = async id => assetData(await read(rev(id), 2, 72), id)
  async function snapshot() {
    const c = await config(), nextAssetId = u32(c, 76)
    need(nextAssetId >= 2 && u16(c, 72) < 10000 && c[74] < 2)
    const [list, all, bal, rent] = await Promise.all([
      range(2, nextAssetId, rev, (a, i) => assetData(unpack(a, 2, 72), i)), trees(c),
      rpc('getBalance', [vault, { commitment: 'confirmed' }]), rpc('getMinimumBalanceForRentExemption', [0, { commitment: 'confirmed' }])
    ])
    need(Number.isSafeInteger(bal?.value) && Number.isSafeInteger(rent) && bal.value >= rent)
    return { programId, guardian: key(c, 8), treasury: key(c, 40), feeBps: u16(c, 72), paused: !!c[74], nextAssetId,
      seloraAsset: u32(c, 80), treeId: u32(c, 84), minDeposit: String(u64(c, 88)), addressCap: String(u64(c, 96)),
      totalCap: String(u64(c, 104)), deposited: String(bal.value - rent), trees: all, assets: [{ id: 1, decimals: 9, mint: sys }, ...list] }
  }
  async function deposits(payer) {
    const d = await read(pd('dep', address(payer)), 6, 16, true)
    return d ? u64(d, 8) : 0n
  }
  async function pinInfo(root) {
    const d = await read(pin(root), 5, 72, true)
    if (!d) return null
    need(hash(d, 8) === normalized(root))
    return { treeId: u32(d, 4), payer: key(d, 40) }
  }
  const pinned = async root => !!await pinInfo(root)
  async function source(n, root) {
    const info = await pinInfo(root)
    if (info?.treeId === n) return pin(root)
    const d = await read(tree(n), 3, 0, true)
    need(d, 'UNKNOWN_ROOT')
    treeState(d, n)
    for (let i = 0; i < Math.min(256, u32(d, 16)); i++) if (hash(d, roots + 32 * i) === root) return tree(n)
    fail('UNKNOWN_ROOT')
  }
  async function spent(nfs) {
    const flags = await Promise.all(nfs.map(async x => {
      const b = bytes(x, 32), d = await read(page(b), 7, 0, true)
      if (!d) return false
      need(d.length >= 24 && d.length % 16 === 8 && u16(d, 2) === bucket(b))
      for (let i = 8; i < d.length; i += 16) if (u64(b, 0) === u64(d, i) && u64(b, 8) === u64(d, i + 8)) return true
      return false
    }))
    return flags.some(Boolean)
  }
  async function check(j) {
    const [, used] = await Promise.all([source(j.tree, normalized(j.root)), spent(j.nfs)])
    need(!used, 'ALREADY_SPENT')
    if (j.o?.kind === 'trade') need(tradeAccounts, 'INVALID_ROUTE')
    const id = j.o?.asset ?? (j.o?.assetIn === 1 ? j.o?.assetOut : j.o?.assetIn)
    if (id > 1) await asset(id)
  }
  // 同一订单并发构造 35 个分片，只计算一次 transcript。
  const digests = new WeakMap()
  function sessionKey({ body }) {
    const old = digests.get(body)
    if (old && old.proof === body.proof && old.inputs === body.publicInputs) return old.hash
    const h = normalized(proofDigest(body.proof, body.publicInputs))
    digests.set(body, { hash: h, proof: body.proof, inputs: body.publicInputs })
    return h
  }
  function bitmap(d, payer, h) {
    need(key(d, 8) === payer && hash(d, 40) === h)
    const phase = u64(d, 80), bits = u64(d, 88)
    need((phase === 1n || phase === 4n) && bits < 1n << 35n && (phase === 4n || !bits))
    if (phase === 4n) need(hash(d, 96) === h)
    const queries = []
    for (let i = 0; i < 35; i++) if (bits & 1n << BigInt(i)) queries.push(i)
    return { begin: phase === 1n ? [0] : [0, 1], queries, digest: h }
  }
  async function byDigest(h, payer) {
    const d = await read(sessionAddress(payer, h), 4, sessionSize, true)
    return d && bitmap(d, payer, normalized(h))
  }
  const session = (j, payer) => byDigest(sessionKey(j), payer)
  const exists = async (h, payer) => !!await byDigest(h, payer)
  // 自提重载后只有订单 ext，Session 内公开输入将其拆为 8 个 u64。
  async function status(id, payer) {
    const b = bytes(id, 32), ext = join(...Array.from({ length: 8 }, (_, i) => le(u32(b, 4 * i), 8)))
    const filters = [{ dataSize: sessionSize }, { memcmp: { offset: 8, bytes: payer } },
      { memcmp: { offset: extOffset, bytes: base58(ext) } }]
    const found = await rpc('getProgramAccounts', [programId, { ...conf, filters }])
    need(Array.isArray(found) && found.length <= 1)
    if (!found.length) return { begin: [], queries: [], signature: await signature?.(id, payer) }
    const d = unpack(found[0].account, 4, sessionSize), h = hash(d, 40)
    need(ext.every((v, i) => d[extOffset + i] === v) && sessionAddress(payer, h) === found[0].pubkey)
    return bitmap(d, payer, h)
  }

  async function instructions(a) {
    const { kind, payer, body, index, id } = a
    const signer = meta(payer, true, true)
    if (kind === 'begin' || kind === 'query') {
      const begin = kind === 'begin', h = sessionKey(a), d = bytes(a.data)
      need(Number.isInteger(index) && index >= 0 && index < (begin ? 2 : 35), 'INVALID_PROOF')
      need(d.length === (begin ? [2825, 3377][index] : 3673), 'INVALID_PROOF')
      // split 用尾字节 100、101 或查询编号；check.rs 要求组内编号在前。
      need(pieces === 'program' ? d[0] === index : d.at(-1) === index + (begin ? 100 : 0), 'INVALID_PROOF')
      const piece = pieces === 'program' ? d : join(le(index, 1), d.subarray(0, -1))
      const keys = [signer, write(sessionAddress(payer, h))]
      if (begin && !index) keys.push(meta(sys))
      return [begin ? ix(3, keys, bytes(h), piece) : ix(4, keys, piece)]
    }
    if (kind === 'close') {
      let h = normalized(id)
      if (!await exists(h, payer)) h = (await status(id, payer)).digest
      need(h, 'REVERT')
      return [ix(14, [signer, write(sessionAddress(payer, h))], bytes(h))]
    }
    if (kind === 'pin' || kind === 'unpin') {
      const root = a.root ?? a.job.root, hold = kind === 'pin'
      const info = hold ? a.job : await pinInfo(root)
      need(info && (hold || info.payer === payer), 'UNKNOWN_ROOT')
      const n = hold ? info.tree : info.treeId, keys = [signer, write(pin(root))]
      if (hold) keys.push(meta(tree(n)), meta(sys))
      return [ix(hold ? 11 : 12, keys, word(n), bytes(root))]
    }
    if (kind === 'append') {
      const q = await queue()
      need(q.count && a.append > 0, 'REVERT')
      return [append(q.treeId, Math.min(q.count, a.append))]
    }
    const c = await config(), n = u32(c, 84), t = tree(n)
    const q = treeState(await read(t, 3), n)
    const keys = [signer, write(cfg), write(t), write(vault), meta(sys), ...event]
    let count, action
    if (kind === 'deposit') {
      count = 1
      const memo = bytes(a.memo)
      need(memo.length <= 256 && !c[74], c[74] ? 'PAUSED' : 'INVALID_INPUT')
      if (a.asset === 1) keys.push(write(pd('dep', address(payer))))
      else {
        const token = await asset(a.asset)
        keys.push(meta(rev(a.asset)), meta(token.mint), meta(token.tokenProgram), write(ata(payer, token)), write(ata(vault, token)))
      }
      action = ix(2, keys, word(a.asset), le(a.amount, 8), bytes(a.part, 32), le(+a.lock, 1), memo)
    } else if (kind === 'finish') {
      const o = bytes(body.order), b = bytes(body.publicInputs, 328), h = sessionKey(a), op = o[0] + 4
      need(o.length === [0, 155, 93, 163][o[0]] && op >= 5 && body.memos.length === (op === 6 ? 2 : 3), 'STATEMENT')
      count = op === 5 ? 3 : 2
      const root = await source(Number(u64(b, 320)), hash(b, 128))
      keys.push(write(sessionAddress(payer, h)), write(page(b.subarray(160))), write(page(b.subarray(192))), meta(root))
      if (op === 5) {
        const num = u32(o, 1) === 1 ? u32(o, 13) : u32(o, 1), token = await asset(num), pool = key(o, 34)
        need(tradeAccounts, 'INVALID_ROUTE')
        const r = await tradeAccounts(token.mint, { programId, payer, venue: o[33], pool, rpc })
        need([pool, token.mint, vault, ata(vault, token), payer, token.tokenProgram].every((x, i) =>
          r.accounts?.[i]?.pubkey === x), 'INVALID_ROUTE')
        keys.push(write(key(c, 40)), meta(rev(num)), ...r.accounts)
      } else if (op === 6) {
        const num = u32(o, 1), to = key(o, 13)
        keys.push(write(to))
        if (num !== 1) {
          const token = await asset(num)
          keys.push(meta(rev(num)), meta(token.mint), meta(token.tokenProgram), write(ata(vault, token)), write(ata(to, token)))
          if (u64(o, 85)) keys.push(write(ata(payer, token)))
        }
      } else keys.push(write(pd('meter', o.subarray(9, 41))))
      const memos = body.memos.map(m => {
        const v = bytes(m)
        need(v.length <= 256, 'STATEMENT')
        return join(le(v.length, 2), v)
      })
      action = ix(op, keys, bytes(h), o, ...memos)
    } else if (kind === 'meter_close' || kind === 'meter_refund') {
      const root = bytes(a.root, 32), meter = pd('meter', root), d = await read(meter, 8)
      need(d.length >= 120 && d.length <= 376 && hash(d, 4) === hash(root), 'METER')
      const close = kind === 'meter_close', k = close ? a.k : 0
      need(k >= 0 && k <= u16(d, 36) && (!close || key(d, 46) === payer), 'METER')
      count = +(k < u16(d, 36))
      keys.push(write(meter))
      action = close ? ix(8, keys, le(k, 2), bytes(a.preimage, 32)) : ix(9, keys, root)
    } else fail('INVALID_INPUT')
    const out = [action], next = Math.max(0, q.count + count - full)
    if (next) keys.push(write(tree(n + 1)))
    const pending = q.count - q.inserted + count - next
    need(pending <= 64, 'QUEUE_FULL')
    const batch = Math.min(a.append ?? count, pending + next)
    if (batch && pending) out.push(append(n, Math.min(batch, pending)))
    if (batch > pending) out.push(append(n + 1, batch - pending))
    return out
  }
  return { programId, rpc, vault, instructions, snapshot, asset, trees, deposits, session, exists, status, sessionKey,
    pinned, pinInfo, spent, check, queue, shape: { begin: 2, queries: 35 } }
}
