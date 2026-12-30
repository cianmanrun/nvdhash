// 在项目根运行 node node_modules/esbuild/bin/esbuild server/pool/pda.mjs --bundle --format=esm --minify --outfile=app/pool/pda.mjs
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'

const marker = new TextEncoder().encode('ProgramDerivedAddress')
export function derive(program, seeds) {
  if (program.length === 32 && seeds.length <= 15 && seeds.every(x => x instanceof Uint8Array && x.length <= 32)) {
    for (let i = 255; i > 0; i--) {
      const h = sha256.create()
      for (const s of seeds) h.update(s)
      const key = h.update(Uint8Array.of(i)).update(program).update(marker).digest()
      try { ed25519.ExtendedPoint.fromHex(key, true) } catch { return key }
    }
  }
  throw Object.assign(Error('ADDRESS'), { code: 'ADDRESS' })
}
