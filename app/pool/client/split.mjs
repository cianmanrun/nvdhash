import { keccak_256 } from './noble/sha3.js'
import { bytes, fail } from './codec.mjs'

// 只接受与任务 11 同一组 Plonky3 参数，域分隔不能从证明读取。
const [stark, pcs, fri] = [
  'c5000000000000000170332d756e69002d737461726b000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000c0695effa7a48008d751b6d1afa79004cb0f9af51a8ac00b610793451e21700d8fcf343d700000000600000000800000000000000000c000000000800000000000000000b000000000800000000000000002600000008000000000000000000000000000800000000000000001a0000000008000000000000000008000000000800000000000000000100000008000000000000000000008000000000000000',
  '0d010000000000000170332d667269002d7063730000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000aafc5381b152e0096c1b02d7c0b84005e33dddae4084500f4a227f74370610024d51d65fa00000000a8000000080000000000000000030000000008000000000000000001000000000800000000000000000100000008000000000000000000010000000800000000000000000200000000080000000000000000080000000008000000000000000001000000080000000000000000010000000008000000000000000001000000000800000000000000000100000008000000000000000000010000000800000000000000000100000000080000000000000000010000000008000000000000000001800000000000',
  '95000000000000000170332d667269000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006b637931e99f600e8f5de2847e86f006a27440fa260bd003bd37659bd1f7900c1e59fb1a800000000300000000800000000000000000500000000080000000000000000030000000008000000000000000003000000080000000000000000000380000000000000',
].map(x => bytes(x))
const P = 0xffffffff00000001n, G = 455906449640507599n, LDE = 12380578893860276750n
const sizes = [88,368,704,200,200], heights = [17,17,17,14,11]
const check = ok => { if (!ok) fail('INVALID_PROOF') }
const eq = (a,b) => a.length===b.length && a.every((x,i) => x === b[i])
const view = v => new DataView(v.buffer, v.byteOffset, v.byteLength)
function hash(...v) {
  const h = keccak_256.create()
  for (const a of v) h.update(a)
  return h.digest()
}
function fields(v) {
  const d = view(v)
  return Array.from({length:v.length/8}, (_,i) => {
    const x = d.getBigUint64(i*8,true)
    check(x < P)
    return x
  })
}

