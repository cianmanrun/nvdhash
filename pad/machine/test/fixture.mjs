import { Buffer } from 'node:buffer'

export const u32 = value => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(value)
  return b
}
export const u64 = value => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(value))
  return b
}
export const str = s => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)])
export const kv = (key, type, value) => Buffer.concat([str(key), u32(type), value])
export const arch = kv('general.architecture', 8, str('llama'))
export const tensor = (name, shape, type, offset) =>
  Buffer.concat([str(name), u32(shape.length), ...shape.map(u64), u32(type), u64(offset)])

export function header(tensors, metadata = [arch], alignment = 32) {
  const b = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(metadata.length),
    ...metadata, ...tensors])
  return Buffer.concat([b, Buffer.alloc((alignment - b.length % alignment) % alignment)])
}

// 压测只生成头，剩余部分用同一块零缓冲区分批发送。
export function fixture(size) {
  if (!Number.isSafeInteger(size) || size <= 128 || size % 32) throw new RangeError('Invalid fixture size.')
  return { header: header([tensor('weight', [(size - 128) / 4], 0, 0)]), size }
}
