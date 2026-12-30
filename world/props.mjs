// X Layer 这一组共用的黑白材质和小道具

export const palette = (W, o = {}) => { const M = (n, x) => W.mat(n, x), A = o.accent || '#ff8a1e', Ae = o.accentGlow || '#ff7f14'
  M('white', { c: '#e9e9e7', t: 'panel', s: 6, vr: 0.03 }); M('white2', { c: '#cdced0', t: 'panel', s: 6, vr: 0.04 }); M('snow', { c: '#f2f3f4', t: 'grain', vr: 0.05 }); M('g1', { c: '#a9acb0', t: 'panel', s: 6, vr: 0.05 }); M('g2', { c: '#74787e', t: 'plate', s: 4, vr: 0.06, sp: 0.1 }); M('g3', { c: '#484b51', t: 'plate', s: 4, vr: 0.06, sp: 0.14 }); M('black', { c: '#24262a', t: 'plate', s: 4, vr: 0.05, sp: 0.2 }); M('ink', { c: '#17181b', t: 'panel', s: 6, vr: 0.05, sp: 0.35 }); M('steel', { c: '#aeb3b8', t: 'rib', s: 2, sp: 0.35, vr: 0.03 }); M('vent', { c: '#5d6167', t: 'vent', s: 2, sp: 0.15 }); M('tile', { c: '#c9cacc', t: 'tile', s: 4, vr: 0.06 }); M('cable', { c: '#1a1b1e', t: 'cable' })
  M('acc', { c: A, t: 'plate', s: 4, vr: 0.05 }); M('accL', { c: A, t: 'glow', e: Ae, ei: 1.7, li: 2.2, lamp: true, vr: 0 }); M('wood', { c: '#8d8780', t: 'plank', s: 4, vr: 0.08 }); M('woodD', { c: '#4b4744', t: 'plank', s: 2, vr: 0.1 }); M('gold', { c: '#d8b45a', t: 'grain', sp: 0.5, vr: 0.06 })
  M('win', { c: '#ffd09a', t: 'window', s: 3, e: '#ff9f48', ei: 1.6, li: 1.7, lamp: true, vr: 0.05 }); M('winW', { c: '#ffffff', t: 'window', s: 3, e: '#e8f0ff', ei: 1.1, li: 1.4, lamp: true, vr: 0.03 }); M('winD', { c: '#33373d', t: 'window', s: 3, sp: 0.7, vr: 0.05 }); M('lamp', { c: '#ffe4bc', t: 'glow', e: '#ffb05a', ei: 2.1, li: 3.6, lamp: true, vr: 0 }); M('lampW', { c: '#ffffff', t: 'glow', e: '#eef4ff', ei: 2, li: 3.4, lamp: true, vr: 0 }); M('lime', { c: '#d4ff6a', t: 'glow', e: '#b2ff22', ei: 1.4, li: 2, lamp: true, vr: 0 })
  M('rack', { c: '#202226', t: 'rack', s: 5, e: o.led || '#b8ff3a', ei: 1.3, k: 2, vr: 0.02 }); M('code', { c: '#141518', t: 'glyph', s: 8, e: '#eef1f4', ei: 1.7, k: 1, vr: 0 }); M('codeA', { c: '#141518', t: 'glyph', s: 8, e: Ae, ei: 2.4, k: 1, vr: 0 }); M('pcb', { c: '#1d2023', t: 'circuit', s: 12, e: o.led || '#b8ff3a', ei: 0.9, vr: 0.02 }); M('core', { c: '#1c1d20', t: 'circuit', s: 8, e: o.coreGlow || '#ffffff', ei: 1.6, g: 1, vr: 0 }); M('coreL', { c: '#ffffff', t: 'glow', e: o.coreGlow || '#ffffff', ei: 2.3, li: 4.6, g: 1, lamp: true, vr: 0 }); return M }