// u³ = u + 1。还原被省略的开值后，才能计算两层 FRI 的叶哈希。
const mod = x => (x % P + P) % P
const add = (a,b) => a.map((x,i) => mod(x+b[i]))
const sub = (a,b) => a.map((x,i) => mod(x-b[i]))
const scale = (a,b) => a.map(x => mod(x*b))
function mul([a,b,c],[d,e,f]) {
  const h = b*f+c*e
  return [a*d+h,a*e+b*d+h+c*f,a*f+b*e+c*d+c*f].map(mod)
}
function pow(a,n) {
  let x = 1n
  for (; n; n >>= 1n, a = a*a%P) if (n&1n) x = x*a%P
  return x
}
function inv([a,b,c]) {
  const t = a+c, u = t*t-b*(b+c), v = c*c-a*b, w = b*b-c*t
  const n = mod(a*u+c*v+b*w)
  check(n !== 0n)
  return scale([u,v,w],pow(n,P-2n))
}
const omega = Array.from({length:8}, (_,i) => pow(18446744069397807105n,BigInt(i)))
const inAir = i => i>=7 && i<45 || i>=49 && i<87 || i>=91 && (i-91)%7<3
function transcript(v) {
  const part = (p,n=32) => v.subarray(p,p+n)
  const pv = fields(part(0,328))
  check(pv.slice(0,4).every(x => x < 1n<<40n) && [...pv.slice(4,16),pv[40]].every(x => x < 1n<<32n))
  check(!eq(part(160),part(192)))
  const roots = [392,328,360,3952,3984].map(i => part(i))
  const opened = fields(part(424,3528)), poly = fields(part(4016,1544))
  let h
  const draw = i => view(h).getBigUint64(24-i*8)
  function sample(...args) {
    const a = []
    h = hash(...args)
    for (;;) {
      for (let j=0;j<4;j++) {
        const x = draw(j)
        if (x < P && a.push(x) === 3) return a
      }
      h = hash(h)
    }
  }
  sample(stark,roots[1],part(0,328))
  const z = sample(h,roots[2],roots[0])
  const batch = sample(h,pcs,part(424,3528))
  const beta = [sample(h,fri,roots[3]),sample(h,roots[4])]
  h = hash(hash(h,part(4016,1536)),part(5552,8))
  check((draw(0)&0x1ffffn) === 0n)
  const digest = h
  const idx = Array.from({length:35}, (_,i) => {
    const t = (i+1)%4
    if (!t) h = hash(h)
    return Number(draw(t)&0x1ffffn)
  })
  const w = [[1n,0n,0n]], d = [[0n,0n,0n],[0n,0n,0n]]
  for (let i=0;i<147;i++) {
    const j = i>=49 && i<91 ? 1 : 0
    d[j] = add(d[j],mul(w[i],opened.slice(3*i,3*i+3)))
    w.push(mul(w[i],batch))
  }
  return { digest, roots, z, beta, idx, w, d, poly }
}
function leaves(v,k,{z,beta,w,d,poly}) {
  const a = fields(v), hashes = [hash(v.subarray(0,88)),hash(v.subarray(88,456)),hash(v.subarray(456,1160))]
  let [p,q] = d, rev = 0n
  for (let i=0;i<17;i++) rev = 2n*rev+BigInt(k>>i&1)
  for (let i=0;i<7;i++) p = sub(p,scale(w[i],a[i]))
  for (let i=0;i<42;i++) {
    p = sub(p,scale(w[7+i],a[11+i]))
    q = sub(q,scale(w[49+i],a[11+i]))
  }
  for (let i=0;i<56;i++) p = sub(p,scale(w[91+i],a[57+11*Math.floor(i/7)+i%7]))
  let x = pow(LDE,rev), ix = pow(x,P-2n)
  const shift = [x*7n%P,0n,0n], r = sub(z,shift), s = sub(scale(z,G),shift)
  let y = mul(add(mul(p,s),mul(q,r)),inv(mul(r,s)))
  for (let j=0;j<2;j++) {
    const pos = k>>(3*j)&7, base = 145+j*25
    const row = Array.from({length:7}, (_,i) => a.slice(base+3*i,base+3*i+3))
    row.splice(pos,0,y)
    const raw = new Uint8Array(224), dv = view(raw)
    row.flat().forEach((n,i) => dv.setBigUint64(i*8,n,true))
    raw.set(v.subarray(base*8+168,base*8+200),192)
    hashes.push(hash(raw))
    let t = scale(beta[j],ix*omega[(pos&1)*4+(pos&2)+(pos>>2)])
    for (const n of [4,2,1]) {
      for (let i=0;i<n;i++) {
        const l = row[i*2], r = row[i*2+1]
        const ratio = i ? scale(t,omega[8-(i&1)*2-(i>>1)]) : t
        row[i] = add(add(l,r),mul(sub(l,r),ratio))
      }
      if (n>1) t = mul(t,t)
    }
    y = scale(row[0],P-(P-1n)/8n)
    x = pow(x,8n)
    if (!j) ix = pow(ix,8n)
  }
  let f = [0n,0n,0n]
  for (let i=189;i>=0;i-=3) f = add(scale(f,x),poly.slice(i,i+3))
  check(eq(f,y))
  return hashes
}

function wire(proof,publicInputs) {
  check(typeof proof==='string' || proof instanceof Uint8Array)
  const n = typeof proof === 'string' ? (proof.length-(proof.startsWith('0x')?2:0))/2 : proof.length
  check(n>=59832 && n<=115992 && (n-59832)%32===0)
  const v = new Uint8Array(n+328)
  v.set(bytes(publicInputs,328))
  v.set(bytes(proof,n),328)
  return v
}

// Session 绑定的是抽样前的 transcript，完整证明另由 verify 核对。
export function proofDigest(proof,publicInputs) {
  return transcript(wire(proof,publicInputs)).digest
}

