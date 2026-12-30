const { sin, cos, PI, min, max, abs, sqrt } = Math, tau = 2 * PI
const sat = x => min(1, max(0, x)), mix = (a, b, u) => a + (b - a) * u
const smooth = u => u * u * (3 - 2 * u), step = (a, b, p) => smooth(sat((p - a) / (b - a)))
const track = new Float64Array(4), pos = new Float64Array(3)
export function ramp(u) {
  const a = PI * (0.5 + 3 * u), r = 53 - 42 * u
  track[0] = 168 + r * cos(a); track[1] = 49 - 35 * u; track[2] = 128 + r * sin(a); track[3] = a
  return track
}

function xyz(x, y, z) { pos[0] = x; pos[1] = y; pos[2] = z; return pos }
const orbit = p => sat((p - 0.431) / 0.082)
function ascent(p) {
  const u = sat((p - 0.816) / 0.15), v = sat((u - 0.53) / 0.47)
  return xyz(72 - v * v * 380, 82 + 338 * u * u + 150 * v * v, 74 - 1790 * v ** 3)
}
// 轨迹由相邻工位共同约束，倒滚不依赖上一帧。调用者要持有坐标时自行拷贝。
export function cube(p) {
  if (p < 0.077) {
    const g = step(0.045, 0.077, p)
    return xyz(132.78 - 1.28 * g, 55.23 - 0.85 * g, 280.79 - 1.29 * g)
  }
  if (p < 0.15) {
    const u = step(0.077, 0.15, p), a = sat((u - 0.09) / 0.82), b = sat((u - 0.86) / 0.14)
    return xyz(131.5 + 37 * smooth(a), 54.38, 279.5 - 6 * smooth(min(1, u / 0.18)) - 6.5 * smooth(b))
  }
  if (p < 0.225) return xyz(168.5, 54.38, 267 - 31 * step(0.15, 0.225, p))
  if (p < 0.335) return xyz(168.5, 54.38 + 5.62 * step(0.274, 0.335, p), 236 - 41 * step(0.225, 0.335, p))
  if (p < 0.415) return xyz(168.5, 60, 195 - 15 * step(0.335, 0.415, p))
  if (p < 0.513) {
    const u = orbit(p), lead = min(1, 14 * u), b = step(0.415, 0.431, p)
    const q = ramp(u * lead ** 3 * (4 - 3 * lead))
    return xyz(q[0] + 0.5, q[1] + 5.8 + 5.2 * (1 - b), q[2] + 0.5 - 1.5 - b * (2.5 + 5.8 * sin(lead * PI)) + 4 * smooth(lead))
  }
  if (p < 0.615) {
    const u = step(0.513, 0.537, p)
    return xyz(168.5 + 4.3 * sin(PI * u), 19.8 + 6.7 * u + 6 * sin(u * PI) - 4.12 * step(0.537, 0.56, p) + 4.8 * step(0.586, 0.615, p), 117.5 + 11 * u)
  }
  if (p < 0.72) {
    const u = step(0.65, 0.72, p)
    return xyz(168.5 - 78.5 * u, 27.18 + 44.82 * step(0.615, 0.661, p) - 9 * u, 128.5 - 44.5 * u)
  }
  if (p < 0.816) return xyz(90 - 18 * step(0.735, 0.758, p), 63 + 19 * step(0.72, 0.735, p), 84 - 10 * step(0.758, 0.773, p))
  return ascent(p)
}

