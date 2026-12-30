import { CatmullRomCurve3, Vector3, Quaternion, Matrix4 } from './three.module.js'
import { CHAPTERS, FADE, mid } from './chapters.js'

const N = 1024, clip = x => Math.max(0, Math.min(1, x)), mix = (a, b, u) => a + (b - a) * u
const ease = x => x * x * x * (10 + x * (6 * x - 15))
const up = new Vector3(0, 1, 0), axis = new Vector3(0, 0, -1)
function read(a, u) {
  const i = Math.min(a.length - 2, Math.floor(u))
  return mix(a[i], a[i + 1], u - i)
}

function curve(points) {
  const c = new CatmullRomCurve3(points, false, 'centripetal')
  c.arcLengthDivisions = Math.max(4096, (points.length - 1) * 128)
  const lengths = c.getLengths(), length = c.getLength(), v = new Vector3()
  const xyz = new Float64Array((N + 1) * 3)
  for (let i = 0; i <= N; i++) {
    if (length) c.getPointAt(i / N, v)
    else v.copy(points[0])
    v.toArray(xyz, i * 3)
  }
  return {
    length, atKey: i => read(lengths, i / (points.length - 1) * c.arcLengthDivisions),
    at(s, out) {
      const u = length ? clip(s / length) * N : 0, j = Math.min(N - 1, Math.floor(u)), i = j * 3, f = u - j
      return out.set(mix(xyz[i], xyz[i + 3], f), mix(xyz[i + 1], xyz[i + 4], f), mix(xyz[i + 2], xyz[i + 5], f))
    }
  }
}

// 先积分速度再查表。直接对位置做 smoothstep 会把镜头停死在段端。
function timing(keys, eye) {
  const clock = new Float64Array(N + 1), arc = new Float64Array(N + 1)
  for (let i = 1; i <= N; i++) {
    const p = (i - .5) / N
    let speed = 1
    for (const { dwell: [a, b] } of CHAPTERS) {
      const edge = Math.max(a - p, p - b, 0)
      if (edge < FADE) speed = .12 + .88 * ease(edge / FADE)
    }
    clock[i] = clock[i - 1] + speed / N
  }
  // 场景动作在关键点 p 上对齐。局部弧长和滚动距离不成比例，分段定标。
  const times = keys.map(k => read(clock, k.p * N)), s = keys.map((_, i) => eye.atKey(i))
  const rates = times.slice(1).map((t, i) => (s[i + 1] - s[i]) / (t - times[i]))
  const slope = times.map((_, i) => {
    if (!i || i === rates.length) return rates[i ? i - 1 : 0]
    const a = rates[i - 1], b = rates[i]
    return a * b > 0 ? 2 * a * b / (a + b) : 0
  })
  for (let i = 0, j = 0; i <= N; i++) {
    while (j < keys.length - 2 && clock[i] > times[j + 1]) j++
    const h = times[j + 1] - times[j], u = clip((clock[i] - times[j]) / h)
    const a = slope[j], b = slope[j + 1], d = rates[j]
    arc[i] = s[j] + h * u * (a + u * (3 * d - 2 * a - b + u * (a + b - 2 * d)))
  }
  return arc
}

export function track(keys, aspect) {
  const k = clip((aspect - .5) / 1.1)
  const vec = (a, b) => new Vector3().fromArray(a).lerp(new Vector3().fromArray(b), k)
  const K = keys.map(key => {
    const w = key.e ? key : key.wide, t = key.tall || w
    return { e: vec(t.e, w.e), t: vec(t.t, w.t), f: mix(Math.log(t.f), Math.log(w.f), k), roll: key.roll || 0 }
  })
  const eye = curve(K.map(x => x.e)), aim = curve(K.map(x => x.t)), arc = timing(keys, eye)
  const angles = new Float64Array((N + 1) * 4), smooth = angles.slice(), fov = new Float64Array(N + 1), focus = fov.slice()
  const e = new Vector3(), t = new Vector3(), m = new Matrix4(), q = new Quaternion(), a = new Quaternion(), b = new Quaternion()
  for (let i = 0, j = 0; i <= N; i++) {
    const s = eye.length * i / N
    while (j < K.length - 2 && eye.atKey(j + 1) < s) j++
    const u = clip((s - eye.atKey(j)) / (eye.atKey(j + 1) - eye.atKey(j) || 1))
    eye.at(s, e); aim.at(mix(aim.atKey(j), aim.atKey(j + 1), u), t)
    q.setFromRotationMatrix(m.lookAt(e, t, up)).multiply(a.setFromAxisAngle(axis, mix(K[j].roll, K[j + 1].roll, u)))
    q.toArray(angles, i * 4); focus[i] = e.distanceTo(t); fov[i] = mix(K[j].f, K[j + 1].f, u)
  }
  for (let i = 0; i <= N; i++) {
    const d = Math.min(2, i, N - i)
    a.fromArray(angles, (i - d) * 4).slerp(b.fromArray(angles, (i + d) * 4), .5)
    q.fromArray(angles, i * 4).slerp(a, .5).toArray(smooth, i * 4)
  }
  return {
    length: eye.length,
    distance(p) { return read(arc, clip(p) * N) },
    progress(s) {
      let i = 0, j = N
      while (j - i > 1) { const mid = (i + j) >> 1; if (arc[mid] < s) i = mid; else j = mid }
      return (i + clip((s - arc[i]) / (arc[j] - arc[i] || 1))) / N
    },
    at(p, out) {
      const s = read(arc, clip(p) * N), u = s * N / (eye.length || 1), i = Math.min(N - 1, Math.floor(u))
      eye.at(s, out.e)
      out.q.fromArray(smooth, i * 4).slerp(b.fromArray(smooth, (i + 1) * 4), u - i)
      out.t.copy(axis).applyQuaternion(out.q).multiplyScalar(read(focus, u)).add(out.e)
      out.f = Math.exp(read(fov, u))
      return out
    }
  }
}

export function panel(p, aspect, out, reduce = false) {
  let i = 0
  while (i + 1 < CHAPTERS.length && p > (mid(CHAPTERS[i]) + mid(CHAPTERS[i + 1])) * .5) i++
  const c = CHAPTERS[i], d = c.dwell
  // 和界面一致，火箭升空到返航之间留给全幅画面。
  const fadeIn = c.id === 'return' ? d[0] - .95 : FADE, fadeOut = c.id === 'launch' ? .8 - d[1] : FADE
  const u = clip(1 - Math.max((d[0] - p) / fadeIn, (p - d[1]) / fadeOut))
  const k = reduce ? +(u >= .5) : 1 - (1 - u) ** 3
  out.chapter = i; out.local = k
  out.dx = c.side && aspect >= 1 ? (c.side === 'left' ? .30 : -.30) * k : 0
  out.dy = c.side && aspect < 1 ? .34 * k : 0
  return out
}

export function pose() { return { e: new Vector3(), t: new Vector3(), q: new Quaternion(), f: 0 } }