// 同侧查询时，多证明只给出对侧父节点。附带的两个子节点必须回算到该父节点。
export function treeCap(idx,tops,roots,extra) {
  const side = idx[0]>>16, same = idx.every(k => (k>>16)===side)
  check(extra.length===(same?320:0))
  const cap = new Uint8Array(640)
  for (let j=0;j<5;j++) {
    const [children,parents] = tops[j]
    for (let i=0;i<2;i++) {
      const missing = same && i!==side, off = 64*j
      const l = missing ? extra.subarray(off,off+32) : children.get(i*2)
      const r = missing ? extra.subarray(off+32,off+64) : children.get(i*2+1)
      check(l?.length===32 && r?.length===32 && eq(hash(l,r),parents.get(i)))
      cap.set(l,128*j+64*i)
      cap.set(r,128*j+64*i+32)
    }
    check(eq(hash(parents.get(0),parents.get(1)),roots[j]))
  }
  return cap
}

function pieces(proof,publicInputs) {
  const v = wire(proof,publicInputs), s = transcript(v)
  const a = new Uint8Array(2825), b = new Uint8Array(3377)
  a.set(v.subarray(0,424))
  let pa = 424, pb = 0
  for (let i=0;i<147;i++) {
    const z = v.subarray(424+i*24,448+i*24)
    if (inAir(i)) { a.set(z,pa); pa+=24 }
    else { b.set(z,pb); pb+=24 }
  }
  b.set(v.subarray(3952,5560),pb)
  a[2824] = 100
  b[3376] = 101
  const queries = s.idx.map((_,i) => {
    const q = new Uint8Array(3673)
    q[3672] = i
    return q
  })
  let pos = 5560, off = 0
  function take(len) {
    check(pos+len<=v.length)
    const x = v.subarray(pos,pos+len)
    pos += len
    return x
  }
  const paths = sizes.map((size,j) => {
    for (const q of queries) q.set(take(size),off)
    off += size
    let keys = new Set(s.idx.map(i => i>>(17-heights[j]))), count = 0
    for (let h=heights[j];h;h--) {
      for (const k of keys) if (!keys.has(k^1)) count++
      keys = new Set([...keys].map(k => k>>1))
    }
    return take(count*32)
  })
  const extra = v.subarray(pos), tops = []
  check(!extra.length || extra.length===320)
  const hashes = queries.map((q,i) => leaves(q.subarray(0,1560),s.idx[i],s))
  // 压缩证明仅按序提供缺失的兄弟节点，补全后才能为每条查询复制独立路径。
  for (let j=0;j<5;j++) {
    let layer = new Map(), p = 0
    for (let i=0;i<35;i++) {
      const k = s.idx[i]>>(17-heights[j])
      if (layer.has(k)) check(eq(layer.get(k),hashes[i][j]))
      layer.set(k,hashes[i][j])
    }
    for (let depth=heights[j];depth;depth--) {
      const parents = new Map()
      for (const k of [...layer.keys()].sort((a,b) => a-b)) {
        if (!layer.has(k^1)) {
          layer.set(k^1,paths[j].subarray(p,p+32))
          p += 32
        }
        if (!parents.has(k>>1)) parents.set(k>>1,hash(layer.get(k&~1),layer.get(k|1)))
      }
      if (depth===2) tops.push([layer,parents])
      if (depth>2) {
        queries.forEach((q,i) => q.set(layer.get((s.idx[i]>>(17-depth))^1),off))
        off += 32
      }
      layer = parents
    }
    check(p===paths[j].length && eq(layer.get(0),s.roots[j]))
  }
  b.set(treeCap(s.idx,tops,s.roots,extra),2736)
  return {begin:[a,b],queries,digest:s.digest}
}

// 任务 11 的两层树顶格式，指令标签在末尾。
export function split(proof,publicInputs) {
  const {begin,queries} = pieces(proof,publicInputs)
  return {begin,queries}
}

// 任务 13 的 check.rs 单独接收分片，首字节是各组内的编号。
export function programSplit(proof,publicInputs) {
  const result = pieces(proof,publicInputs)
  for (const group of [result.begin,result.queries]) group.forEach((piece,i) => {
    piece.copyWithin(1,0,-1)
    piece[0] = i
  })
  return result
}
