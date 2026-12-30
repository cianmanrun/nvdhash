const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const check = (ok, code = 'INVALID_TRANSACTION') => {
  if (!ok) throw Object.assign(new Error(code), { code })
}
export function base58(bytes) {
  check(bytes instanceof Uint8Array, 'BASE58')
  let n = 0n, out = '', zeros = 0
  while (bytes[zeros] === 0) zeros++
  for (const b of bytes) n = n * 256n + BigInt(b)
  while (n) { out = alphabet[Number(n % 58n)] + out; n /= 58n }
  return '1'.repeat(zeros) + out
}
export function unbase58(s) {
  check(typeof s === 'string', 'BASE58')
  let n = 0n, zeros = 0
  const out = []
  while (s[zeros] === '1') zeros++
  for (const c of s) {
    const i = alphabet.indexOf(c)
    check(i >= 0, 'BASE58')
    n = n * 58n + BigInt(i)
  }
  while (n) { out.push(Number(n & 255n)); n >>= 8n }
  const bytes = new Uint8Array(zeros + out.length)
  bytes.set(out.reverse(), zeros)
  return bytes
}

const address = s => {
  check(typeof s === 'string' && s.length >= 32 && s.length <= 44, 'ADDRESS')
  const bytes = unbase58(s)
  check(bytes.length === 32, 'ADDRESS')
  return bytes
}
const short = n => n < 128 ? [n] : [n & 127 | 128, n >> 7]
const validHeap = n => Number.isInteger(n) && n >= 32768 && n <= 262144 && n % 1024 === 0
const limit = (n, v1) => check(n <= (v1 ? 4096 : 1232), 'TX_SIZE')

// SIMD-0385 的优先费是整笔 lamports。两项资源上限省略时链上都按零处理。
function config(units = 1400000, priority = 0n, size = 67108864, heap) {
  check(Number.isInteger(units) && units > 0 && units <= 1400000)
  check(Number.isInteger(size) && size > 0 && size <= 67108864)
  check(heap === undefined || validHeap(heap))
  check((typeof priority === 'bigint' || Number.isSafeInteger(priority)) && priority >= 0 && priority < 1n << 64n)
  const mask = 12 | (priority ? 3 : 0) | (heap ? 16 : 0)
  const bytes = new Uint8Array(8 + (priority ? 8 : 0) + (heap ? 4 : 0))
  const v = new DataView(bytes.buffer), i = priority ? 8 : 0
  if (priority) v.setBigUint64(0, BigInt(priority), true)
  v.setUint32(i, units, true)
  v.setUint32(i + 4, size, true)
  if (heap) v.setUint32(i + 8, heap, true)
  return { mask, bytes }
}

// 池子交易只有 payer 签名。账户可写权限跨指令合并，指令内的重复索引保留。
export function message({ payer, blockhash, instructions, units, priority, loadedAccountsDataSizeLimit, heapSize, version = 1 }) {
  const v1 = version === 1
  check(v1 || version === 'legacy')
  check(Array.isArray(instructions) && instructions.length <= 64)
  const hash = address(blockhash), metas = new Map([[payer, true]])
  for (const ix of instructions) {
    check(ix && ix.programId !== payer && Array.isArray(ix.keys) && ix.keys.length <= 255 && ix.data instanceof Uint8Array)
    limit(ix.data.length, v1)
    for (const k of ix.keys) {
      check(k && (!k.isSigner || k.pubkey === payer))
      metas.set(k.pubkey, !!k.isWritable || !!metas.get(k.pubkey))
    }
    if (!metas.has(ix.programId)) metas.set(ix.programId, false)
    check(metas.size <= 64)
  }
  const accounts = [...metas.keys()].sort((a, b) => metas.get(b) - metas.get(a))
  const header = [1, 0, accounts.filter(k => !metas.get(k)).length]
  const keys = accounts.flatMap(k => [...address(k)])
  const heads = [], payload = []
  for (const ix of instructions) {
    const p = accounts.indexOf(ix.programId), ids = ix.keys.map(k => accounts.indexOf(k.pubkey)), n = ix.data.length
    if (v1) {
      heads.push(p, ids.length, n & 255, n >> 8)
      payload.push(...ids, ...ix.data)
    } else payload.push(p, ...short(ids.length), ...ids, ...short(n), ...ix.data)
    limit(payload.length, v1)
  }
  let msg
  if (v1) {
    const { mask, bytes } = config(units, priority, loadedAccountsDataSizeLimit, heapSize)
    msg = [129, ...header, mask, 0, 0, 0, ...hash, instructions.length, accounts.length, ...keys, ...bytes, ...heads, ...payload]
  } else {
    check(units === undefined && (priority === undefined || priority === 0 || priority === 0n) &&
      loadedAccountsDataSizeLimit === undefined && heapSize === undefined)
    msg = [...header, accounts.length, ...keys, ...hash, instructions.length, ...payload]
  }
  limit(msg.length + (v1 ? 64 : 65), v1)
  return Uint8Array.from(msg)
}

