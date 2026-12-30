import { invalid, readHeader } from './gguf.js'

export const MAX_BYTES = 32 * 1024 ** 3

export async function inspect(file, { maxBytes = MAX_BYTES } = {}) {
  const size = file.size, reader = readHeader(size)
  let result = reader.next(), offset = 0
  while (!result.done) {
    const end = offset + result.value
    const b = new Uint8Array(await file.slice(offset, end).arrayBuffer())
    if (b.length !== result.value) invalid('The GGUF header is incomplete.')
    result = reader.next(b)
    offset = end
  }
  const { params, firstDataOffset } = result.value
  const fits = Number.isSafeInteger(maxBytes) && size <= Math.min(maxBytes, MAX_BYTES)
  const reason = fits ? '' : size > MAX_BYTES ? 'The GGUF file exceeds the 32 GiB upload limit.' :
    'The GGUF file exceeds the available model capacity on this machine.'
  return { params, coins: params, size, fits, reason, firstDataOffset }
}
