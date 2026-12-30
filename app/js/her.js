import { S } from './ui.js'

// 会动的立绘：一块画布全站共用，换页时搬到新页面的位置上。没有 WebGL2 就还是原来的图
// 面罩抬起、落下两个状态的上边和下边（从原图量的，49 个点），中间状态按这四条线变形，两头和原图一模一样
const EDGE = [[[0.2167,0.178,0.1483,0.1277,0.1126,0.1005,0.0905,0.082,0.0747,0.0679,0.0613,0.0548,0.0482,0.0418,0.036,0.0313,0.0275,0.0241,0.0212,0.0187,0.0168,0.0152,0.0141,0.0134,0.013,0.0128,0.0128,0.013,0.0134,0.0141,0.0152,0.0168,0.0188,0.0214,0.0247,0.0284,0.0327,0.0376,0.0433,0.05,0.0577,0.0667,0.0774,0.0901,0.105,0.1226,0.1445,0.1725,0.2056],[0.275,0.2773,0.2801,0.285,0.2914,0.296,0.2974,0.2965,0.2931,0.2873,0.2801,0.2727,0.2654,0.2585,0.2521,0.2462,0.241,0.2364,0.2323,0.2288,0.2259,0.2236,0.2218,0.2207,0.2206,0.2214,0.2231,0.2253,0.2281,0.2316,0.2359,0.2408,0.2464,0.2527,0.2596,0.2671,0.275,0.2831,0.2907,0.2972,0.3013,0.303,0.3029,0.3007,0.2966,0.2927,0.2891,0.2795,0.2611]],[[0.2678,0.2525,0.2387,0.2269,0.2167,0.2077,0.1998,0.1927,0.1862,0.1804,0.1751,0.1704,0.1662,0.1624,0.159,0.1559,0.1532,0.1509,0.1489,0.1473,0.1458,0.1447,0.144,0.1435,0.1434,0.1433,0.1434,0.1436,0.1441,0.145,0.1462,0.1476,0.1495,0.1517,0.1543,0.1573,0.1608,0.1647,0.1692,0.1741,0.1796,0.1857,0.1925,0.2002,0.2087,0.2184,0.2297,0.2433,0.2589],[0.3706,0.4336,0.4821,0.5162,0.5429,0.5657,0.5857,0.6036,0.6195,0.6337,0.6467,0.6585,0.6691,0.6787,0.6873,0.6949,0.7015,0.7073,0.7123,0.7163,0.7195,0.7219,0.7234,0.7242,0.7244,0.7244,0.7241,0.7232,0.7213,0.7184,0.7144,0.7095,0.7035,0.6965,0.6883,0.6791,0.6689,0.6576,0.6451,0.6313,0.6162,0.5995,0.5811,0.5606,0.5372,0.5098,0.4761,0.4316,0.3767]]]
const FS = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D U, D, B, M, N, K; uniform float t, p, b, g, j, f; uniform vec2 m;
const vec4 X = vec4(0.21060, 0.78780, 0.21720, 0.77000);
vec4 box(sampler2D s, vec2 q, vec4 r) { vec2 k = (q - r.xy) / (r.zw - r.xy); return all(greaterThan(k, vec2(0.))) && all(lessThan(k, vec2(1.))) ? texture(s, k) : vec4(0.); }
vec4 edge(float u) { float i = clamp(u, 0., 1.) * 48.; int a = int(min(i, 47.)); return mix(texelFetch(K, ivec2(a, 0), 0), texelFetch(K, ivec2(a + 1, 0), 0), i - float(a)); }
float poly(float c[5], float u) { return c[0] + u * (c[1] + u * (c[2] + u * (c[3] + u * c[4]))); }
float lum(vec3 c) { return max(c.r, max(c.g, c.b)); }
// 眼皮：上睫毛沿着量好的弧线从睁眼位置弯到闭眼位置，上方的皮肤跟着拉下来，眼珠不动、被盖住
vec3 lid(vec3 c, vec2 q, float a, float cx, float hw, float O[5], float C[5]) {
  float u = (q.x - cx) / hw; if (a < .002 || abs(u) > 1.6 || q.y < .386 || q.y > .474) return c;
  float s = 1. - smoothstep(1.24, 1.58, abs(u)), w = clamp(u, -1.12, 1.12), yo = poly(O, w), yc = poly(C, w), y = mix(yo, yc, a * s), top = .387;
  bool up = q.y < y; float r = (q.y - top) / (y - top);
  vec2 qo = vec2(q.x, up ? top + r * (yo - top) : yo + q.y - y), qc = vec2(q.x, up ? top + r * (yc - top) : yc + q.y - y);
  vec3 n = texture(B, (qc - vec2(.31, .36)) / vec2(.38, .115)).rgb, l = mix(texture(U, qo, -.6).rgb, n, smoothstep(.12, .6, a) * s);
  float d = q.y - y, on = up ? 1. : (1. - smoothstep(.12, .46, lum(l))) * (1. - smoothstep(.011, .019, d));
  on = max(on, smoothstep(.80, 1., a) * s);
  return mix(c, l, on * smoothstep(1.6, 1.45, abs(u)));
}
void main() {
  // 头当成椭球：中间跟鼠标转得多，边缘不动，轮廓就不会抖。j 是面罩扣上那一下的点头
  vec2 e = (v - vec2(.49, .40)) / vec2(.40, .42); float z = sqrt(max(0., 1. - dot(e, e))), head = 1. - smoothstep(.70, .80, v.y);
  vec2 q = v - m * vec2(.017, .012) * z - vec2(0., j * head);
  // 头发只有两侧发梢在飘，越往下幅度越大；f 是扣上以后被带起来的那一阵
  float w = smoothstep(.16, .36, abs(v.x - .49)) * smoothstep(.34, .64, v.y) * (1. - smoothstep(.70, .775, v.y));
  q += w * vec2(.0085 * sin(t * 1.15 + v.y * 9. + sign(v.x - .49) * .8) + .004 * sin(t * 2.3 + v.y * 21.) + f * sign(v.x - .49), .0045 * sin(t * .9 + v.x * 11.) + abs(f) * .5);
  q.y += .0016 * sin(t * .8) * smoothstep(.72, .95, v.y);
  vec4 a = texture(U, q, -.6); vec2 s = m * vec2(.013, .008) + vec2(.0025 * sin(t * .55), .0018 * sin(t * .7));
  a.rgb = lid(a.rgb, q, b, 0.38500, 0.04020, float[5](0.40252, -0.00432, 0.00495, 0.00110, 0.00266), float[5](0.43713, 0.00013, -0.00909, 0.00113, 0.00085)); a.rgb = lid(a.rgb, q, b, 0.61000, 0.04320, float[5](0.39250, 0.00035, 0.00363, -0.00431, 0.00727), float[5](0.43692, -0.00006, -0.01052, -0.00116, 0.00157));
  if (p < .001) { a.rgb += box(M, q - s, vec4(.565, .045, .69, .225)).rgb * a.a; o = a; return; }

  // 面罩：整片玻璃带着边框，从额头滑到下巴
  float c = clamp(p, 0., 1.), arc = sin(3.14159 * c), l = mix(X.x, X.z, c) - .007 * arc, r = mix(X.y, X.w, c) + .007 * arc, u = (q.x - l) / (r - l);
  vec4 k = edge(u); float mid = 1. - (2. * clamp(u, 0., 1.) - 1.) * (2. * clamp(u, 0., 1.) - 1.), yT = mix(k.x, k.z, c), yB = mix(k.y, k.w, p) + .016 * arc * mid, aa = .0011;
  float cov = smoothstep(-.002, .003, u) * smoothstep(1.002, .997, u) * smoothstep(yT - aa, yT + aa, q.y) * (1. - smoothstep(yB - aa, yB + aa, q.y));
  // 玻璃后面：头盔壳先露出来，头发和脖子随后换过去；脸一直留着，直到被盖住
  vec4 d = texture(D, q, -.6); float u1 = (q.x - X.z) / (X.w - X.z); vec4 k1 = edge(u1); bool own = u1 > 0. && u1 < 1. && q.y > k1.z && q.y < k1.w;
  vec4 back = mix(a, d, own ? 0. : q.y < .31 ? smoothstep(0., .13, c) : smoothstep(.42, .96, c));
  float under = q.y - yB; if (under > 0. && u > 0. && u < 1.) back.rgb *= 1. - .46 * smoothstep(.085, 0., under) * mid * smoothstep(0., .1, c) * (1. - smoothstep(.93, 1., c));
  // 边框厚度不变，只有中间的玻璃拉长
  float R = .021, dt = q.y - yT, db = yB - q.y, h = clamp((dt - R) / max(yB - yT - 2. * R, .001), 0., 1.);
  vec2 q0 = vec2(mix(X.x, X.y, u), db < R ? k.y - db : dt < R ? k.x + dt : mix(k.x + R, k.y - R, h)), q1 = vec2(mix(X.z, X.w, u), db < R ? k.w - db : dt < R ? k.z + dt : mix(k.z + R, k.w - R, h));
  vec4 g0 = texture(U, q0, -.6), g1 = texture(D, q1, -.6); g0.rgb += box(M, q0 - s, vec4(.565, .045, .69, .225)).rgb; g1.rgb += box(N, q1 - s * 1.3, vec4(.57, .18, .692, .40)).rgb;
  vec4 n = mix(g0, g1, smoothstep(.10, .66, c)); float glass = 1. - smoothstep(.05, .30, lum(n.rgb));
  // 镀膜玻璃：刚扣上时还能隐约看见脸，然后暗下去；一道硬边反光扫过
  n.rgb += a.rgb * glass * g * smoothstep(.255, .40, q.y);
  float x = (q.x - .16) * .82 + (q.y - .10) * .62, at = mix(-.25, 1.15, c), sheen = smoothstep(at - .085, at - .080, x) * smoothstep(at + .005, at, x) + .6 * smoothstep(at + .026, at + .030, x) * smoothstep(at + .050, at + .046, x);
  n.rgb = mix(n.rgb, vec3(.50, .51, .67), sheen * glass * .62 * smoothstep(0., .12, c) * (1. - smoothstep(.90, 1., c)));
  o = mix(back, n, cov);
}`
const VS = `#version 300 es
in vec2 a; out vec2 v; void main() { v = vec2(a.x * .5 + .5, .5 - a.y * .5); gl_Position = vec4(a, 0., 1.); }`

let cv, g, L = {}, host = null, ready, raf = 0, seen = true, m = [0, 0], to = [0, 0], idle = 0, next = 2.6, movers = [], last = 0
const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src })
async function init() {
  cv = document.createElement('canvas'); g = cv.getContext('webgl2', { premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); if (!g) throw 0
  const pr = g.createProgram(); for (const [k, s] of [[g.VERTEX_SHADER, VS], [g.FRAGMENT_SHADER, FS]]) { const x = g.createShader(k); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(x)); g.attachShader(pr, x) }
  g.linkProgram(pr); g.useProgram(pr); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.bindAttribLocation(pr, 0, 'a'); g.vertexAttribPointer(g.getAttribLocation(pr, 'a'), 2, g.FLOAT, false, 0, 0)
  for (const k of ['t', 'p', 'b', 'g', 'j', 'f', 'm', 'U', 'D', 'B', 'M', 'N', 'K']) L[k] = g.getUniformLocation(pr, k)
  g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const im = await Promise.all(['her-up', 'her-down', 'blink', 'moon-up', 'moon-down'].map((n) => load(`img/${n}.webp`)))
  im.forEach((i, k) => { g.activeTexture(g.TEXTURE0 + k); g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, i); g.generateMipmap(g.TEXTURE_2D); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); for (const w of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, w, g.CLAMP_TO_EDGE); g.uniform1i(L['UDBMN'[k]], k) })
  const E = new Float32Array(49 * 4); for (let i = 0; i < 49; i++) E.set([EDGE[0][0][i], EDGE[0][1][i], EDGE[1][0][i], EDGE[1][1][i]], i * 4)
  g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); g.activeTexture(g.TEXTURE5); g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA32F, 49, 1, 0, g.RGBA, g.FLOAT, E); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST); g.uniform1i(L.K, 5)
  cv.addEventListener('webglcontextlost', () => { host?.classList.remove('gl'); host = null; g = null })
}
function size() { if (!host || !g) return; const d = Math.min(devicePixelRatio || 1, 2), w = Math.min(2048, Math.round(host.clientWidth * d)); if (w && cv.width !== w) { cv.width = cv.height = w; g.viewport(0, 0, w, w) } }
// 眨眼：合得快、停一下、睁得慢。每次深浅和快慢都不一样，偶尔连眨
const ease = { in: (x) => x * x, out: (x) => 1 - (1 - x) ** 3 }
let wink = null
function lid(t) {
  if (!wink && t > next) { const k = .92 + Math.random() * .25; wink = { t, a: .095 * k, b: .035 + Math.random() * .03, c: .24 * k, d: Math.random() < .12 ? .62 : 1 }; next = t + (Math.random() < .16 ? .42 : 2.6 + Math.random() * 3.9) }
  if (!wink) return 0; const x = t - wink.t, { a, b, c, d } = wink
  if (x >= a + b + c) { wink = null; return 0 }
  return d * (x < a ? ease.in(x / a) : x < a + b ? 1 : 1 - ease.out((x - a - b) / c))
}
// 面罩：落下先松扣、再加速、扣住后轻轻回弹；抬起是先顶一下再滑上去
const drop = (x) => { if (x >= 1) return 1; if (x < .68) { const k = x / .68; return k * k * k * (k * (k * 6 - 15) + 10) * .35 + k ** 2.6 * .65 } const k = (x - .68) / .32; return 1 - .026 * Math.sin(k * Math.PI * 2) * (1 - k) ** 1.6 - .012 * Math.sin(k * Math.PI) * (1 - k) }
const lift = (x) => { if (x >= 1) return 0; if (x < .10) return 1 + .008 * Math.sin(x / .10 * Math.PI); const k = (x - .10) / .90; return 1 - (k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2) }
const DUR = [.82, .98]; let way = 0, prog = 1, hit = -9, pos = 0
function visor(dt, t) {
  const goal = S.priv ? 1 : 0
  if (goal !== way) { way = goal; let best = 0, gap = 9; if (pos > .01 && pos < .99) for (let i = 0; i <= 80; i++) { const d = Math.abs((goal ? drop : lift)(i / 80 * (goal ? .68 : 1)) - pos); if (d < gap) { gap = d; best = i / 80 * (goal ? .68 : 1) } } prog = best }
  const was = prog; if (prog < 1) { prog = Math.min(1, prog + dt / DUR[way]); pos = (way ? drop : lift)(prog) } else pos = way
  if (way && was < .68 && prog >= .68) hit = t
  if (way && was < .30 && prog >= .30 && !wink) wink = { t, a: .10, b: .12, c: .2, d: 1 }
  return pos
}
function draw(ms) {
  const t = ms / 1e3, dt = Math.min(.05, t - last || .016); last = t; idle += dt
  if (idle > 2.5) to = [Math.sin(t * .43) * .5, Math.sin(t * .31 + 1) * .4]
  for (const k of [0, 1]) m[k] += (to[k] - m[k]) * (1 - Math.exp(-dt * 3.2))
  const p = visor(dt, t), h = t - hit, nod = h < 1.4 ? .0062 * Math.exp(-h * 6.5) * Math.sin(h * 17) : 0, flick = h < 1.8 ? .011 * Math.exp(-h * 3.2) * Math.sin(h * 11) : 0
  if (host && g) { size(); g.uniform1f(L.t, t); g.uniform1f(L.p, p); g.uniform1f(L.b, p > .97 ? 0 : lid(t)); g.uniform1f(L.g, .20 * Math.max(0, way ? (h < 0 || h > 5 ? (prog < .68 ? 1 : 0) : Math.exp(-h * 4.2)) : prog < 1 ? 1 : 0)); g.uniform1f(L.j, nod); g.uniform1f(L.f, flick); g.uniform2f(L.m, m[0], m[1]); g.drawArrays(g.TRIANGLES, 0, 3) }
  for (const f of movers) f(t, m)
}
const loop = (ms) => { raf = 0; if (document.hidden || !seen) return; draw(ms); raf = requestAnimationFrame(loop) }
const wake = () => { if (!raf && (host || movers.length)) raf = requestAnimationFrame(loop) }
const io = new IntersectionObserver((E) => { seen = E.at(-1).isIntersecting; wake() })
addEventListener('pointermove', (e) => { if (e.pointerType === 'touch' || S.calm) return; idle = 0; to = [e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1] }, { passive: true }); document.addEventListener('visibilitychange', wake)

export function alive(box, extra = []) {
  if (!box) return () => {}
  let dead = false; movers = extra; seen = true
  const put = () => { if (dead || !g) return; host = box; box.append(cv); size(); way = pos = S.priv ? 1 : 0; prog = 1; draw(performance.now()); box.classList.add('gl') }
  if (g && L.t) put(); else (ready ||= init()).then(put).catch((e) => { ready = Promise.reject(e); ready.catch(() => {}); e && console.warn('Paramis artwork falls back to still images.', e.message || '') })
  io.disconnect(); io.observe(box.closest('section, .vault') || box); wake()
  return () => { dead = true; if (host === box) host = null; movers = [] }
}
