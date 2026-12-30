// Rebuild the fast-start lighting pass from the original baked voxel scene.
// Geometry, bounds, material indices and camera marks are byte-identical.
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const sharp = createRequire(new URL('../server/package.json',import.meta.url))('sharp')
const dir = new URL('../app/sea/',import.meta.url)
const baked = gunzipSync(readFileSync(new URL('world.bin',dir)))
const out = (name,ext,bytes) => {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0,12)
  const file = name+'-'+hash+'.'+ext
  writeFileSync(new URL(file,dir),bytes)
  console.log(file,bytes.length)
}
const o = 4 + baked.readUInt32LE()
const {nf,vdim} = JSON.parse(baked.subarray(4,o))
const vn = vdim.reduce((a,b)=>a*b,4)
if (baked.length !== o + nf*28 + vn*2) throw Error('Unexpected scene format')
// Keep the first material stream. The other two supply fine-grained surface
// variation, loaded with the final four-corner light maps after first paint.
const base = baked.subarray(0,o + nf*9)
const lit = baked.subarray(o+nf*12)
const tint = Buffer.alloc(4*nf)
for (let i=0; i<tint.length;i++) {
  const sum=lit[i]+lit[i+4*nf]+lit[i+8*nf]+lit[i+12*nf]
  tint[i]=Math.min(255,Math.round(sum/48)*12)
}
const volume = Buffer.from(lit.subarray(nf*16))
for (let i=0;i<volume.length;i++) volume[i]=Math.min(255, Math.round(volume[i]/16)*16)
out('dawn','bin',gzipSync(Buffer.concat([base,tint,volume]),{level:9}))
for (const name of ['wide','tall']) {
  const image=sharp(fileURLToPath(new URL(name+'.jpg',dir)))
  out(name,'webp',await image.resize({width:name==='wide'?1440:810,withoutEnlargement:true}).webp({quality:76,effort:5}).toBuffer())
}
