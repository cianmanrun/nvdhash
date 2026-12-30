import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytes, join } from '../client/codec.mjs'
export {programSplit as split} from '../client/split.mjs'
const hash = (...args) => keccak_256(join(...args))

export function mock(publicInputs) {
  const pv = bytes(publicInputs,328)
  const digest = hash(new TextEncoder().encode('selora:mock'), pv)
  return {
    digest,
    begin: [join(Uint8Array.of(0), pv)],
    queries: Array.from({length:35}, (_,i) => {
      const id = Uint8Array.of(i)
      return join(id, hash(digest, id))
    }),
  }
}
