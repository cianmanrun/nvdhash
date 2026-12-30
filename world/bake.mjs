// 离线算光：node bake.mjs <场景名>    把方块世界的每个露出面算好直射、灯光和三次反弹，写成 world.bin
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const N = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], AX = [[0, 2, 1], [0, 2, 1], [1, 0, 2], [1, 0, 2], [2, 0, 1], [2, 0, 1]]
const pop = (m) => { let c = 0; while (m) { m &= m - 1; c++ } return c }

function tracer(d) {
  const { nx, ny, nz, vox, df, first, mask, matI } = d, hit = { id: -1, x: 0, y: 0, z: 0, dir: 0, t: 0 }
  // 距离场跳格，返回有没有撞到
  const ray = (px, py, pz, dx, dy, dz, max) => {
    const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9); let t = 0, x = Math.floor(px), y = Math.floor(py), z = Math.floor(pz), ax = 0
    for (let k = 0; k < 600; k++) {
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || t > max) return false
      const D = df[x + nx * (z + nz * y)]
      if (D === 0) { hit.x = x; hit.y = y; hit.z = z; hit.t = t; hit.dir = ax === 0 ? (dx > 0 ? 1 : 0) : ax === 1 ? (dy > 0 ? 3 : 2) : dz > 0 ? 5 : 4; return true }
      const tx = ((dx > 0 ? x + D : x + 1 - D) - px) * ix, ty = ((dy > 0 ? y + D : y + 1 - D) - py) * iy, tz = ((dz > 0 ? z + D : z + 1 - D) - pz) * iz
      if (tx < ty && tx < tz) { t = tx; ax = 0; y = Math.floor(py + dy * t); z = Math.floor(pz + dz * t); x = dx > 0 ? x + D : x - D }
      else if (ty < tz) { t = ty; ax = 1; x = Math.floor(px + dx * t); z = Math.floor(pz + dz * t); y = dy > 0 ? y + D : y - D }
      else { t = tz; ax = 2; x = Math.floor(px + dx * t); y = Math.floor(py + dy * t); z = dz > 0 ? z + D : z - D }
    }
    return false
  }
  const face = () => { const i = hit.x + nx * (hit.z + nz * hit.y), f = first[i]; return f < 0 || !(mask[i] & (1 << hit.dir)) ? -1 : f + pop(mask[i] & ((1 << hit.dir) - 1)) }
  return { ray, hit, face }
}

