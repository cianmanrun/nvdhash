const badge = ['#a2c6da', '#e3ddaf', '#8da59d', '#c6bbd2']
const suit = ['#ebedf1', '#b9c1cc', '#e2e4e5']
const k = { c: '', d: '#292c35', g: '#ff9c45', ei: 1.6, seed: 0, walk: false, arm: 0, arm2: 0, t: 0 }
export function crew(A, bots, t) {
  for (let i = 0; i < bots.length; i++) {
    const b = bots[i], role = b[3], o = b[4], T = t + i * 1.37
    let x = b[0], z = b[2], yaw = o.yaw
    k.c = suit[i % 3]; k.t = T; k.seed = i; k.walk = false; k.arm = k.arm2 = 0
    if (role === 'walk' || role === 'carry') {
      const u = t * 0.39, d = role === 'walk' ? 1 : -1, a = Math.sin(u) * d
      // 两人共用相位，交会前就分道，掉头时也不会同时占用路中间。
      x += 11 * a; z += d * 3 * Math.max(0, 1 - a * a * 3)
      yaw = Math.atan2(Math.cos(u) * d, -0.25 * Math.sin(u))
      k.walk = Math.abs(a) < 0.98
      if (d < 0) k.arm = k.arm2 = 1.25
    } else if (role === 'type') {
      k.arm = 1.12 + Math.sin(T * 14) * 0.17; k.arm2 = 1.12 + Math.sin(T * 11) * 0.17
    } else if (role === 'fix') {
      k.arm = 1.45 + Math.sin(T * 5) * 0.52; k.arm2 = 0.54
    } else if (role === 'wave') {
      k.arm = 0.1; k.arm2 = 2.7 + Math.sin(T * 6) * 0.35
    } else if (role === 'give' || role === 'take') {
      const a = Math.sin(t * 1.4), g = role === 'give' ? 1 : -1
      k.arm = k.arm2 = 1.48 - Math.max(0, g * a) * 0.84
      x += g * (1 - a * a) * 0.54
    }
    A.at(x, b[1], z, yaw, o.s).bot(k)
    A.box(1, 3.4, 0.99, 0.46, 0.94, 0.14, badge[i % 4]).box(1, 3.58, 1.08, 0.29, 0.12, 0.06, k.d)
    if (role === 'carry') A.box(0, 3.6, 2.5, 3, 2.2, 2.2, '#78808c').box(0, 3.6, 3.64, 0.5, 2.2, 0.08, '#dadde2')
    if (role === 'give') {
      const a = Math.sin(t * 1.4)
      A.at(116 + a * 1.1, 54.1 - a * a * 0.55, 166).box(0, 0, 0, 1.6, 1.1, 2.65, '#555e6c').box(0, 0, 0, 0.52, 1.22, 2.71, '#e2e4e9')
    }
  }
}