export function transaction(msg, signature = new Uint8Array(64)) {
  check(msg instanceof Uint8Array && signature instanceof Uint8Array && signature.length === 64)
  const v1 = msg[0] === 129
  check(msg[+v1] === 1 && msg[+v1 + 1] === 0)
  limit(msg.length + (v1 ? 64 : 65), v1)
  return v1 ? Uint8Array.of(...msg, ...signature) : Uint8Array.of(1, ...signature, ...msg)
}

// 只解析本模块支持的单签封装，签名验证由调用方完成。
export function decodeTransaction(raw) {
  check(raw instanceof Uint8Array && (raw[0] === 129 || raw[0] === 1))
  const v1 = raw[0] === 129
  limit(raw.length, v1)
  const message = v1 ? raw.subarray(0, -64) : raw.subarray(65)
  const signature = v1 ? raw.subarray(-64) : raw.subarray(1, 65)
  const view = new DataView(message.buffer, message.byteOffset, message.length)
  let i = +v1
  const take = n => {
    check(i + n <= message.length)
    i += n
    return message.subarray(i - n, i)
  }
  const byte = () => take(1)[0]
  const u32 = () => { take(4); return view.getUint32(i - 4, true) }
  const length = () => {
    const lo = byte()
    if (lo < 128) return lo
    const hi = byte()
    check(hi > 0 && hi < 128)
    return (lo & 127) + (hi << 7)
  }
  check(byte() === 1 && byte() === 0)
  const readonly = byte(), mask = v1 ? u32() : 0
  check(mask <= 31 && (mask & 3) % 3 === 0)
  let blockhash, count, priority = 0n
  if (v1) { blockhash = base58(take(32)); count = byte() }
  const n = byte()
  check(n <= 64 && n > readonly)
  const accounts = Array.from({ length: n }, () => base58(take(32)))
  check(new Set(accounts).size === n)
  if (!v1) { blockhash = base58(take(32)); count = byte() }
  check(count <= 64)
  if (mask & 3) { take(8); priority = view.getBigUint64(i - 8, true) }
  const units = mask & 4 ? u32() : 0
  const loadedAccountsDataSizeLimit = mask & 8 ? u32() : 0
  const heapSize = mask & 16 ? u32() : 32768
  check(validHeap(heapSize))
  const heads = v1 && Array.from({ length: count }, () => [byte(), byte(), byte() | byte() << 8])
  const instructions = Array.from({ length: count }, (_, j) => {
    const [p, size, bytes] = v1 ? heads[j] : [byte(), length()]
    check(p > 0 && p < n && size <= 255)
    const keys = Array.from(take(size), idx => {
      check(idx < n)
      return { pubkey: accounts[idx], isSigner: idx === 0, isWritable: idx < n - readonly }
    })
    return { programId: accounts[p], keys, data: take(v1 ? bytes : length()) }
  })
  check(i === message.length)
  return { version: v1 ? 1 : 'legacy', payer: accounts[0], blockhash, instructions, message, signature,
    ...(v1 && { units, priority, loadedAccountsDataSizeLimit, heapSize }) }
}
