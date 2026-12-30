// 只读 GGUF 的文件头，数出全部张量的元素个数。文件不离开这台设备，几个 GB 的数据区不读
const fault = (code) => Object.assign(Error(code), { code }), dec = new TextDecoder('utf-8', { fatal: false }), WIDTH = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8]
export async function inspect(file) {
  if (!file || file.size < 24) throw fault('FORMAT')
  let buf = new Uint8Array(await file.slice(0, Math.min(file.size, 1 << 22)).arrayBuffer()), dv = new DataView(buf.buffer), pos = 0
  // 词表在文件头里，可能有几十兆：不够就翻倍再读
  const need = async (n) => { while (pos + n > buf.length) { if (buf.length >= file.size || buf.length >= 1 << 29) throw fault('FORMAT'); buf = new Uint8Array(await file.slice(0, Math.min(file.size, buf.length * 4)).arrayBuffer()); dv = new DataView(buf.buffer) } }
  const u32 = async () => { if (pos + 4 > buf.length) await need(4); pos += 4; return dv.getUint32(pos - 4, true) }
  const u64 = async () => { if (pos + 8 > buf.length) await need(8); pos += 8; const v = dv.getBigUint64(pos - 8, true); if (v > 1n << 52n) throw fault('FORMAT'); return Number(v) }
  const skip = async (n) => { if (pos + n > buf.length) await need(n); pos += n }
  const str = async (max) => { const n = await u64(); if (n > max) throw fault('FORMAT'); await skip(n); return n }
  async function value(type, depth = 0) {
    if (type === 8) return str(1 << 26)
    if (type === 9) { const item = await u32(), n = await u64(); if (depth || n > 1 << 26) throw fault('FORMAT'); if (item === 8 || item === 9) { for (let i = 0; i < n; i++) await value(item, 1); return } if (!WIDTH[item]) throw fault('FORMAT'); return skip(WIDTH[item] * n) }
    if (!WIDTH[type]) throw fault('FORMAT'); return skip(WIDTH[type])
  }
  if (await u32() !== 0x46554747) throw fault('FORMAT')
  const version = await u32(); if (version < 2 || version > 3) throw fault('VERSION')
  const tensors = await u64(), fields = await u64(); if (!tensors || tensors > 1e6 || fields > 1e6) throw fault('FORMAT')
  for (let i = 0; i < fields; i++) { await str(4096); await value(await u32()) }
  let params = 0n; const seen = new Set()
  for (let i = 0; i < tensors; i++) {
    const n = await str(4096), name = dec.decode(buf.subarray(pos - n, pos)); if (seen.has(name)) throw fault('FORMAT'); seen.add(name)
    const dims = await u32(); if (!dims || dims > 8) throw fault('FORMAT')
    let size = 1n; for (let d = 0; d < dims; d++) { const x = BigInt(await u64()); if (!x) throw fault('FORMAT'); size *= x; if (size > 1n << 50n) throw fault('FORMAT') }
    await u32(); await u64(); params += size
  }
  return { params, tensors, version, bytes: file.size }
}