const milk = '#f4f4f6', metal = '#a2adbb', steel = '#606a78', ink = '#252933', black = '#090a12'
const orange = '#ff781b', glow = '#ff8d31', cold = '#e5f4ff', red = '#ff4234'
const hair = '#bfc0d0', shade = '#83849a', face = '#ffccaf'
let place = 0, turn = 0, wave = 0
export function selora(A, t, pose) {
  const w = pose === 'wave' ? wave : 0, u = pose === 'place' ? place : 0
  const yaw = -1.03 + 3.08 * turn - 1.45 * w
  const up = pose === 'hold' ? step(0.62, 1, sin(t * 0.87)) : pose === 'watch' ? 0.55 : w
  const x = 135.45 - 0.62 * u + turn, z = 279.2 - 1.18 * u
  A.at(x, 50, z, yaw).shadow(3.8)
  A.box(0, 3.6, -1.28, 3.5, 3.5, 1.55, metal).box(0, 3.6, -2.1, 2.6, 2.5, 0.28, steel)
  A.box(0, 2.15, 0, 3.3, 0.62, 2.45, ink).box(0, 3.7, 0, 3.38, 2.8, 2.32, milk)
  A.box(0, 4, 1.2, 1.67, 0.91, 0.2, metal).box(0, 4, 1.35, 1.2, 0.51, 0.14, ink)
  A.box(0, 5.02, 0, 3.99, 0.59, 3.3, orange, orange, 0.38).box(0, 5.38, 0, 4.16, 0.34, 3.53, milk)
  for (let i = -1; i <= 1; i += 2) {
    A.box(i * 0.92, 1.42, 0, 1.45, 1.9, 1.86, milk).box(i * 0.92, 0.52, 0.24, 1.56, 0.95, 2.39, metal)
    A.box(i * 0.92, 0.21, 0.22, 1.59, 0.42, 2.46, ink).box(i * 0.92, 1.08, 0, 1.48, 0.23, 1.96, steel)
    const a = 1.36 - u * 0.3 - turn * 0.97 + (i === 1 ? w * (2.67 + 0.3 * sin(6 * t)) : 0)
    const dx = i * (2.07 + (i > 0 ? w * 1.24 : 0)), dy = 4.22
    A.box(i * 2, dy, 0, 1.18, 1.23, 1.86, milk)
    if (i > 0 && w) A.box(2.53, dy, 0, 1.44 * w, 0.94, 1.15, milk)
    A.box(dx, dy - 1.28, 0, 1.09, 2.54, 1.3, milk, 0, 0, -a, dy)
    A.box(dx, dy - 2.26, 0, 1.11, 0.44, 1.35, steel, 0, 0, -a, dy)
    A.box(dx * 0.88, dy - 2.88, 0, 1.1, 0.97, 1.25, milk, 0, 0, -a, dy)
  }
  A.at(x, 57.83, z, yaw + 0.61 * (1 - turn) + 0.16 * up, 1, -0.24 * up + 0.06 * u)
  A.box(0, -0.35, 0.05, 4.54, 3.84, 3.92, face, face, 0.12)
  A.box(0, -0.12, -1.41, 5.58, 4.15, 2.51, shade).box(0, 1.52, 0, 5.6, 2.2, 4.57, hair)
  for (let i = -1; i <= 1; i += 2) {
    A.box(i * 2.52, -0.22, 0.24, 1.13, 3.93, 3.85, hair)
    A.box(i * 2.93, -0.34, -0.08, 0.55, 2.78, 3.32, shade)
    A.box(i * 2.08, 0.24, 2.11, 0.45, 2.62, 0.54, hair)
    A.box(i * 2.5, -0.71, 1.78, 0.53, 2.32, 0.8, '#b6b7c9', 0, 0, 0, 0, 0.12 * i)
    A.box(i * 2.79, -0.7, -0.48, 0.62, 2.57, 3.46, hair, 0, 0, 0, 0, 0.13 * i)
    A.box(i * 2.98, 1.24, 0.88, 0.6, 1.22, 1.54, milk).box(i * 3.31, 1.24, 0.88, 0.14, 0.77, 0.87, steel)
    const blink = sin(t * 1.67) > 0.998
    A.box(i * 0.99, -0.61, 2.036, 0.53, blink ? 0.13 : 0.79, 0.12, '#373643')
    A.box(i * 1.03, -0.23, 2.041, 0.77, 0.14, 0.12, ink)
    if (!blink) A.box(i * 0.99 - 0.09, -0.39, 2.11, 0.14, 0.16, 0.06, milk)
  }
  A.box(0, -1.53, 2.03, 0.58, 0.103, 0.1, '#7c4b48')
  for (let i = 0; i < 8; i++) {
    const len = 1.2 + 0.43 * cos(i * 1.7) + (i === 3 ? 0.32 : 0)
    A.box(-1.74 + i * 0.49, 1.61 - len * 0.5, 2.21, 0.55, len, 0.33, i % 3 ? hair : '#aaabbe', 0, 0, 0, 0, -0.1)
  }
  A.box(0, 2.27, 0.06, 5.78, 1.52, 4.92, milk).box(0, 2.27, 1.54, 5.67, 1.34, 2.06, black)
  A.box(0, 3.01, 0.25, 4.63, 0.56, 4.23, ink).box(0, 3.01, 1.78, 4.6, 0.45, 1.56, black)
  A.box(-1.85, 2.43, 2.59, 0.44, 0.83, 0.065, '#70768f', 0, 0, 0, 0, -0.55)
  for (let i = 0; i < 12; i++) {
    const a = (i / 11 - 0.5) * 2.88 - 0.31
    A.box(1.06 + 0.63 * cos(a), 2.31 + 0.63 * sin(a), 2.6, 0.043 + 0.137 * sin(PI * i / 11), 0.21, 0.068, milk, milk, 1.45, 0, 0, a)
  }
}
function parcel(A, p, q) {
  const mark = step(0.569, 0.575, p)
  A.at(q[0], q[1], q[2], -0.35 * (1 - place) + orbit(p) * PI * 3)
  A.box(0, 0, 0, 2.65, 2.65, 2.65, orange, '#ff6809', 1.68)
  for (let s = -1; s <= 1; s += 2) for (let j = -1; j <= 1; j += 2) {
    A.box(1.29 * s, 1.29 * j, 0, 0.13, 0.13, 2.67, glow, '#ffd080', 2.1)
    A.box(1.29 * s, 0, 1.29 * j, 0.13, 2.67, 0.13, glow, '#ffd080', 2.1)
    A.box(0, 1.29 * s, 1.29 * j, 2.67, 0.13, 0.13, glow, '#ffd080', 2.1)
  }
  if (mark) {
    A.box(0, 0, 0, 2.72, 0.41 * mark, 2.72, ink).box(0, 0.08, 0, 2.75, 0.14 * mark, 2.75, milk, milk, 1.7)
    A.box(0, 1.34, 0, 0.48 * mark, 0.09, 2.63, ink)
  }
}

