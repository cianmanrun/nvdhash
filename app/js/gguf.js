import {inspect as inspectLayout} from '../vendor/machine/inspect.js'

// Use the same parser as the sealing client, including validated tensor extents.
export async function inspect(file) {
  if (!file || file.size < 24) throw Object.assign(Error('Incomplete GGUF header'), {code:'FORMAT'})
  const info = await inspectLayout(file)
  if (!info.fits) throw Object.assign(Error(info.reason), {code:'INVALID_GGUF'})
  const head = new DataView(await file.slice(0, 16).arrayBuffer())
  return { params: BigInt(info.params), bytes: file.size, tensors: Number(head.getBigUint64(8,true)),
    version:head.getUint32(4,true), firstDataOffset:info.firstDataOffset }
}
