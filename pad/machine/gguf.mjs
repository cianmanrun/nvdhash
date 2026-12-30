import { createHash } from 'node:crypto'
import { invalid, readHeader } from './client/gguf.js'

function hash(tag, a, b) {
  return createHash('sha256').update(Uint8Array.of(tag)).update(a).update(b).digest()
}

function root(tensors) {
  let row = tensors.sort((a, b) => Buffer.compare(a.name, b.name)).map(t => t.leaf)
  while (row.length > 1) {
    const next = []
    for (let i = 0; i < row.length; i += 2) next.push(hash(1, row[i], row[i + 1] ?? row[i]))
    row = next
  }
  return row[0].toString('hex')
}

export function createCounter(size) {
  const reader = readHeader(size)
  let state = reader.next(), received = 0, index = 0, digest, closed = false
  return {
    push(bytes) {
      if (closed || !(bytes instanceof Uint8Array) || bytes.length > size - received)
        invalid('The GGUF stream exceeds the declared size or has ended.')
      closed = true
      let pos = 0
      while (!state.done && pos < bytes.length) {
        const chunk = bytes.subarray(pos, pos + state.value)
        state = reader.next(chunk)
        pos += chunk.length
      }
      while (pos < bytes.length) {
        const { firstDataOffset, tensors } = state.value
        const t = tensors[index], at = received + pos - firstDataOffset
        const start = t ? t.offset : size - firstDataOffset
        if (at < start) {
          const padding = bytes.subarray(pos, pos + start - at)
          if (padding.some(Boolean)) invalid('GGUF tensor padding must contain only zeros.')
          pos += padding.length
          continue
        }
        const part = bytes.subarray(pos, pos + t.end - at)
        digest ??= createHash('sha256')
        digest.update(part)
        pos += part.length
        if (at + part.length === t.end) {
          t.leaf = hash(0, t.descriptor, digest.digest())
          digest = undefined
          index++
        }
      }
      received += bytes.length
      closed = false
    },
    finish() {
      if (closed || !state.done || received !== size || index !== state.value.tensors.length)
        invalid('The GGUF stream is incomplete or has ended.')
      closed = true
      const { params, firstDataOffset, tensors } = state.value
      return { params, commitment: root(tensors), firstDataOffset }
    }
  }
}