let now = 0, check = -99, checked = -99, verdict = '', verify = -99, verified = -99, ok = false, draft = -99
const plates = []
for (let k = 0; k < 7; k++) {
  const r = 56.3 - k * 6.2, n = Math.floor(tau * r / 8.4)
  for (let i = 0; i < n; i++) {
    const a = tau * (i + 0.17 * k) / n
    plates.push({ x: 168.5 + cos(a) * r, y: 47.6 - k * 5, z: 128.5 + sin(a) * r, yaw: -PI / 2 - a, u: (k + i / n) / 7, k })
  }
}
const flights = new Float64Array(plates.length).fill(-99)
let serial = 0
export function listen(on) {
  on('check:start', () => { check = now; checked = -99 })
  on('check:done', v => { checked = now; check = -99; verdict = v.verdict })
  on('verify:start', () => { verify = now; verified = -99 })
  on('verify:done', v => { verified = now; verify = -99; ok = v.ok })
  on('launch:draft', () => { draft = now })
  on('receipt', () => { flights[(serial++ * 17 + 13) % plates.length] = now })
}
function access(A, p, t, q) {
  const door = step(0.14, 0.168, p) * (1 - step(0.29, 0.31, p))
  for (let i = -1; i <= 1; i += 2) {
    A.at(168.5 + i * 4.85, 60.25 - 19 * door, 264)
    A.box(0, 0, 0, 9.68, 18.5, 0.7, steel).box(0, 0, 0.41, 8.9, 17.7, 0.18, metal)
    A.box(0, 2.4, 0.54, 8.96, 6, 0.12, ink).box(0, 2.4, 0.62, 7.9, 5, 0.12, steel)
    A.box(-i * 4.1, 0, 0.76, 0.21, 15, 0.19, cold, cold, 1.1)
    for (let j = 0; j < 5; j++) A.box(-3 + j * 1.5, -7.2, 0.63, 0.7, 1.1, 0.15, ink, 0, 0, 0, 0, -0.45)
  }
  for (let i = 0; i < 3; i++) {
    const z = 262 - i * 10, u = step(z + 3, z - 1, q[2]) * (1 - step(0.29, 0.315, p))
    A.at(168.5, 60.5, z)
    for (let j = 0; j < 32; j++) {
      const a = j * tau / 32
      A.box(9.1 * cos(a), 9.1 * sin(a), 0, 0.32, 1.68, 0.58, steel, cold, 0.08 + 1.75 * u, 0, 0, a)
    }
  }
  for (let j = 0; j < 16; j++) {
    const z = 219 - j * 2, k = 1 - step(1, 13, abs(q[2] - z))
    A.at(168.5, 51, z)
    for (let s = -1; s <= 1; s += 2) {
      for (let i = 0; i < 5; i++) A.box(8.39 * s, 2.5 + i * 2.85, 0, 0.22, 1.57, 0.24, ink, cold, 0.055 + (1.7 - i * 0.17) * k)
      A.box(5.65 * s, -0.97, 0, 0.51, 0.13, 1.7, steel, cold, 0.19 + 2 * k)
    }
  }
  const b = t - checked, running = t - check, active = b < 3, scan = step(0.373, 0.414, p)
  const bad = active && verdict === 'mismatch' && b < 1.1 && b % 0.55 < 0.31
  const color = bad ? red : active && verdict === 'unverified' ? glow : cold
  const phase = 0.32 * t + (running < 12 ? PI * 2 * running : 0)
  A.at(168.5, 61.3, 184)
  for (let j = 0; j < 48; j++) {
    const a = j * tau / 48, m = a + phase
    A.box(8.9 * cos(a), 8.9 * sin(a), 0, 1.38, 1.14, 1.64, j % 4 ? steel : milk, 0, 0, 0, 0, a)
    A.box(8.16 * cos(m), 8.16 * sin(m), 0.46, 0.34, 0.9, 0.92, ink, color, active && (bad || verdict !== 'mismatch') ? 3 : j % 8 < 3 ? 1.72 : 0.22, 0, 0, m)
    if (j % 6 === 0) A.box(8.9 * cos(a), 8.9 * sin(a), 0.88, 0.59, 0.62, 0.23, ink, 0, 0, 0, 0, a)
  }
  if (scan > 0 && scan < 1) A.box(0, 1.7 - 6 * scan, 1.44, 14, 0.16, 0.3, milk, cold, 3.2 * sin(scan * PI))
}
function press(A, p, t) {
  const u = orbit(p), v = t - verified, fail = !ok && v < 2, pending = t - verify < 12
  for (let j = 0; j < plates.length; j++) {
    const b = plates[j], f = step(0, 1.15, t - flights[j])
    const wave = ok ? 1 - step(0.12, 0.56, abs(v - (6 - b.k) * 0.23)) : 0
    const light = (1 - step(0.016, 0.134, abs(u - b.u))) * (1 - step(0.53, 0.62, p))
    A.at(mix(168.5, b.x, f), mix(24, b.y, f) + 14 * sin(f * PI), mix(128.5, b.z, f), b.yaw)
    A.box(0, 0, 0, 6.4, 3.03, 0.66, steel).box(0, 0, 0.36, 5.96, 2.58, 0.19, ink)
    A.box(-2.04, 0, 0.54, 0.86, 1.43, 0.2, metal, cold, 0.12 + 2.8 * max(wave, light, 1 - f))
    A.box(0.76, 0.48, 0.5, 3.25, 0.32, 0.16, milk, cold, 0.36 + wave + light)
    A.box(0.16, -0.45, 0.5, 2.05, 0.25, 0.16, metal, cold, wave + light)
  }
  const down = step(0.556, 0.57, p) * (1 - step(0.574, 0.589, p))
  const flash = 1 - step(0, 0.0027, abs(p - 0.569)), color = fail ? red : cold
  const head = 25.1 - 1.55 * down + 3.8 * (1 - step(0.538, 0.556, p) + step(0.589, 0.61, p))
  A.at(168.5, head, 128.5)
  const open = 1 - step(0.537, 0.55, p) + step(0.579, 0.591, p)
  for (let i = -1; i <= 1; i += 2) {
    A.box(0, (30 - head) * 0.5 + 0.84, i * 5.42, 1.36, 31.68 - head, 1.36, metal)
    A.box(0, 1.6, i * 5.42, 2.29, 1.3, 1.94, ink)
    A.box(0, 1.42, i * (3.4 + open * 1.3), 2.22, 1.48, 5.6 - 2.6 * open, steel)
    A.box(0, 1.22, i * (1.25 + open * 4), 5, 1.46, 2.5, milk)
    A.box(0, 0.48, i * (1.25 + open * 4), 4.9, 0.32, 2.51, ink, color, 0.15 + flash * 1.48)
  }
  A.at(168.5, 21.12, 128.5)
  if (flash) A.box(0, 0.01, 0, 6.3 * flash, 0.28, 6.3 * flash, milk, milk, 2.4 * flash)
  for (let j = 0; j < 24; j++) {
    const y = j * 1.85
    A.box(-3.1, y, 0, pending ? 0.16 : 0.38, pending ? 0.93 : 1.86, pending ? 0.16 : 0.38, color, color, pending ? 1.9 + 1.86 * sin(t * 22 - j) : fail ? 3.1 : 0.86)
  }
}

