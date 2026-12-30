import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { inspect, MAX_BYTES } from '../client/inspect.js'
import { createCounter } from '../gguf.mjs'
import { fixture, header, tensor, arch, kv, str, u32, u64 } from './fixture.mjs'

const cat = (...parts) => Buffer.concat(parts), zeros = n => Buffer.alloc(n)
const one = tensor('a', [8], 0, 0), quant = kv('general.quantization_version', 4, u32(2))
const file = (t = one, pairs = [arch]) => cat(header([t], pairs), zeros(32))
const metadata = (...pairs) => file(one, [arch, ...pairs])
const array = (type, count, data) => kv('tokens', 9, cat(u32(type), u64(count), data))
const change = (index, value, b = file()) => {
  b[index] = value
  return b
}
function count(b, step = b.length) {
  const counter = createCounter(b.length)
  for (let i = 0; i < b.length; i += step) counter.push(b.subarray(i, i + step))
  return counter.finish()
}

const malformed = {
  'short header': zeros(16),
  'incorrect signature': change(0, 0),
  'incorrect version': change(4, 2),
  'no tensors': change(8, 0),
  'excess tensors': change(11, 1),
  'excess metadata': change(18, 1),
  'unsafe count': change(15, 128),
  'missing architecture': file(one, []),
  'invalid architecture': file(one, [kv('general.architecture', 8, str('!'))]),
  'duplicate key': metadata(arch),
  'empty key': metadata(kv('', 4, u32(0))),
  'non-ASCII key': metadata(kv('测', 4, u32(0))),
  'unknown metadata type': metadata(kv('x', 13, zeros(8))),
  'invalid Boolean': metadata(kv('x', 7, Buffer.of(2))),
  'invalid Boolean array': metadata(array(7, 2, Buffer.of(0, 3))),
  'nested array': metadata(array(9, 0, zeros(0))),
  'oversized array': metadata(array(8, 2 ** 20 + 1, zeros(0))),
  'oversized string': metadata(kv('x', 8, u64(2 ** 25))),
  'truncated string': metadata(kv('x', 8, u64(500))),
  'invalid UTF-8': metadata(kv('x', 8, str(Buffer.of(255)))),
  'non-model': metadata(kv('general.type', 8, str('adapter'))),
  'split file': metadata(kv('split.count', 2, Buffer.of(2, 0))),
  'alignment type': metadata(kv('general.alignment', 5, u32(8))),
  'zero alignment': metadata(kv('general.alignment', 4, u32(0))),
  'non-power-of-two alignment': metadata(kv('general.alignment', 4, u32(24))),
  'excessive alignment': metadata(kv('general.alignment', 4, u32(8192))),
  'empty tensor name': file(tensor('', [8], 0, 0)),
  'NUL tensor name': file(tensor('a\0b', [8], 0, 0)),
  'long tensor name': file(tensor('x'.repeat(64), [8], 0, 0)),
  'duplicate tensor name': cat(header([one, tensor('a', [8], 0, 32)]), zeros(64)),
  'rank zero': file(tensor('x', [], 0, 0)),
  'rank five': file(tensor('x', [1,1,1,1,1], 0, 0)),
  'zero dimension': file(tensor('x', [8,0], 0, 0)),
  'dimension overflow': file(tensor('x', [2 ** 32, 2 ** 30], 0, 0)),
  'unknown type': file(tensor('x', [8], 4, 0)),
  'short quantized row': file(tensor('x', [16,2], 2, 0), [arch, quant]),
  'missing quantization version': file(tensor('x', [32], 2, 0)),
  'obsolete quantization version': metadata(kv('general.quantization_version', 4, u32(1))),
  'misaligned tensor offset': file(tensor('x', [1], 0, 1)),
  'unexpected gap': cat(header([tensor('x', [8], 0, 32)]), zeros(64)),
  'overlap': cat(header([one, tensor('b', [8], 0, 0)]), zeros(64)),
  'out of bounds': file(tensor('x', [9], 0, 0)),
  'nonzero header padding': change(127, 1),
  'truncated final tensor': file().subarray(0, -1),
  'excess data': cat(file(), zeros(1))
}
for (const [name, bytes] of Object.entries(malformed)) {
  test('GGUF rejects ' + name, async () => {
    const error = { code: 'INVALID_GGUF', message: /^[A-Z].+\.$/ }
    assert.throws(() => count(bytes, 7), error)
    await assert.rejects(inspect(new Blob([bytes])), error)
  })
}

