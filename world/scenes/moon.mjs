import { World, hash, fbm2, rng } from '../kit.mjs'
import { palette, P } from '../props.mjs'
import { ramp } from '../pages/moon/acts.js'

export const NX = 320, NY = 130, NZ = 300, G0 = 44, PC = [168, 128]
export const bake = { cluster: 2, lamp: 2.2, cut: 0.03, rays: 144, cell: 5, max: 5, fmax: 2.2, fog: [1, 0, 0], amb: [0.045, 0.048, 0.06], ao: 0.18 }
export const sun = { d: [-0.72, 0.5, 0.36], c: [2.15, 2.1, 2.02], r: 0.018 }
export const sky = (x, y, z, o) => { const u = Math.max(0, y); o[0] = 0.055 + u * 0.05; o[1] = 0.06 + u * 0.055; o[2] = 0.075 + u * 0.075 }
const [px, pz] = PC, top = 49, by = 14, tau = Math.PI * 2, sat = x => Math.min(1, Math.max(0, x))
const cr = [[52, 210, 24], [262, 221, 18], [34, 103, 18], [280, 129, 22], [99, 261, 14], [221, 272, 10], [28, 160, 12], [295, 181, 13], [134, 36, 21], [240, 42, 22], [198, 40, 9], [90, 176, 9]]
function ground(W, R) {
  for (let x = 0; x < NX; x++) for (let z = 0; z < NZ; z++) {
    let h = (fbm2(x / 52, z / 52, 3, 4) - 0.5) * 10 + (fbm2(x / 13, z / 13, 2, 7) - 0.5) * 2.6
    for (const [a, b, r] of cr) {
      const d = Math.hypot(x - a, z - b) / r
      if (d < 1.5) h += d < 1 ? -r * 0.34 * (1 - d * d) + r * 0.1 * d ** 4 : r * 0.1 * (3 - d * 2) ** 2
    }
    const edge = sat(Math.min(x, z, NX - 1 - x, NZ - 1 - z) / 30)
    const d = Math.min(Math.hypot(x - px, z - pz) - 74, Math.hypot(x - 72, z - 74) - 32, Math.hypot(x - 168, z - Math.max(174, Math.min(254, z))) - 39, Math.hypot(x - 92, z - 158) - 27)
    h += (top + 1 - G0 - h) * sat(1 - d / 14)
    const y = Math.round(G0 - 1 + h * edge)
    // 填实坑底，避免从坡道内侧看到空壳。
    W.box(x, 0, z, x, y, z, 'regD').box(x, y - 3, z, x, y - 1, z, 'reg')
    W.set(x, y, z, hash(x, z, 3) > 0.86 ? 'regL' : 'reg')
  }
  for (let i = 0; i < 360; i++) {
    const x = R.int(6, NX - 7), z = R.int(8, NZ - 8), y = W.topY(x, z), r = 0.6 + R() ** 3 * 3.4
    if (Math.hypot(x - px, z - pz) < 68 || Math.hypot(x - 72, z - 74) < 36 || (x > 137 && x < 206 && z > 180) || z > 277) continue
    if (r < 1.3) W.set(x, y + 1, z, 'regD')
    else W.ball(x, y, z, r, (a, b) => b > y + 1 || a < x ? 'reg' : 'regD', r * 0.78)
  }
  for (const [x, z, X, Z] of [[63, 155, 73, 96], [68, 187, 156, 247], [190, 248, 241, 250], [197, 230, 236, 166], [245, 224, 260, 108], [92, 149, 120, 105]]) {
    const l = Math.hypot(X - x, Z - z)
    for (let i = 0; i < l; i += 2) {
      const a = Math.round(x + (X - x) * i / l) + (i % 4 ? 1 : 0), b = Math.round(z + (Z - z) * i / l)
      W.set(a, W.topY(a, b), b, 'track')
    }
  }
  W.box(104, 40, 187, 138, 55, 207, 0); W.box(104, 40, 187, 138, top, 207, 'reg')
  for (const z of [193, 201]) W.box(105, top, z, 138, top, z + 1, x => x % 3 ? 'track' : 'regD')
}
function pit(W) {
  for (let k = 0; k < 7; k++) {
    const r = 57 - k * 6.2, y = top - k * 5
    W.cyl(px, pz, y - 4, top + 10, r, 0).cyl(px, pz, y - 5, y - 5, r, k % 2 ? 'reg' : 'regL')
    W.cyl(px, pz, y - 4, y, r + 1.6, (x, b, z) => {
      const a = Math.floor(Math.atan2(z - pz, x - px) * r)
      return b === y ? 'g1' : b === y - 4 || a % 7 === 0 ? 'g3' : 'ink'
    }, r + 0.3)
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8 + k * 0.27
      W.set(px + Math.cos(a) * (r + 0.91), y - 1, pz + Math.sin(a) * (r + 0.91), 'strip')
    }
  }
  W.ribbon(1250, u => {
    const q = ramp(u)
    return [q[0], q[1], q[2], q[3]]
  }, 2.6, (x, y, z, d, u) => {
    W.set(x, y - 1, z, 'g3')
    W.set(x, y, z, Math.abs(d) > 2 ? (Math.floor(u * 150) % 4 ? 'white' : 'strip') : 'g2')
  })
  for (let i = 0; i < 75; i++) {
    const a = i * tau / 75, x = px + 59 * Math.cos(a), z = pz + 59 * Math.sin(a)
    if (z > 181 || x < 123 && z < 105) continue
    W.box(x, 50, z, x, 52, z, 'steel')
    W.line([x, 53, z], [px + 59 * Math.cos(a + tau / 75), 53, pz + 59 * Math.sin(a + tau / 75)], i % 4 ? 'g3' : 'white')
  }
  for (let k = 0; k < 5; k++) {
    const x = 224 - k * 6.2, y = 50 - k * 5
    for (const z of [126, 130]) W.box(x, y - 5, z, x, y + 2, z, 'steel')
    for (let h = 0; h < 6; h += 2) W.box(x, y - h, 127, x, y - h, 129, 'g2')
    W.hang([x + 2, y + 1, 134], [x - 4, y - 4, 136], 1.2, 'cable')
  }
  W.box(226, 50, 115, 228, 50, 138, (x, y, z) => (x + z) % 4 < 2 ? 'ink' : 'white')
  W.cyl(px, pz, 15, 16, 10, 'g3').cyl(px, pz, 17, 17, 9, 'steel').cyl(px, pz, 17, 17, 8, 'strip', 7)
  W.cyl(px, pz, 18, 19, 5, 'ink').cyl(px, pz, 20, 20, 4, 'g1').cyl(px, pz, 20, 20, 4, 'strip', 3)
  for (const s of [-1, 1]) {
    const z = pz + s * 6
    W.box(161, 18, z - 1, 164, 29, z + 1, 'g3').box(162, 19, z - 1, 163, 28, z + 1, 'steel')
    W.box(161, 29, z - 1, 169, 30, z + 1, 'g2')
    W.box(162, 31, z, 167, 31, z, 'vent')
    W.box(167, 29, z - 1, 169, 30, z + 1, 'white').box(165, 20, z, 165, 27, z, 'strip')
  }
}
function habitats(W, p) {
  const small = (x, z, r) => {
    W.cyl(x, z, 36, 52, r + 1, 'white2').cyl(x, z, 51, 51, r + 2, 'g3', r)
    W.ball(x, 52, z, r, (a, y, b) => {
      if (y < 53) return
      const rib = Math.cos(12 * Math.atan2(b - z, a - x)) > 0.8
      return rib || y % 5 === 2 || y > 50 + r ? 'white' : 'glass'
    })
    W.box(x - 4, 50, z + r - 2, x + 4, 59, z + r + 2, 'white2').box(x - 2, 50, z + r + 2, x + 2, 57, z + r + 2, 'g3')
    W.box(x - 1, 55, z + r + 2, x + 1, 56, z + r + 2, 'strip')
    W.box(x, 52 + r, z, x, 58 + r, z, 'g2').set(x, 59 + r, z, 'strip')
  }
  W.line([62, 54, 161], [43, 54, 138], 'white2', 3)
  W.line([64, 54, 170], [121, 54, 221], 'white', 3)
  W.line([67, 54, 170], [124, 54, 221], 'winD')
  small(64, 170, 15); small(119, 219, 11); small(43, 138, 11); small(228, 250, 13)
  // 前窗和后气闸共一条通道，门框净空还要留给竖屏视锥。
  const z = 244
  W.cyl(px, z, 45, 50, 24, 'white2').cyl(px, z, 50, 50, 23, 'tile')
  W.cyl(px, z, 51, 57, 23, (x, y, b) => y <= 52 ? 'g3' : b > z ? 0 : 'white2', 21)
  W.ball(px, 57, z, 23, (x, y, b, d) => {
    if (y < 58) return
    if (d < 0.924 || (b > z && y <= 68)) return 0
    const rib = Math.cos(14 * Math.atan2(b - z, x - px)) > 0.78
    return rib || y % 5 === 0 || y > 77 ? 'white' : b > z ? 'glass' : 'g1'
  })
  W.box(159, 51, 219, 177, 70, 268, 0)
  for (const s of [-1, 1]) {
    const x = px + s * 11
    W.box(x, 51, 262, x, 69, 264, 'white').box(x, 53, 265, x, 66, 265, 'g3')
    W.box(x, 57, 265, x, 63, 265, 'strip')
    W.box(x - 1, 51, 223, x + 1, 70, 225, 'white2')
    const a = px + s * 16
    W.box(a - 4, 51, 254, a + 4, 53, 256, 'g2').box(a - 4, 54, 253, a + 4, 54, 257, 'wood')
    W.box(a - s * 2 - 1, 55, 255, a - s * 2 + 1, 58, 255, 'screen')
    W.box(a - 1, 54, 254, a + 1, 54, 254, 'ink')
    for (const b of [237, 246]) {
      const X = a + s * (b === 237 ? -2 : 3)
      W.box(X - 2, 51, b - 2, X + 2, 52, b + 2, 'white')
      W.tree(X, 53, b, b === 237 ? 9 : 6, 3, 'woodD', ['fern', 'leaf', 'leaf'], b)
    }
    for (const b of [242, 254]) {
      W.box(a, 65, b, a, 74, b, 'cable')
      W.box(a - 2, 65, b - 1, a + 2, 65, b + 1, 'g3').box(a - 1, 64, b, a + 1, 64, b, 'warm')
    }
    W.box(a - 3, 54, 235, a + 3, 60, 235, 'screen')
  }
  W.box(156, 70, 259, 180, 71, 264, 'white2').box(158, 69, 264, 178, 69, 264, 'g3')
  W.cyl(px, z, 79, 80, 6, 'steel').cyl(px, z, 81, 81, 4, 'white')
  W.box(168, 82, 244, 168, 84, 244, 'g3').set(168, 85, 244, 'strip')
  W.box(148, 41, 186, 188, top, 222, 'white2')
  W.box(162, 49, 186, 174, 49, 224, 'tile')
  for (const s of [-1, 1]) {
    const x = px + s * 9
    for (let i = 0; i < 4; i++) {
      const b = 187 + i * 9
      p.rack(x, 50, b, s, i === 0 ? 2 : (i + (s > 0 ? 1 : 0)) % 2)
      W.box(px + s * 7, 49, b, px + s * 7, 49, b + 6, 'vent')
      W.box(x + s * 9, 49, b, x + s * 9, 72, b, 'steel')
    }
    W.box(x + s * 9, 72, 187, x + s * 9, 72, 221, 'g3')
    W.box(px + s * 6, 50, 184, px + s * 6, 54, 185, 'g3')
  }
  W.box(155, 40, 266, 178, 49, 284, 'g1').box(155, 49, 266, 178, 49, 284, 'tile')
  W.box(126, 40, 271, 157, 49, 286, 'g2').box(126, 49, 271, 157, 49, 286, 'tile')
  W.box(166, 50, 186, 170, 52, 274, 'g3').box(167, 52, 186, 169, 52, 274, 'vent')
  W.box(129, 50, 271, 170, 52, 275, 'g3').box(130, 52, 272, 169, 52, 274, 'vent')
  W.box(129, 50, 272, 133, 52, 281, 'g3').box(130, 52, 272, 132, 52, 280, 'vent')
  for (let a = 131; a < 169; a += 4) W.set(a, 52, 275, 'strip')
  for (let b = 187; b < 274; b += 4) {
    W.set(166, 52, b, 'strip'); W.set(170, 52, b, 'strip')
  }
}
function pad(W, p) {
  W.cyl(72, 74, 43, 50, 24, 'tile').cyl(72, 74, 51, 51, 18, 'g3')
  W.cyl(72, 74, 51, 51, 14, 'white', 13).cyl(72, 74, 51, 51, 8, 'ink')
  for (const s of [-1, 1]) {
    W.box(60, 51, 74 + s * 9, 84, 51, 74 + s * 9, 'vent')
    W.box(72 + s * 10, 52, 72, 72 + s * 10, 54, 76, 'steel')
  }
  W.box(51, 50, 70, 56, 109, 76, (x, y, z) => (x === 51 || x === 56) && (z === 70 || z === 76) || y % 8 === 3 ? 'g1' : 0)
  for (let i = 0; i < 7; i++) W.line([51, 51 + i * 8, 76], [56, 59 + i * 8, 76], 'steel')
  W.box(51, 110, 70, 56, 111, 76, 'white2').set(55, 112, 76, 'strip')
  p.crane(100, 50, 84, 39)
  W.box(96, 46, 80, 104, 51, 88, 'g3')
  W.pipe([[49, 52, 86], [49, 52, 95], [67, 52, 95], [67, 52, 90]], 'steel', 1, 'g3')
  for (let i = 0; i < 8; i++) W.set(53, 55 + i * 7, 76, 'strip')
}
export function build() {
  const W = new World(NX, NY, NZ), R = rng(69), M = palette(W, { accent: '#ff7a1a', led: '#afdaff' }), p = P(W)
  M('reg', { c: '#b9bab9', t: 'stone', s: 2, vr: 0.1 }); M('regL', { c: '#d6d6d3', vr: 0.08 }); M('regD', { c: '#85878a', t: 'stone', s: 2, vr: 0.12 })
  M('track', { c: '#969697', t: 'rib', s: 2 }); M('solar', { c: '#222f4a', t: 'tile', s: 4, sp: 0.45, vr: 0.05 })
  M('glass', { c: '#cec7bb', t: 'glow', e: '#ffe1af', ei: 0.32, vr: 0.04 })
  M('fern', { c: '#45634f' }); M('leaf', { c: '#7e9c66' })
  M('screen', { c: '#22282f', t: 'screen', s: 4, e: '#b3ddff', ei: 1.6 })
  for (const [n, e, ei, li] of [['bulb', '#ecf5ff', 1.7, 17], ['strip', '#ecf5ff', 1.1, 1.15], ['warm', '#ffd8a1', 1.3, 13]])
    M(n, { c: '#bac0ca', t: 'glow', e, ei, li, lamp: true, vr: 0 })
  ground(W, R); pit(W); habitats(W, p); pad(W, p)
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) {
    const x = 226 + k * 24, z = 64 + r * 17, y = 50
    for (const b of [4, 16]) {
      W.box(x + b, 36, z + 5, x + b, y + 6, z + 5, 'g3')
      W.line([x + b, y + 3, z + 10], [x + b, y + 9, z], 'steel')
    }
    W.hang([x + 4, y + 5, z + 5], [x + 16, y + 5, z + 5], 4, 'cable')
    for (let i = 0; i < 12; i++) {
      const h = y + 3 + Math.round(i * 0.6)
      W.box(x, h, z + 11 - i, x + 20, h, z + 11 - i, a => !i || i === 11 || (a - x) % 10 === 0 ? 'steel' : 'solar')
    }
  }
  W.box(237, 38, 167, 251, 50, 181, 'tile').box(242, 51, 172, 246, 66, 176, 'g2')
  W.cyl(244, 174, 66, 68, 5, 'white')
  for (const [x, z] of [[112, 132], [141, 191], [201, 187], [217, 164], [75, 195], [123, 176], [196, 64], [108, 102], [96, 110], [139, 251], [193, 253], [206, 241], [79, 205], [253, 190], [146, 262], [112, 229], [48, 96]]) p.lamp(x, W.topY(x, z) + 1, z)
  for (const [x, z] of [[116, 181], [195, 194], [96, 113], [192, 73], [104, 236], [212, 171], [129, 260]]) {
    const y = W.topY(x, z) + 1
    W.box(x, y - 6, z, x + 19, y - 1, z + 4, 'g2'); p.crates(x, y, z, 3)
  }
  const bots = [], bot = (x, y, z, role, yaw, s = 1) => bots.push([x, y, z, role, { yaw, s }])
  bot(151.3, 51, 251, 'type', 0.27); bot(185.7, 51, 251, 'type', -0.27)
  bot(162, 50, 191, 'fix', -1.04, 0.78); bot(189, 50, 216, 'fix', -1.57)
  bot(180.5, 15, 124, 'watch', -1.15, 0.8); bot(156, 15, 132, 'fix', 1.8, 0.7)
  bot(92, 51, 80, 'watch', -1.7); bot(62, 52, 85, 'wave', -0.4)
  W.box(111, 41, 163, 121, 49, 167, 'tile')
  bot(113, 50, 166, 'give', 1.57); bot(119, 50, 166, 'take', -1.57)
  W.box(191, 41, 204, 220, 49, 216, 'reg')
  bot(205, 50, 210, 'walk', 0); bot(205, 50, 210, 'carry', 0)
  W.marks = { bots, top, by, pit: PC, dish: [244, 174] }
  return W
}