function rocket(A, p, t, q) {
  const h = p > 0.816 ? q[1] : 82, x = p > 0.816 ? q[0] : 72, z = p > 0.816 ? q[2] : 74
  const close = step(0.768, 0.782, p), swing = step(0.781, 0.796, p)
  const load = step(0.654, 0.72, p), release = step(0.758, 0.774, p)
  const dx = mix(90, 72, step(0.735, 0.758, p)), y = 63 + 19 * step(0.72, 0.735, p) + 8 * (1 - load) + 9 * release
  const pivot = 1.26 * step(0.782, 0.825, p)
  A.at(100.5, 95, 84, pivot)
  A.box(-14, 0.5, 0, 36, 1.12, 3.4, orange).box(-14, 4.5, 0, 36, 1, 1.37, orange)
  A.box(8, 2, 0, 8, 5, 4.4, steel)
  for (let j = 0; j < 9; j++) A.box(-30 + 4 * j, 2.5, 0, 0.74, 5.68, 1, orange, 0, 0, 0, 0, j % 2 ? 0.78 : -0.78)
  A.at(100.5 + (dx - 100.5) * cos(pivot), y, 84 - (dx - 100.5) * sin(pivot), pivot)
  A.box(0, 94 - y, 0, 4, 1.7, 3.5, ink).box(0, 2.22, 0, 3.5, 1.1, 2.81, orange)
  for (let i = -1; i <= 1; i += 2) {
    A.box(i * 1.1, (96 - y) * 0.5, 0, 0.23, 92 - y, 0.24, ink)
    A.box(i * (1.58 + release * 0.56), 0.51, 0, 0.48, 2.35, 2.37, steel)
  }
  for (let i = 0; i < 2; i++) {
    A.at(56.5, 72 + i * 22, 74, swing * 1.55)
    A.box(4.35, 0, 0, 9.6, 2.53, 3.4, milk).box(4.2, 0, 1.73, 7.5, 1, 0.23, steel)
  }
  A.at(x, h, z, 0, 1, -0.99 * step(0.885, 0.95, p))
  for (let j = 0; j < 7; j++) {
    const r = sqrt(53 - (6.5 - j) ** 2) * 2
    A.box(0, -13.5, 0, r, 19, 14 - j * 2, milk)
    A.box(0, -19.3, 0, r + 0.09, 0.6, 14.09 - j * 2, metal)
    A.box(0, 9, 0, r, 10, 14 - j * 2, milk)
    A.box(0, 6.2, 0, r + 0.22, 3.3, 14.28 - j * 2, orange, orange, 0.24)
    A.box(0, -24.1, 0, r, 2.3, 14 - j * 2, steel)
  }
  for (let j = 0; j < 13; j++) {
    const r = 7 * sqrt(1 - (j / 13) ** 1.65)
    for (let i = 0; i < 3; i++) A.box(0, 14.5 + j, 0, r * (2 - 0.41 * i), 1, r * (1.19 + 0.4 * i), j > 10 ? steel : milk)
  }
  A.box(0, 0, -4.55, 13.8, 8, 3.7, ink).box(0, 0, -2.6, 8.4, 7.9, 0.4, steel)
  for (let i = -1; i <= 1; i += 2) {
    A.box(i * 5.56, 0, 0, 3.48, 8.06, 9.8, milk)
    A.box(i * 4.55, 0, 3.75, 1.61, 8.01, 4.22, metal)
    A.box(i * 1.89, 1.95 + 4 * (1 - close), 6.35, 3.8, 4, 0.9, milk)
    A.box(i * 1.89, -1.95 - 4 * (1 - close), 6.35, 3.8, 4, 0.9, milk)
    A.box(i * 2.98, 10, 6.43, 2.13, 2.97, 0.93, ink)
    A.box(i * 2.98, 10.6, 6.97, 1.29, 0.71, 0.22, metal, cold, 0.39)
    for (let j = 0; j < 8; j++) {
      const b = t - draft
      A.box(i * 4, -6 - 1.8 * j, 6.19, 1.1, 1.05, 0.72, ink, cold, b < 3.2 && b > j * 0.13 ? 2.9 : 0.12)
      A.box(i * (7.3 + j * 0.37), -17 - j * 1.42, 0, 1.6 + j * 0.69, 1.45, 2.7, j < 6 ? metal : ink)
    }
    A.box(i * 3.1, -26.8, 0, 4.5, 3.9, 5.1, ink).box(i * 3.1, -28.5, 0, 5.3, 1.3, 5.8, steel)
  }
  const fire = step(0.801, 0.823, p)
  if (fire) for (let j = 0; j < 30; j++) {
    const a = j * 2.4, u = (j / 30 + p * 38) % 1, f = (1 - u) * fire
    A.box(cos(a) * 3.1 * (1 - u), -29 - u * 39 * fire, sin(a) * 2.1 * (1 - u), 4.5 * f, 17 * f, 4.5 * f, milk, j % 4 ? '#ffe2b1' : glow, 4.6 * fire)
  }
  if (p < 0.813) {
    const steam = step(0.776, 0.8, p) * (1 - step(0.8, 0.813, p))
    if (steam) for (let j = 0; j < 36; j++) {
      const u = (p * 39 + j * 0.28) % 1, s = steam * (1 + 3 * u) * (1 - u ** 5)
      A.at(72 + (j % 2 ? 1 : -1) * (5 + u * 11), 54 + u * 4 + sin(j) * 2, 78 + u * 3, j).box(0, 0, 0, s, s, s, milk, cold, 0.24)
    }
  }
  const dust = step(0.8, 0.816, p) * (1 - step(0.846, 0.91, p))
  if (dust) for (let j = 0; j < 104; j++) {
    const a = j * 2.4, u = sat((p - 0.8) * (6 + j % 12)), r = 4 + u * 29, s = (2 + j % 6) * dust * (1 - u * 0.53)
    A.at(72 + r * cos(a), 52 + sin(u * PI) * (2 + j % 6), 74 + r * sin(a), a, 1, u * 6)
    A.box(0, 0, 0, s, s, s, j % 4 ? '#c4c4c3' : steel)
  }
}
export function acts(A, p, t) {
  now = t
  place = step(0.045, 0.077, p) * (1 - step(0.078, 0.12, p))
  turn = step(0.078, 0.12, p); wave = step(0.92, 0.96, p)
  selora(A, t, p <= 0.045 ? 'hold' : p < 0.12 ? 'place' : p < 0.92 ? 'watch' : 'wave')
  yard(A, t, p)
  const q = cube(p)
  parcel(A, p, q)
  access(A, p, t, q)
  press(A, p, t)
  rocket(A, p, t, q)
}

