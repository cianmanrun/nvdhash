// 方块世界的画笔：一个三维格子加一套材质，场景文件用它搭东西
export const hash = (x, y = 0, z = 0, s = 0) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ Math.imul(s | 0, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296 }
const S = (t) => t * t * (3 - 2 * t), L = (a, b, t) => a + (b - a) * t
export const noise2 = (x, y, s = 0) => { const i = Math.floor(x), j = Math.floor(y), u = S(x - i), v = S(y - j); return L(L(hash(i, j, 0, s), hash(i + 1, j, 0, s), u), L(hash(i, j + 1, 0, s), hash(i + 1, j + 1, 0, s), u), v) }
export const fbm2 = (x, y, o = 4, s = 0) => { let a = 0.5, r = 0, n = 0; for (let i = 0; i < o; i++) { r += a * noise2(x, y, s + i); n += a; a *= 0.5; x *= 2.03; y *= 2.03 } return r / n }
export const noise3 = (x, y, z, s = 0) => { const k = Math.floor(z), w = S(z - k); return L(noise2(x, y, s + k * 57), noise2(x, y, s + (k + 1) * 57), w) }
export const rng = (seed) => { let a = seed >>> 0; const f = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }; f.int = (a, b) => a + Math.floor(f() * (b - a + 1)); f.pick = (l) => l[Math.floor(f() * l.length)]; f.on = (p) => f() < p; return f }
const hex = (h) => { const n = parseInt(h.slice(1), 16), f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return [f(n >> 16), f((n >> 8) & 255), f(n & 255)] }
export class World {
  constructor(nx, ny, nz) { this.nx = nx; this.ny = ny; this.nz = nz; this.v = new Uint8Array(nx * ny * nz); this.mats = [null]; this.id = {} }
  // c 颜色, t 贴图名, s 贴图盖几格, vr 逐格深浅, e 发光色, ei 发光强度, lamp 当灯算, g 1=第二组灯, k 0普通 1代码雨 2闪灯 3湿面 4水 5叶子, sp 反光, open 不挡光, top/bot 顶面底面用别的材质
  mat(name, o) { const m = { name, c: hex(o.c || '#808080'), t: o.t || 'grain', s: o.s || 1, vr: o.vr ?? 0.12, e: o.e ? hex(o.e) : [0, 0, 0], ei: o.ei || 0, li: o.li ?? o.ei ?? 0, lamp: !!o.lamp, g: o.g || 0, k: o.k || 0, sp: o.sp || 0, open: !!o.open, top: o.top, bot: o.bot }; this.id[name] = this.mats.length; this.mats.push(m); return this.id[name] }
  m(n) { if (typeof n === 'number') return n; const i = this.id[n]; if (i === undefined) throw Error('没有材质 ' + n); return i }
  i(x, y, z) { return x + this.nx * (z + this.nz * y) }
  in(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz }
  get(x, y, z) { x |= 0; y |= 0; z |= 0; return this.in(x, y, z) ? this.v[this.i(x, y, z)] : 0 }
  set(x, y, z, n) { x = Math.round(x); y = Math.round(y); z = Math.round(z); if (this.in(x, y, z)) this.v[this.i(x, y, z)] = n ? this.m(n) : 0 }
  // 实心盒子，n 可以是材质名或 (x,y,z)=>材质名/0/undefined(不动)
  box(x0, y0, z0, x1, y1, z1, n) { const f = typeof n === 'function', id = f ? 0 : n ? this.m(n) : 0; for (let y = Math.max(0, Math.round(y0)); y <= Math.min(this.ny - 1, Math.round(y1)); y++) for (let z = Math.max(0, Math.round(z0)); z <= Math.min(this.nz - 1, Math.round(z1)); z++) for (let x = Math.max(0, Math.round(x0)); x <= Math.min(this.nx - 1, Math.round(x1)); x++) { if (f) { const r = n(x, y, z); if (r !== undefined) this.v[this.i(x, y, z)] = r ? this.m(r) : 0 } else this.v[this.i(x, y, z)] = id } return this }
  shell(x0, y0, z0, x1, y1, z1, n) { return this.box(x0, y0, z0, x1, y1, z1, (x, y, z) => (x === x0 || x === x1 || y === y0 || y === y1 || z === z0 || z === z1 ? n : undefined)) }
  walls(x0, y0, z0, x1, y1, z1, n) { return this.box(x0, y0, z0, x1, y1, z1, (x, y, z) => (x === x0 || x === x1 || z === z0 || z === z1 ? n : undefined)) }
  // 只画框架的边
  frame(x0, y0, z0, x1, y1, z1, n) { return this.box(x0, y0, z0, x1, y1, z1, (x, y, z) => ((x === x0 || x === x1) + (y === y0 || y === y1) + (z === z0 || z === z1) >= 2 ? n : undefined)) }
  cyl(cx, cz, y0, y1, r, n, ri = -1) { const f = typeof n === 'function'; return this.box(cx - r, y0, cz - r, cx + r, y1, cz + r, (x, y, z) => { const d = Math.hypot(x - cx, z - cz); return d <= r + 0.3 && d > ri ? (f ? n(x, y, z, d) : n) : undefined }) }
  ball(cx, cy, cz, r, n, ry = r) { const f = typeof n === 'function'; return this.box(cx - r, cy - ry, cz - r, cx + r, cy + ry, cz + r, (x, y, z) => { const d = Math.hypot((x - cx) / r, (y - cy) / ry, (z - cz) / r); return d <= 1.02 ? (f ? n(x, y, z, d) : n) : undefined }) }
  line(a, b, n, r = 0) { const l = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2]), 1); for (let i = 0; i <= l; i++) { const t = i / l, x = L(a[0], b[0], t), y = L(a[1], b[1], t), z = L(a[2], b[2], t); r ? this.box(x - r, y - r, z - r, x + r, y + r, z + r, n) : this.set(x, y, z, n) } return this }
  // 垂下来的线
  hang(a, b, sag, n, r = 0) { const l = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 1.3); let p; for (let i = 0; i <= l; i++) { const t = i / l, q = [L(a[0], b[0], t), L(a[1], b[1], t) - sag * 4 * t * (1 - t), L(a[2], b[2], t)]; if (p) this.line(p, q, n, r); p = q } return this }
  // 只走直角的管子
  pipe(pts, n, r = 0, joint) { for (let i = 1; i < pts.length; i++) { this.line(pts[i - 1], pts[i], n, r); if (joint) { const [x, y, z] = pts[i - 1]; this.box(x - r - 1, y - r - 1, z - r - 1, x + r + 1, y + r + 1, z + r + 1, joint) } } return this }
  // 沿曲线密采样，斜向的相邻台阶才不会在内弯漏出日光。
  ribbon(n, path, half, paint) {
    for (let i = 0; i <= n; i++) {
      const u = i / n, [x, y, z, a] = path(u)
      for (let d = -half; d <= half; d += 0.45) paint(Math.round(x + Math.cos(a) * d), Math.round(y), Math.round(z + Math.sin(a) * d), d, u)
    }
  }
  // 从高处往下找第一格实心
  topY(x, z, from = this.ny - 1) { for (let y = from; y >= 0; y--) if (this.v[this.i(x | 0, y, z | 0)]) return y; return -1 }
  // 圆团树
  tree(x, y, z, h, r, trunk, leafs, seed = 1) { const R = rng(seed + x * 31 + z * 17); this.box(x, y, z, x + (r > 5 ? 1 : 0), y + h, z + (r > 5 ? 1 : 0), trunk); const blobs = [[0, 0, 0, r]]; for (let i = 0; i < 5; i++) { const a = R() * 6.28; blobs.push([Math.cos(a) * r * 0.75, (R() - 0.35) * r * 0.9, Math.sin(a) * r * 0.75, r * (0.45 + R() * 0.3)]) } for (const [bx, by, bz, br] of blobs) this.ball(Math.round(x + bx), Math.round(y + h + by), Math.round(z + bz), Math.max(2, br), (a, b, c, d) => (d > 0.8 && hash(a, b, c, seed) < 0.28 ? undefined : leafs[Math.min(leafs.length - 1, Math.floor((hash(a, b, c, 5) * 0.5 + (y + h + by + br - b) / (br * 2) * 0.6) * leafs.length))]), Math.max(2, br * 0.8)); return this }
}
// 自己画的字符，5×6 格
const GL = ['0111010001100111010110001011100', '1000110001111111000110001100010', '1111100001000100010001000011111', '1111110001100011000110001111111', '0111000100001000010000100011111', '1010110101101011111100100001000', '1111100100001000010011111000010', '1000101010001000101010001100010', '1111000010011100001000001111110', '0100011110010000100001001001100', '1101111011000001101111011000000', '0111010001000010001000000001000']
export const glyph = (k, i, j) => GL[((k % GL.length) + GL.length) % GL.length][(5 - j) * 5 + i] === '1'
