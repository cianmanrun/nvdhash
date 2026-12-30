// GGML type IDs, elements per block and bytes per block from gguf-py/gguf/constants.py.
const blocks = {
  0:[1,4], 1:[1,2], 2:[32,18], 3:[32,20], 6:[32,22], 7:[32,24], 8:[32,34], 9:[32,36],
  10:[256,84], 11:[256,110], 12:[256,144], 13:[256,176], 14:[256,210], 15:[256,292],
  16:[256,66], 17:[256,74], 18:[256,98], 19:[256,50], 20:[32,18], 21:[256,110],
  22:[256,82], 23:[256,136], 24:[1,1], 25:[1,2], 26:[1,4], 27:[1,8], 28:[1,8],
  29:[256,56], 30:[1,2], 34:[256,54], 35:[256,66], 39:[32,17], 40:[64,36], 41:[128,18],
  42:[64,18], 43:[1,1], 143:[128,28]
}
const widths = [1,1,2,2,4,4,4,1,0,0,8,8,8], cap = 64 * 1024 ** 2
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
export const invalid = message => { throw Object.assign(new Error(message), { code: 'INVALID_GGUF' }) }

// Bound header reads by the minimum encoded size of the remaining records.
export function* readHeader(size) {
  if (!Number.isSafeInteger(size) || size < 24) invalid('The GGUF file is incomplete.')
  let bytes = new Uint8Array(4096), view = new DataView(bytes.buffer), pos = 0, used = 0, reserve = 0
  function* take(n, extra = 0) {
    const end = pos + n
    if (end > used) {
      const target = end + reserve + extra
      if (target > cap) invalid('The GGUF header exceeds 64 MiB.')
      if (target > size) invalid('The GGUF header exceeds the file size.')
      while (used < target) {
        const chunk = yield Math.min(target - used, 4 * 1024 ** 2)
        if (!chunk.length || chunk.length > target - used) invalid('The GGUF header is incomplete.')
        if (used + chunk.length > bytes.length) {
          const next = new Uint8Array(Math.min(cap, Math.max(2 * bytes.length, used + chunk.length)))
          next.set(bytes)
          bytes = next
          view = new DataView(bytes.buffer)
        }
        bytes.set(chunk, used)
        used += chunk.length
      }
    }
    pos = end
    return end - n
  }
  function* u32() {
    const at = yield* take(4)
    return view.getUint32(at, true)
  }
  function* u64(extra = 0) {
    const at = yield* take(8, extra)
    const n = view.getBigUint64(at, true)
    if (n > BigInt(Number.MAX_SAFE_INTEGER)) invalid('A GGUF integer exceeds the supported range.')
    return Number(n)
  }
  function* string(max = 16 * 1024 ** 2, extra = 0) {
    const n = yield* u64(extra)
    if (n > max) invalid('A GGUF string exceeds the permitted length.')
    const start = yield* take(n, extra)
    try { return utf8.decode(bytes.subarray(start, pos)) }
    catch { invalid('GGUF strings must contain valid UTF-8.') }
  }
  if ((yield* u32()) !== 0x46554747) invalid('The file does not contain a GGUF signature.')
  if ((yield* u32()) !== 3) invalid('The file must use little-endian GGUF version 3.')
  const count = yield* u64(), pairs = yield* u64()
  if (!count || count > 65536 || pairs > 16384) invalid('The GGUF record counts are invalid.')
  const keys = new Set(), names = new Set(), tensors = []
  let alignment = 32, params = 0, offset = 0, end = 0
  const align = n => Math.ceil(n / alignment) * alignment
  for (let i = 0; i < pairs; i++) {
    reserve = 14 * (pairs - i - 1) + 33 * count
    const key = yield* string(65535), type = yield* u32()
    if (!/^[\x21-\x7e]+$/.test(key) || keys.has(key)) invalid('A GGUF metadata key is invalid or duplicated.')
    keys.add(key)
    if (key === 'general.alignment' || key === 'general.quantization_version') {
      if (type !== 4) invalid('A GGUF format setting must have type UINT32.')
      const value = yield* u32()
      if (key === 'general.alignment') {
        if (value < 8 || value > 4096 || value & (value - 1)) invalid('The GGUF alignment is invalid.')
        alignment = value
      } else if (value !== 2) invalid('The GGUF quantization version is unsupported.')
    } else if (key === 'general.architecture' || key === 'general.type') {
      if (type !== 8) invalid('The GGUF model identity must have type STRING.')
      const value = yield* string(128)
      if (key === 'general.type' ? value !== 'model' : !/^[a-z0-9_-]+$/.test(value))
        invalid('The GGUF file must describe a model with a valid architecture.')
    } else if (key === 'split.count' || key === 'split.no') {
      if (type !== 2) invalid('The GGUF shard settings must have type UINT16.')
      const at = yield* take(2)
      if (view.getUint16(at, true) !== (key === 'split.count' ? 1 : 0))
        invalid('The model must occupy a single GGUF file.')
    } else {
      const t = type === 9 ? yield* u32() : type, n = type === 9 ? yield* u64() : 1
      if (t === 9 || t >= widths.length || n > 2 ** 20) invalid('A GGUF value type or array length is unsupported.')
      if (t === 8) {
        for (let j = n; j; j--) yield* string(undefined, 8 * (j - 1))
      } else {
        const at = yield* take(n * widths[t])
        if (t === 7 && bytes.subarray(at, pos).some(b => b > 1)) invalid('A GGUF Boolean value is invalid.')
      }
    }
  }
  if (!keys.has('general.architecture')) invalid('The GGUF model architecture is required.')
  for (let i = 0; i < count; i++) {
    reserve = 33 * (count - i - 1)
    const start = pos, name = yield* string(63), rank = yield* u32()
    if (!name || /[\x00-\x1f\x7f]/.test(name) || names.has(name)) invalid('A tensor name is invalid or duplicated.')
    names.add(name)
    if (rank < 1 || rank > 4) invalid('The tensor rank must be between one and four.')
    let elements = 1, row
    for (let j = 0; j < rank; j++) {
      const dimension = yield* u64()
      if (!j) row = dimension
      elements *= dimension
      if (!elements || !Number.isSafeInteger(elements)) invalid('The tensor dimensions are invalid.')
    }
    const type = yield* u32(), [block, width] = blocks[type] || []
    if (!block || row % block) invalid('The tensor type or quantization block size is unsupported.')
    if (block > 1 && !keys.has('general.quantization_version')) invalid('The quantization version is required.')
    // Preserve the encoded name and dimensions without normalization.
    const descriptor = bytes.slice(start, pos)
    if ((yield* u64()) !== offset) invalid('The tensor offsets are inconsistent with the aligned layout.')
    end = offset + elements / block * width
    params += elements
    if (!Number.isSafeInteger(end) || end > size || !Number.isSafeInteger(params))
      invalid('The GGUF tensor size exceeds the supported range.')
    tensors.push({ name: descriptor.subarray(8, descriptor.length - 8 - rank * 8), descriptor, offset, end })
    offset = align(end)
  }
  const firstDataOffset = align(pos), pad = yield* take(firstDataOffset - pos)
  if (bytes.subarray(pad, pos).some(Boolean)) invalid('GGUF header padding must contain only zeros.')
  if (size !== firstDataOffset + end && size !== firstDataOffset + offset)
    invalid('The GGUF file size does not match the tensor layout.')
  return { params: String(params), firstDataOffset, tensors }
}