function yard(A, t, p) {
  const a = sin(0.23 * t), x = 121 + 9.5 * a, s = cos(0.23 * t), yaw = Math.atan2(s, 0.24 * a)
  A.at(x, 50, 197, yaw).shadow(6.3)
  A.box(0, 3.1, 0, 7.2, 2.2, 11.8, milk).box(0, 5.33, -3.4, 6.4, 2.6, 4.4, steel)
  A.box(0, 5.3, 2, 5.4, 3, 5.3, ink).box(0, 6.96, 2, 6, 0.54, 5.85, milk)
  for (let i = -1; i <= 1; i += 2) {
    A.box(i * 2.1, 3.3, 5.99, 1.31, 0.83, 0.36, milk, cold, 1.6)
    for (let j = -1; j <= 1; j++) {
      A.box(i * 4, 1.72, j * 4.1, 1.5, 3, 3, ink)
      A.box(i * 4.81, 1.72, j * 4.1, 0.3, 1.7, 1.7, metal)
      for (let k = 0; k < 10; k++) {
        const r = k * tau / 10 + t * 1.41
        A.box(i * 4, 1.72 + 1.61 * cos(r), j * 4.1 + 1.61 * sin(r), 1.81, 0.27, 0.49, steel, 0, 0, r, 1.72 + 1.61 * cos(r))
      }
    }
  }
  for (let i = 0; i < 16; i++) {
    const u = (t * 0.88 + i * 0.38) % 1, d = (1 - u) * abs(s) * 1.5
    A.box(3.87 * (i % 2 ? 1 : -1) + sin(i * 5) * u, 0.74 + 1.6 * sin(PI * u), -5.4 - u * 5, d, d, d, '#afafb2')
  }
  A.at(244.5, 73, 174.5, -0.88 + sin(t * 0.2) * 0.75, 1, -0.43)
  A.box(0, 0, -2.5, 5, 6, 4, steel)
  for (let j = -10; j <= 10; j++) {
    const h = Math.floor(sqrt(106 - j * j))
    for (let k = -h; k <= h; k += 2) {
      const r2 = j * j + k * k
      A.box(j, k, Math.round(r2 * 0.04), 1.04, 2.06, 1.24, r2 > 84 ? metal : milk)
    }
  }
  A.box(0, 0, 5, 0.6, 0.6, 10, ink).box(0, 0, 10, 2.1, 2.1, 2.3, metal).box(0, 0, 11.25, 1.2, 1.2, 0.41, milk, cold, 1.6)
  // 一组远距灯和轨道器给高空镜头提供尺度。
  for (let i = 0; i < 6; i++) {
    const r = i * 2.41
    A.at(356 + 29 * cos(r), 44, -204 + 28 * sin(r), r)
    A.box(0, 2, 0, 12, 4, 11, metal).box(0, 5, 0, 9, 3, 9, milk)
    A.box(0, 3.5, 0, 12.22, 1.55, 11.22, milk, cold, 1.28)
    A.box(6, 7, 0, 0.91, 14, 0.91, steel).box(6, 14, 0, 1.6, 1.6, 1.6, milk, cold, 2.4)
  }
  if (p <= 0.923) return
  for (let i = 0; i < 3; i++) {
    const u = t * 0.037 + i * 2.1
    A.at(162 + 214 * cos(u), 186 + 18 * i + 12 * sin(u), 44 + 66 * sin(u), 0.34 * sin(u), step(0.923, 0.945, p), 0.4)
    A.box(0, 0, 0, 3.7, 4.1, 3.4, milk).box(0, 0, 0, 19, 0.8, 1, metal)
    for (let j = -1; j <= 1; j += 2) {
      A.box(j * 7.8, 0, 0, 8.5, 4.14, 0.52, '#263551')
      A.box(j * 7.8, 0, 0.32, 0.46, 4.14, 0.26, metal)
    }
    A.box(0, 0, 1.92, 1.64, 1.64, 0.72, milk, cold, 1.65)
  }
}