test('GGUF caps the header before reading a fourth 16 MiB value', () => {
  const c = createCounter(MAX_BYTES)
  const prefix = cat(Buffer.from('GGUF'), u32(3), u64(1), u64(6), arch)
  const chunk = zeros(1024 ** 2)
  c.push(prefix)
  for (let i = 0; i < 3; i++) {
    c.push(kv('x' + i, 8, u64(16 * chunk.length)))
    for (let j = 0; j < 16; j++) c.push(chunk)
  }
  assert.throws(() => c.push(cat(kv('x3', 8, u64(16 * chunk.length)), zeros(128))), /64 MiB/)
})

test('GGUF inspection reads exactly the header and applies the smaller capacity limit', async () => {
  for (const size of [2 * 1024 ** 3, MAX_BYTES, MAX_BYTES + 32]) {
    const { header } = fixture(size)
    let read = 0
    const model = { size, slice(start, end) {
      assert.equal(start, read)
      assert.ok(end <= header.length)
      read = end
      return new Blob([header.subarray(start, end)])
    } }
    const result = await inspect(model)
    assert.equal(read, header.length)
    assert.equal(result.params, String((size - read) / 4))
    assert.equal(result.params, result.coins)
    assert.equal(result.fits, size <= MAX_BYTES)
    assert.equal(!!result.reason, !result.fits)
    read = 0
    assert.equal((await inspect(model, { maxBytes: size - 1 })).fits, false)
  }
})

test('GGUF counts every element and binds exact UTF-8 names, shapes, types and bytes', async () => {
  const parts = [['𐀀', [2,2], 0, 16], ['\ue000', [32], 2, 18], ['a', [3], 1, 6]]
  const sha = (...chunks) => createHash('sha256').update(cat(...chunks)).digest()
  const leaves = parts.map(([name, shape, type, n]) =>
    sha(Buffer.of(0), str(name), u32(shape.length), ...shape.map(u64), u32(type), sha(Buffer.alloc(n, n))))
  const pair = (a, b) => sha(Buffer.of(1), a, b)
  const root = pair(pair(leaves[2], leaves[1]), pair(leaves[0], leaves[0])).toString('hex')
  for (const alignment of [32, 64]) {
    const meta = [arch, quant, kv('general.alignment', 4, u32(alignment)),
      array(8, 3, cat(str(''), str('aaa'), str('bbb')))]
    const head = header(parts.map(([name, shape, type], i) => tensor(name, shape, type, i * alignment)), meta, alignment)
    const b = cat(head, ...parts.map(([,,,n]) => cat(Buffer.alloc(n, n), zeros(alignment - n))))
    assert.equal((await inspect(new Blob([b]))).params, '39')
    for (const step of [1, 13, 32, b.length]) {
      assert.deepEqual(count(b, step), { params: '39', commitment: root, firstDataOffset: head.length })
    }
    b[head.length] ^= 1
    assert.notEqual(count(b).commitment, root)
    b[b.length - 1] = 1
    assert.throws(() => count(b), /padding/)
    parts.reverse()
  }
})

test('GGUF single-leaf test vector and stream boundaries', () => {
  const b = cat(fixture(256).header, zeros(128))
  assert.equal(count(b).commitment, '2d630e51360c5dac846575a1e4cef699b2708e02930e7345038608ef82474f5b')
  const c = createCounter(256)
  c.push(b.subarray(0, 255))
  assert.throws(() => c.finish(), /incomplete/)
  assert.throws(() => c.push(zeros(2)), /exceeds/)
  assert.throws(() => createCounter(256).push(zeros(4)), /signature/)
})