export const P = (W) => { const p = {
  lamp(x, y, z, h = 9) {
    W.box(x, y, z, x, y + h, z, 'g3').box(x, y, z, x, y + 1, z, 'steel')
    W.line([x, y + h - 1, z], [x + 2, y + h + 1, z], 'g3')
    W.box(x + 1, y + h + 1, z - 1, x + 5, y + h + 1, z + 1, 'g3')
    W.box(x + 2, y + h + 2, z, x + 4, y + h + 2, z, 'g2')
    W.box(x + 2, y + h, z, x + 4, y + h, z, 'bulb')
  },
  // 方盒子小屋：y 是地面上第一格
  cabin(x, y, z, w, d, h, o = {}) { const X = x + w, Z = z + d, wall = o.wall || 'white', roof = o.roof || 'black', win = o.win || 'win'; W.box(x, y, z, X, y + h, Z, wall); W.box(x + 1, y, z + 1, X - 1, y + h - 1, Z - 1, 0); for (const a of [x, X]) for (const b of [z, Z]) W.box(a, y, b, a, y + h, b, 'black'); W.box(x + 2, y + 3, Z, x + 5, y + 6, Z, win); W.box(X - 5, y, Z, X - 2, y + 6, Z, o.door || 'acc'); if (w > 13) W.box(x + 7, y + 3, Z, x + 9, y + 6, Z, win); for (const a of [x, X]) W.box(a, y + 3, z + 3, a, y + 6, z + d - 3, win)
    if (o.flat) { W.box(x - 1, y + h + 1, z - 1, X + 1, y + h + 1, Z + 1, roof); W.box(x + 1, y + h + 2, z + 1, X - 1, y + h + 2, Z - 1, o.cap || roof) } else for (let i = 0; i <= d / 2 + 1; i++) { W.box(x - 2, y + h + 1 + i, z - 2 + i, X + 2, y + h + 1 + i, Z + 2 - i, roof); if (o.cap && i > d / 4) W.box(x - 2, y + h + 1 + i, z - 2 + i, X + 2, y + h + 1 + i, Z + 2 - i, o.cap) } if (!o.flat) W.box(X - 4, y + h + 3, z + 2, X - 2, y + h + d / 2 + 5, z + 4, 'g1') },
  rack(x, y, z, side, style) {
    const X = x + side * 7, a = Math.min(x, X), b = Math.max(x, X), h = y + 17
    W.box(a, y, z, b, h, z + 7, 'ink').frame(a, y, z, b, h, z + 7, style === 2 ? 'g1' : 'g3')
    W.box(a + 1, h, z + 1, b - 1, h, z + 6, 'vent')
    W.box(x, y + 1, z + 1, x, h - 1, z + 6, (i, j, k) => {
      if (style === 2 && j < y + 10) return 'pcb'
      if (style === 1 && (j - y) % 5 < 2) return 'vent'
      return (j - y) % 4 === 0 ? 'g2' : 'rack'
    })
    W.box(a + 1, y + 1, z + 7, b - 1, h - 1, z + 7, 'vent')
    if (style === 2) {
      W.box(x - Math.max(side, 0), y + 1, z + 1, x - Math.min(side, 0), h - 2, z + 1, 'g3')
      W.box(x - Math.max(side, 0), y + 3, z + 1, x - Math.min(side, 0), h - 4, z + 1, 'vent')
    }
    for (let i = 1; i < 5; i += 2) W.hang([x + side * i, h + 1, z + 4], [X + side * 2, h + 5, z + i], 1.4, 'cable')
  },
  chip(x, y, z, r) { W.box(x - r, y, z - r, x + r, y + 1, z + r, 'gold'); W.box(x - r + 1, y, z - r + 1, x + r - 1, y + 2, z + r - 1, 'black'); W.box(x - r + 3, y + 3, z - r + 3, x + r - 3, y + 3, z + r - 3, 'pcb') },
  crane(x, y, z, h, m = 'acc') { for (let k = 0; k < h; k++) for (const [a, b] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) W.set(x + a, y + k, z + b, m); for (let k = 0; k < h; k += 5) { W.walls(x - 2, y + k, z - 2, x + 2, y + k, z + 2, m) } const t = y + h; W.box(x - 3, t, z - 3, x + 3, t + 5, z + 3, m); W.box(x - 2, t + 1, z + 4, x + 2, t + 4, z + 4, 'winD') },
  crates(x, y, z, n) {
    for (let i = 0; i < n; i++) {
      const a = x + i * 7, w = i % 3 === 0 ? 4 : 5, h = i % 3 === 1 ? 3 : 4
      W.box(a, y, z, a + w, y + h, z + 4, ['g1', 'g3', 'white2'][i % 3])
      W.frame(a, y, z, a + w, y + h, z + 4, i % 3 === 1 ? 'steel' : 'g2')
      W.box(a + 1, y + h - 1, z + 4, a + w - 1, y + h - 1, z + 4, 'ink')
      W.box(a + 2, y + h, z, a + 2, y + h, z + 4, i % 3 === 2 ? 'black' : 'white')
      W.set(a + 1, y + 1, z + 4, 'white')
    }
  }
}; return p }