if (!isMainThread) {
  const d = workerData, sc = (await import(pathToFileURL(d.file).href)), { ray, hit, face } = tracer(d), { px, pd, pm, D, A, B, lights, nl, mats, sun, vol, vdim, vc, fogv } = d, sky = sc.sky, out = [0, 0, 0], nf = pd.length
  const G1 = 0.7548776662466927, G2 = 0.5698402909980532
  const lampAt = (x, y, z, n, o) => { // 每盏灯打一条影子线
    for (let k = 0; k < nl; k++) { const b = k * 8, X = lights[b] - x, Y = lights[b + 1] - y, Z = lights[b + 2] - z, d2 = X * X + Y * Y + Z * Z, p = lights[b + 6]; if (d2 * d.cut > p) continue
      const l = Math.sqrt(d2) + 1e-6, c = n ? (X * n[0] + Y * n[1] + Z * n[2]) / l : 0.35; if (c <= 0.01) continue
      const r = lights[b + 7]; if (ray(x, y, z, X / l, Y / l, Z / l, l - r) && hit.t < l - r) continue
      const w = c / (d2 + 1.2), g = d.lg[k]; if (g) o[3] += lights[b + 3] * w; else { o[0] += lights[b + 3] * w; o[1] += lights[b + 4] * w; o[2] += lights[b + 5] * w } } }
  const sunAt = (x, y, z, n, o, ns, q) => { if (!sun) return; const c = n ? n[0] * sun.d[0] + n[1] * sun.d[1] + n[2] * sun.d[2] : 0.3; if (c <= 0) return; let s = 0; for (let k = 0; k < ns; k++) { const a = (q + k * G1) % 1, b = (q * 7.3 + k * G2) % 1, r = Math.sqrt(a) * sun.r, X = sun.d[0] + r * (Math.cos(b * 6.283) * sun.u[0] + Math.sin(b * 6.283) * sun.w[0]), Y = sun.d[1] + r * (Math.cos(b * 6.283) * sun.u[1] + Math.sin(b * 6.283) * sun.w[1]), Z = sun.d[2] + r * (Math.cos(b * 6.283) * sun.u[2] + Math.sin(b * 6.283) * sun.w[2]); const jx = n && n[0] ? 0 : ((a * 5.1 + 0.13) % 1) - 0.5, jy = n && n[1] ? 0 : ((b * 3.7 + 0.3) % 1) - 0.5, jz = n && n[2] ? 0 : ((a * 9.7 + 0.7) % 1) - 0.5, j = n ? 0.9 : vc * 0.9; if (!ray(x + jx * j, y + jy * j, z + jz * j, X, Y, Z, 1e9)) s++ } s *= c / ns; o[0] += sun.c[0] * s; o[1] += sun.c[1] * s; o[2] += sun.c[2] * s }
  const h1 = (i) => { let h = Math.imul(i, 0x9e3779b1); h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; return (h >>> 0) / 4294967296 }
  const gather = (x, y, z, n, rays, src, o, q, amb) => { // 半球（或整球）采一圈
    let r = 0, g = 0, b = 0, m = 0; const a0 = h1(q), b0 = h1(q + 77777)
    for (let k = 0; k < rays; k++) { const u = (a0 + (k + 0.5) / rays) % 1, v = (b0 + k * 0.6180339887498949) % 1; let X, Y, Z
      if (n) { const s = Math.sqrt(u), c = Math.sqrt(1 - u), p = v * 6.2831853, e = s * Math.cos(p), f = s * Math.sin(p); if (n[0]) { X = n[0] * c; Y = e; Z = f } else if (n[1]) { Y = n[1] * c; X = e; Z = f } else { Z = n[2] * c; X = e; Y = f } } else { const c = 1 - 2 * u, s = Math.sqrt(1 - c * c), p = v * 6.2831853; X = s * Math.cos(p); Y = c; Z = s * Math.sin(p) }
      if (!ray(x, y, z, X, Y, Z, 1e9)) { sky(X, Y, Z, out); r += out[0]; g += out[1]; b += out[2]; continue }
      const f = face(); if (f < 0) { r += amb[0]; g += amb[1]; b += amb[2]; continue }
      const M = mats[pm[f]], i = f * 4; r += M.c[0] * src[i]; g += M.c[1] * src[i + 1]; b += M.c[2] * src[i + 2]; m += M.l * src[i + 3]
      if (M.ei && !M.lamp) { const E = M.ei * M.cov; if (M.g) m += E * M.el; else { r += M.e[0] * E; g += M.e[1] * E; b += M.e[2] * E } } }
    o[0] += r / rays; o[1] += g / rays; o[2] += b / rays; o[3] += m / rays }
  parentPort.on('message', ({ job, a, b }) => {
    if (job === 'end') { parentPort.close(); return }
    const o = [0, 0, 0, 0], amb = d.amb
    if (job === 'vol') for (let i = a; i < b; i++) { const X = i % vdim[0], Z = Math.floor(i / vdim[0]) % vdim[2], Y = Math.floor(i / (vdim[0] * vdim[2])); let x = (X + 0.5) * vc, y = (Y + 0.5) * vc, z = (Z + 0.5) * vc, ok = false
        for (let k = 0; k < 10 && !ok; k++) { const p = k ? [x + (h1(i * 11 + k) - 0.5) * vc * 0.98, y + (h1(i * 13 + k) - 0.5) * vc * 0.98, z + (h1(i * 17 + k) - 0.5) * vc * 0.98] : [x, y, z], gx = Math.floor(p[0]), gy = Math.floor(p[1]), gz = Math.floor(p[2]); if (gx < d.nx && gy < d.ny && gz < d.nz && d.df[gx + d.nx * (gz + d.nz * gy)]) { [x, y, z] = p; ok = true } }
        if (!ok) { for (let c = 0; c < 4; c++) vol[i * 4 + c] = -1; continue }
        const la = [0, 0, 0, 0], su = [0, 0, 0, 0], ga = [0, 0, 0, 0]; lampAt(x, y, z, null, la); sunAt(x, y, z, null, su, 8, h1(i)); gather(x, y, z, null, 40, B, ga, i + 5, amb)
        for (let c = 0; c < 4; c++) { vol[i * 4 + c] = la[c] + su[c] + ga[c]; fogv[i * 4 + c] = la[c] * d.fw[0] + su[c] * d.fw[1] + ga[c] * d.fw[2] } }
    else for (let i = a; i < b; i++) { const n = N[pd[i]], x = px[i * 3] + 0.5 + n[0] * 0.503, y = px[i * 3 + 1] + 0.5 + n[1] * 0.503, z = px[i * 3 + 2] + 0.5 + n[2] * 0.503, k = i * 4; o[0] = o[1] = o[2] = o[3] = 0
        if (job === 'direct') { lampAt(x, y, z, n, o); sunAt(x, y, z, n, o, 12, h1(i)); D[k] = o[0]; D[k + 1] = o[1]; D[k + 2] = o[2]; D[k + 3] = o[3] }
        else { const src = job === 'g1' ? D : job === 'g2' ? A : B, dst = job === 'g2' ? B : A; gather(x, y, z, n, job === 'g3' ? d.rays : d.rays >> 1, src, o, i + (job === 'g3' ? 9 : 1), amb); for (let c = 0; c < 4; c++) dst[k + c] = D[k + c] + o[c] } }
    parentPort.postMessage(1)
  })
} else {
  const name = process.argv[2], quick = process.argv.includes('quick'), file = path.join(here, 'scenes', name + '.mjs'), T0 = Date.now(), log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1) + 's', ...a)
  const sc = await import(pathToFileURL(file).href), W = sc.build(), { nx, ny, nz } = W, n3 = nx * ny * nz, sab = (T, n) => new T(new SharedArrayBuffer(T.BYTES_PER_ELEMENT * n)), cfg = sc.bake || {}
  log('世界', nx, ny, nz)
  const vox = sab(Uint8Array, n3); vox.set(W.v); const open = W.mats.map((m) => !m || m.open), df = sab(Uint8Array, n3)
  for (let i = 0; i < n3; i++) df[i] = open[vox[i]] ? 40 : 0
  { const sx = 1, sz = nx, sy = nx * nz; for (const [st, cnt, get] of [[sx, nx, 0], [sz, nz, 1], [sy, ny, 2]]) { const line = new Uint8Array(cnt), run = (o) => { for (let i = 0; i < cnt; i++) line[i] = df[o + i * st]; for (let i = 0; i < cnt; i++) { let m = line[i]; for (let r = 1; r < m; r++) { if (i - r >= 0) m = Math.min(m, Math.max(r, line[i - r])); if (i + r < cnt) m = Math.min(m, Math.max(r, line[i + r])) } df[o + i * st] = m } }; const [a, sa, b, sb] = get === 0 ? [nz, sz, ny, sy] : get === 1 ? [nx, sx, ny, sy] : [nx, sx, nz, sz]; for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) run(i * sa + j * sb) } }
  log('距离场')
  const drop = sc.drop || (() => false), first = sab(Int32Array, n3).fill(-1), mask = sab(Uint8Array, n3), F = []; let nf = 0; const px_ = [], pd_ = [], pm_ = []
  const G = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz ? 0 : vox[x + nx * (z + nz * y)])
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) { const i = x + nx * (z + nz * y), v = vox[i]; if (!v) continue; const M = W.mats[v]; let mk = 0, f0 = nf
      for (let d = 0; d < 6; d++) { const [a, b, c] = N[d], X = x + a, Y = y + b, Z = z + c, w = G(X, Y, Z); if (w && (!open[w] || w === v)) continue; if (Y < 0 || X < 0 || Z < 0 || X >= nx || Z >= nz) if (!sc.edge || !sc.edge(x, y, z, d)) continue; if (drop(x, y, z, d)) continue
        mk |= 1 << d; px_.push(x, y, z); pd_.push(d); pm_.push(d === 2 && M.top ? W.m(M.top) : d === 3 && M.bot ? W.m(M.bot) : v); nf++ }
      if (mk) { first[i] = f0; mask[i] = mk } }
  const px = sab(Uint16Array, nf * 3), pd = sab(Uint8Array, nf), pm = sab(Uint8Array, nf); px.set(px_); pd.set(pd_); pm.set(pm_)
  // 灯：同色相邻的并成一团
  const L = cfg.cluster || 2, cl = new Map(); for (let i = 0; i < n3; i++) { const v = vox[i]; if (!v || !W.mats[v].lamp || first[i] < 0) continue; const M = W.mats[v], x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz)), key = v + ':' + Math.floor(x / L) + ':' + Math.floor(y / L) + ':' + Math.floor(z / L); const c = cl.get(key) || { v, n: 0, x: 0, y: 0, z: 0 }; c.n++; c.x += x + 0.5; c.y += y + 0.5; c.z += z + 0.5; cl.set(key, c) }
  const extra = (W.lights || []), nl = cl.size + extra.length, lights = sab(Float32Array, nl * 8), lg = sab(Uint8Array, nl); let k = 0
  for (const c of cl.values()) { const M = W.mats[c.v], p = M.li * Math.pow(c.n, 0.8) * (cfg.lamp || 1), lum = M.g ? 1 : 0; lights.set([c.x / c.n, c.y / c.n, c.z / c.n, M.g ? p : M.e[0] * p, M.e[1] * p, M.e[2] * p, p, 0.9 + (L - 1) * 0.6], k * 8); lg[k++] = M.g }
  for (const e of extra) { lights.set([e.x, e.y, e.z, e.g ? e.p : e.c[0] * e.p, e.c[1] * e.p, e.c[2] * e.p, e.p, e.r || 0.5], k * 8); lg[k++] = e.g ? 1 : 0 }
  log('露出的面', nf, '灯', nl)
  const mats = W.mats.map((m) => m && { c: m.c, l: 0.3 * m.c[0] + 0.6 * m.c[1] + 0.1 * m.c[2], e: m.e, ei: m.ei, lamp: m.lamp, g: m.g, el: 1, cov: m.cov ?? (m.k === 1 ? 0.25 : m.t === 'rack' || m.t === 'circuit' ? 0.12 : 1) })
  let sun = null; if (sc.sun) { const l = Math.hypot(...sc.sun.d), d = sc.sun.d.map((v) => v / l), u = [d[2], 0, -d[0]], ul = Math.hypot(...u) || 1; u.forEach((v, i) => (u[i] = v / ul)); sun = { d, c: sc.sun.c, r: sc.sun.r ?? 0.03, u, w: [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]] } }
  const vc = cfg.cell || 4, vdim = [Math.ceil(nx / vc), Math.ceil(ny / vc), Math.ceil(nz / vc)], vn = vdim[0] * vdim[1] * vdim[2], D = sab(Float32Array, nf * 4), A = sab(Float32Array, nf * 4), B = sab(Float32Array, nf * 4), vol = sab(Float32Array, vn * 4), fogv = sab(Float32Array, vn * 4)
  const data = { file, nx, ny, nz, vox, df, first, mask, px, pd, pm, D, A, B, vol, fogv, vdim, vc, lights, lg, nl, mats, sun, rays: quick ? 32 : cfg.rays || 128, cut: cfg.cut || 0.004, amb: cfg.amb || [0, 0, 0], fw: cfg.fog || [1, 1, 0.3] }
  const ws = Array.from({ length: 6 }, () => new Worker(fileURLToPath(import.meta.url), { workerData: data }))
  const run = (job, n) => new Promise((res, rej) => { const step = Math.max(500, Math.ceil(n / 240)); let next = 0, live = 0; const feed = (w) => { if (next >= n) { if (!live) res(); return } const a = next, b = Math.min(n, a + step); next = b; live++; w.postMessage({ job, a, b }) }; for (const w of ws) { w.removeAllListeners('message'); w.removeAllListeners('error'); w.on('error', rej); w.on('message', () => { live--; feed(w) }); feed(w) } })
  for (const j of ['direct', 'g1', 'g2', 'g3']) { await run(j, nf); log(j) }
  B.set(A); await run('vol', vn); log('空气里的光'); ws.forEach((w) => w.postMessage({ job: 'end' }))
  // 四角：同一平面上相邻的面取平均，再加一点贴角的暗
  const Lmax = cfg.max || 6, enc = (v, m) => Math.max(0, Math.min(255, Math.round(255 * Math.sqrt(Math.max(0, v) / m)))), lit = new Uint8Array(nf * 16), pos = new Uint16Array(nf * 4), mv = new Uint8Array(nf * 4), solid = (x, y, z) => { const w = G(x, y, z); return w && !open[w] ? 1 : 0 }
  const fi = (x, y, z, d) => { if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return -1; const i = x + nx * (z + nz * y), f = first[i]; return f < 0 || !(mask[i] & (1 << d)) ? -1 : f + pop(mask[i] & ((1 << d) - 1)) }
  const order = Array.from({ length: nf }, (_, i) => i), C = cfg.chunk || 48, ck = (i) => Math.floor(px[i * 3] / C) + 64 * (Math.floor(px[i * 3 + 2] / C) + 64 * Math.floor(px[i * 3 + 1] / C)); const keys = new Int32Array(nf); for (let i = 0; i < nf; i++) keys[i] = ck(i); order.sort((a, b) => keys[a] - keys[b] || pd[a] - pd[b] || a - b)
  const chunks = []; let ao = cfg.ao ?? 0.16
  order.forEach((i, o) => { const d = pd[i], p = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]], n = N[d], [, ua, va] = AX[d]; let edge = 0
    const at = (u, v, h) => { const q = [p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h]; q[ua] += u; q[va] += v; return q }
    for (const [b, u, v] of [[1, -1, 0], [2, 1, 0], [4, 0, -1], [8, 0, 1]]) if (!solid(...at(u, v, 0)) && !solid(...at(u, v, 1))) edge |= b
    for (let c = 0; c < 4; c++) { const su = c & 1 ? 1 : -1, sv = c >> 1 ? 1 : -1; let s = [0, 0, 0, 0], w = 0; const a1 = solid(...at(su, 0, 1)), a2 = solid(...at(0, sv, 1)), a3 = a1 && a2 ? 1 : solid(...at(su, sv, 1))
      for (const [u, v, blocked] of [[0, 0, 0], [su, 0, a1], [0, sv, a2], [su, sv, a1 && a2 ? 1 : a3]]) { if (blocked) continue; const f = u || v ? fi(...at(u, v, 0), d) : i; if (f < 0) continue; w++; for (let q = 0; q < 4; q++) s[q] += A[f * 4 + q] }
      const k = (1 - ao * (a1 + a2 + a3)) / w; for (let q = 0; q < 4; q++) lit[(o * 4 + c) * 4 + q] = enc(s[q] * k, Lmax) }
    pos.set([p[0], p[1], p[2], d | (edge << 3)], o * 4); let h = Math.imul(p[0], 374761393) ^ Math.imul(p[1], 668265263) ^ Math.imul(p[2], 1440662683); h = Math.imul(h ^ (h >>> 13), 1274126177); mv.set([pm[i], (h >>> 16) & 255, (h >>> 8) & 255, 0], o * 4)
    const key = keys[i]; if (!chunks.length || chunks[chunks.length - 1].key !== key) chunks.push({ key, a: o, n: 0, lo: [...p], hi: [...p] }); const c = chunks[chunks.length - 1]; c.n++; for (let q = 0; q < 3; q++) { c.lo[q] = Math.min(c.lo[q], p[q]); c.hi[q] = Math.max(c.hi[q], p[q] + 1) } })
  // 空气里的光：实心格子从邻居借
  const packVol = (V, m) => { for (let it = 0; it < 3; it++) { const S = V.slice(); for (let y = 0; y < vdim[1]; y++) for (let z = 0; z < vdim[2]; z++) for (let x = 0; x < vdim[0]; x++) { const i = (x + vdim[0] * (z + vdim[2] * y)) * 4; if (vol[i] >= 0 || S[i] > 0) continue; let w = 0, s = [0, 0, 0, 0]; for (const [a, b, c] of N) { const X = x + a, Y = y + b, Z = z + c; if (X < 0 || Y < 0 || Z < 0 || X >= vdim[0] || Y >= vdim[1] || Z >= vdim[2]) continue; const j = (X + vdim[0] * (Z + vdim[2] * Y)) * 4; if (S[j] > 0 || S[j + 1] > 0) { w++; for (let q = 0; q < 4; q++) s[q] += Math.max(0, S[j + q]) } } if (w) for (let q = 0; q < 4; q++) V[i + q] = (s[q] / w) * (V === vol ? 1 : 0.0) } } const o = new Uint8Array(vn * 4); /* three 的三维贴图按 x,y,z 排 */ for (let y = 0; y < vdim[1]; y++) for (let z = 0; z < vdim[2]; z++) for (let x = 0; x < vdim[0]; x++) { const i = (x + vdim[0] * (z + vdim[2] * y)) * 4, j = (x + vdim[0] * (y + vdim[1] * z)) * 4; for (let q = 0; q < 4; q++) o[j + q] = enc(V[i + q], m) } return o }
  const fv = fogv.slice(), vmax = Lmax, fp = packVol(fv, cfg.fmax || 3), vp = packVol(vol, vmax)
  const planar = (a, st) => { const n = a.length / st, o = new a.constructor(a.length); for (let s = 0; s < st; s++) for (let i = 0; i < n; i++) o[s * n + i] = a[i * st + s]; return Buffer.from(o.buffer) }
  const head = { dims: [nx, ny, nz], nf, Lmax, vc, vdim, vmax, fmax: cfg.fmax || 3, chunks: chunks.map((c) => [c.a, c.n, ...c.lo, ...c.hi]), mats: W.mats.map((m) => m && { n: m.name, c: m.c, t: m.t, s: m.s, vr: m.vr, e: m.e, ei: m.ei, k: m.k, sp: m.sp, g: m.g }), marks: W.marks || {} }
  const hb = Buffer.from(JSON.stringify(head)), pad = Buffer.alloc((4 - (hb.length % 4)) % 4, 32), len = Buffer.alloc(4); len.writeUInt32LE(hb.length + pad.length)
  const raw = Buffer.concat([len, hb, pad, planar(pos, 4), planar(mv, 4), planar(lit, 16), Buffer.from(vp), Buffer.from(fp)]), gz = zlib.gzipSync(raw, { level: 9 }), out = path.join(here, 'out', name); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'world.bin'), gz)
  let top = 0, s = 0; for (let i = 0; i < nf; i++) { const l = A[i * 4 + 1]; s += l; if (l > Lmax) top++ } log('写好', (gz.length / 1048576).toFixed(1) + 'MB', '平均亮度', (s / nf).toFixed(3), '超上限', top, '分块', chunks.length); process.exit(0)
}
