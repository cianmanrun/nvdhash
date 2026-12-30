import { THREE, COMMON, load, make, rig, run, clamp, ss, hash } from './engine.js'
const SKY = `
vec3 sky(vec3 d){ float h=d.y, az=atan(d.x,-d.z); float side=.5-.5*sin(az+.35); vec3 lo=mix(vec3(.62,.27,.26),vec3(1.05,.48,.24),side), mid=mix(vec3(.34,.21,.36),vec3(.62,.32,.36),side), hi=vec3(.065,.085,.23); float k=max(h,0.); vec3 c=mix(mix(lo,mid,smoothstep(.0,.19,k)),hi,smoothstep(.12,.72,k));
 vec2 m=vec2(az*cos(h),asin(clamp(h,-1.,1.))-.165); float r=length(m); vec2 mg=floor(m*46.)/46.; float mk=h21(floor(m*46.)); vec3 mc=mix(vec3(1.18,.80,.60),vec3(1.0,.56,.46),smoothstep(.2,-.24,m.y)); mc*=.93+.07*step(.5,mk)-.10*step(.72,h21(floor(m*15.)))*step(length(floor(m*15.)/15.),.2); c=mix(c,mc,smoothstep(.2385,.2365,r)); c+=vec3(.35,.16,.10)*exp(-max(0.,r-.237)*9.)*.5;
 vec2 q=vec2(az*9.+uT*.006,h*46.); float cl=0.; for(int i=0;i<2;i++){ vec2 g=floor(q*vec2(3.,1.)+float(i)*31.); float n=h21(vec2(floor(g.x/5.),g.y))*.6+h21(vec2(floor(g.x/2.),g.y+7.))*.3+h21(g)*.1; cl=max(cl,step(.66+.10*abs(g.y-6.-float(i)*3.)*.2,n)*step(1.,g.y)*step(g.y,9.)); q=q*1.0+vec2(4.7,-3.); } c=mix(c,mix(vec3(.98,.55,.42),vec3(.50,.30,.42),smoothstep(.05,.22,h)),cl*.55*smoothstep(.01,.05,h));
 vec2 s=vec2(az,h)*120., si=floor(s), sf=fract(s)-.5; float z=h21(si); c+=vec3(.9,.9,1.)*step(.988,z)*step(max(abs(sf.x),abs(sf.y)),.14)*smoothstep(.34,.6,h)*(.6+.4*sin(uT*(1.+z*3.)+z*50.)); return c; }
vec3 fogCol(vec3 d){ return sky(normalize(vec3(d.x,max(d.y,.015),d.z)))*vec3(.92,.94,1.); }
float airD(vec3 p){ return 1.; }`
export async function start(canvas, options) {
  const { signal, lines } = options
  const full = () => load(new URL('./world.bin?v=d329a3f6',import.meta.url), signal)
  let preview = true
  const w = await load(new URL('./dawn-1f9f5e994a47.bin',import.meta.url),signal,true).catch(e=>{
    if(signal.aborted) throw e
    preview=false
    return full()
  })
  const M = w.marks, [CX, CY, HZ] = M.C, SEA = M.SEA
  if (signal.aborted) return
  const E = make(canvas, w, { signal, sky: SKY, gcol: [0.55, 1, 0.8], fogK: 0.0007, air: 0.0022, exposure: 0.98, bloom: 0.13, bloomAt: 1.5, vig: 0.3, sat: 1.1, far: 5000, near: 2, mirror: SEA, actors: 2600,
    build: 'vec3 build(vec3 p, vec3 c, vec2 h){ return p; }' })
  signal.addEventListener('abort', () => {
    E.R.setAnimationLoop(null)
    E.scene.traverse(m => { m.geometry?.dispose(); m.material?.dispose() })
    E.U.uTx?.value.dispose()
    E.R.dispose()
    E.R.forceContextLoss()
  }, {once:true})
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000).rotateX(-Math.PI / 2), E.raw(`precision highp float; in vec3 position; uniform mat4 viewMatrix, projectionMatrix; out vec3 vW; void main(){ vW=position+vec3(150.,${SEA}.,-400.); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`, `precision highp float; precision highp int; in vec3 vW; out vec4 o; uniform highp sampler2D uRef; uniform vec2 uRes; ${COMMON}
   void main(){ if(uClip>-1e3) discard; vec3 V=uEye-vW; float l=length(V); V/=l; vec2 g=floor(vW.xz/2.)*2.; float fade=exp(-l*.0016); float a=sin(g.x*.11+uT*.9+sin(g.y*.07+uT*.4)*2.)+sin(g.y*.19-uT*1.1+g.x*.05), b=h21(g+floor(uT*2.5))-.5; vec2 off=vec2(a*.0016+b*.002,(a*.006+b*.010))*fade; vec3 r=texture(uRef,gl_FragCoord.xy/uRes+off).rgb; float f=.10+.90*pow(1.-clamp(V.y,0.,1.),4.); vec3 deep=vec3(.030,.085,.125); vec4 L=volAt(vec3(vW.x,vW.y+4.,vW.z)); float inb=step(0.,vW.x)*step(vW.x,uDim.x)*step(0.,vW.z)*step(vW.z,uDim.z); deep+=(L.rgb+uGcol*L.a*uExpG)*vec3(.05,.10,.11)*inb; vec3 c=mix(deep,r*vec3(.86,.92,.98),clamp(f+.05*a*fade,0.,1.)); c+=vec3(.9,.55,.42)*step(1.72,a+b*.7)*.16*fade; o=vec4(fogged(c*uDark,vW),1.); }`)); sea.frustumCulled = false; E.scene.add(sea)
  // 标题立在脑袋后面的天上，会被脑袋和塔吊挡住
  await document.fonts.load('700 100px Unb'); if(signal.aborted) return; const tx = document.createElement('canvas'), tt = new THREE.CanvasTexture(tx); tt.colorSpace = THREE.NoColorSpace; tt.generateMipmaps = true; tt.minFilter = THREE.LinearMipmapLinearFilter; tt.anisotropy = 8; E.U.uTx = { value: tt }; E.U.uTa = { value: 1 }
  const title = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, uniforms: { uTx: E.U.uTx, uTa: E.U.uTa, uClip: E.U.uClip }, vertexShader: 'precision highp float; in vec3 position; in vec2 uv; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec2 q; void main(){ q=uv; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }', fragmentShader: 'precision highp float; in vec2 q; out vec4 o; uniform sampler2D uTx; uniform float uTa; void main(){ float a=texture(uTx,q).a*uTa; if(a<.004) discard; o=vec4(1.55,1.38,1.12,a); }' })); title.frustumCulled = false; title.renderOrder = 1; E.scene.add(title)
  let asp = 0; const lay = () => { const a = E.aspect; if (Math.abs(a - asp) < 0.004) return; asp = a; const tall = a < .92, L = lines(tall), fs = 260, lh = 0.98, g = tx.getContext('2d'); g.font = `700 ${fs}px Unb`; g.letterSpacing = '-10px'; const W = Math.max(...L.map((s) => g.measureText(s).width)) + 40; tx.width = Math.ceil(W); tx.height = Math.ceil(fs * lh * L.length + fs * 0.35); g.font = `700 ${fs}px Unb`; g.letterSpacing = '-10px'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; L.forEach((s, i) => g.fillText(s, tx.width / 2, fs * 0.86 + i * fs * lh)); tt.dispose(); tt.needsUpdate = true
    const s = stops[0], v = tall ? s.tall : s.wide, z = -30, D = v.e[2] - z, f = Math.tan((v.f * Math.PI) / 360), vis = 2 * D * f * a, W3 = tall ? Math.min(vis * 0.87, 2 * D * f * .565) : Math.min(vis * 0.66, 2 * D * f * 1.10), H3 = (W3 * tx.height) / tx.width, pitch = Math.atan2(v.t[1] - v.e[1], v.e[2] - v.t[2]), topY = v.e[1] + D * Math.tan(pitch + Math.atan(f * (tall ? 0.78 : 0.79))); title.scale.set(W3, H3, 1); title.position.set(CX, topY - H3 / 2, z); title.updateMatrixWorld() }
  const S = (p, e, t, f, te, tt, tf) => ({ p, wide: { e, t, f }, tall: { e: te, t: tt, f: tf } })
  const stops = [S(0, [CX, 30, 446], [CX, 111, 112], 44, [CX, 32, 520], [CX, 120, 112], 54), S(0.2, [139, 24, 268], [156, 78, 140], 56, [146, 24, 276], [152, 90, 140], 70), S(0.4, [268, 104, 236], [186, 88, 116], 45, [262, 108, 262], [190, 92, 116], 56), S(0.6, [196, 80, 214], [167, 78, 158], 46, [186, 80, 222], [172, 82, 158], 54), S(0.7, [173, 80, 172], [172, 80, 130], 52, [173, 80, 172], [172, 80, 130], 60), S(0.79, [176, 98, 148], [147, 74, 98], 64, [160, 92, 146], [150, 74, 96], 76), S(1, [136, 62, 149], [152, 80, 104], 58, [140, 60, 149], [151, 80, 104], 70)]
  const r = rig(E, stops, {progress:options.progress,signal,sway:0.021, minY: SEA + 5 })
  const paint = options.onFrame
  options.onFrame = (p,n) => {
    paint(p,n)
    if(n!==1 || !preview) return
    // Let the first interactive frame reach the compositor before streaming detail.
    const refine = async (tries=0) => {
      if (signal.aborted) return
      try {
        const detail = await full()
        if (signal.aborted) return
        E.refine(detail)
        E.invalidate()
      } catch(e) {
        if (!signal.aborted && tries < 2) setTimeout(()=>refine(tries+1),2000*(tries+1))
      }
    }
    setTimeout(refine,200)
  }
  run(E, r, (p, t) => { const A = E.actor; lay(); E.U.uTa.value = 1 - ss(0.03, 0.1, p); title.visible = p < 0.1; E.P.uFlash.value.set(0.72, 1, 0.88, .38 * ss(0.655, 0.735, p) * (1 - ss(0.735, 0.785, p))); E.P.uFogA.value = p > 0.735 ? 0.0011 : 0.0017
    M.bots.forEach(([x, y, z, role, o], i) => { const T = t + i * 1.37, k = { c: o.c, t: T, seed: i }; let X = x, yaw = o.yaw || 0
      if (role === 'walk' || role === 'carry') { const L = o.span, v = (T * 4 + i * 7) % (L * 2 + 6), a = v < L ? v : v < L + 3 ? L : v < L * 2 + 3 ? L * 2 + 3 - v : 0; X = x - L / 2 + a; yaw = v < L + 1.5 ? 1.25 : -1.25; k.walk = v < L || (v > L + 3 && v < L * 2 + 3); if (role === 'carry') k.arm = 1.35 }
      if (role === 'fix') { k.arm = 1.5 + Math.sin(T * 5) * 0.5; k.arm2 = 0.4 } else if (role === 'wipe') { k.arm = 2.2 + Math.sin(T * 3) * 0.5; k.arm2 = 1.2 } else if (role === 'gaze') k.arm2 = 1.2 + Math.sin(T) * 0.3
      A.at(X, y, z, yaw, o.s || 1); A.bot(k); if (role === 'carry') A.box(0, 4.2, 3, 2.8, 2.8, 2.8, ['#ece2cf', '#e0a23c', '#2f9c8c'][i % 3]); if (role === 'wipe') A.box(-1.75, 6.5 + Math.cos(T * 3) * 1.6, 3.6, 2.4, 1.4, 0.8, '#ffffff')
      if (role === 'fix' && Math.sin(T * 5) > 0.72) for (let q = 0; q < 5; q++) { const a = hash(i, q, Math.floor(T * 14)); A.box(-2.4 + a * 3, 4 + hash(q, i, Math.floor(T * 14)) * 3, 3.2 + a * 2, 0.35, 0.35, 0.35, '#ffd9a0', '#ffc46a', 5) } })
    // 塔吊吊着外壳
    M.cr.forEach(([x, y, z], i) => { const s = Math.sin(t * 0.35 + i * 2), X = x + s * 13, d = 40 + Math.sin(t * 0.23 + i) * 10, a = Math.sin(t * 1.1 + i) * 0.04; A.at(X, y, z); A.box(0, -1, 0, 5, 2, 5, '#4a555b').box(-1, -d / 2, 0, 0.35, d, 0.35, '#2a2a33').box(1, -d / 2, 0, 0.35, d, 0.35, '#2a2a33').box(0, -d, 0, 3, 2, 3, '#efb03a'); A.at(X, y - d - 9, z, 0.35 + a * 4); A.box(0, 0, 0, i ? 9 : 15, i ? 9 : 14, i ? 9 : 5, i ? '#cf4a30' : '#ece2cf').box(-3, 8, 0, 0.3, 4, 0.3, '#2a2a33').box(3, 8, 0, 0.3, 4, 0.3, '#2a2a33') })
    // 等着拼上去的外壳板
    for (let q = 0; q < 26; q++) { const c = (t * 0.03 + q / 26) % 1, e = 1 - ss(0.75, 1, c), a = hash(q, 1) * 1.2 - 0.1, b = hash(q, 2) * 1.3 + 0.1, rr = 60 + e * (14 + hash(q, 3) * 46), x = CX + Math.cos(b) * Math.cos(a) * rr * 0.98 + 6, y = CY + Math.sin(b) * rr * 0.9, z = HZ + Math.sin(a) * Math.cos(b) * rr * 0.8; const s = (3 + hash(q, 5) * 5) * ss(0, 0.08, c) * (1 - ss(0.94, 1, c)); A.at(x, y, z, e * (t * 0.35 + q), 1, e * (t * 0.25 + q)); A.box(0, 0, 0, s, s, s * 0.45, q % 5 === 0 ? '#c0553a' : '#ece2cf') }
    // 小船
    for (let q = 0; q < 3; q++) { const bx = [38, 262, 214][q], bz = [262, 246, 292][q], y = SEA + 0.6 + Math.sin(t * 0.9 + q * 2) * 0.5, yaw = [0.5, -0.7, 2.2][q] + Math.sin(t * 0.2 + q) * 0.1; A.at(bx + Math.sin(t * 0.05 + q) * 8, y, bz, yaw); A.box(0, 0.8, 0, 7, 2.6, 14, ['#c4513a', '#2f7d86', '#e0a23c'][q]).box(0, 0.8, 8, 4.4, 2.2, 3, ['#c4513a', '#2f7d86', '#e0a23c'][q]).box(0, 2.2, 0, 6, 0.4, 12.4, '#b57f4e').box(0, 11, 1, 0.6, 18, 0.6, '#8f5f3a').box(0, 12, -3, 0.4, 12, 7.4, '#f4e6cc').box(0, 4.4, 7, 1.4, 1.4, 1.4, '#ffe2b0', '#ffb050', 3); A.bot({ t: t + q, c: '#ece2cf', seed: q, shadow: false }) }
    // 海鸟
    for (let q = 0; q < 9; q++) { const a = t * 0.12 + q * 0.7, R = 120 + (q % 3) * 26, f = Math.sin(t * 6 + q * 2) * 0.5; A.at(CX + Math.cos(a) * R, 128 + (q % 4) * 13 + Math.sin(t * 0.5 + q) * 4, HZ + 40 + Math.sin(a) * 60, -a); A.box(0, 0, 0, 0.9, 0.8, 3, '#fff4e4').box(-1.8, 0.4 + f, 0, 3, 0.25, 1.3, '#fff4e4', 0, 0, 0, 0, -f * 0.7).box(1.8, 0.4 + f, 0, 3, 0.25, 1.3, '#fff4e4', 0, 0, 0, 0, f * 0.7) }
    // 脑袋里绕着大脑转的方块
    if (p > 0.6) for (let q = 0; q < 40; q++) { const a = q * 2.4 + t * 0.3, R = 19 + (q % 5) * 3; A.at(CX + Math.cos(a) * R, CY + Math.sin(q * 1.7 + t * 0.5) * 16, HZ - 4 + Math.sin(a) * R, a, 1, t * 0.4 + q); const z = 0.9 + (q % 4) * 0.45; A.box(0, 0, 0, z, z, z, '#ece2cf', '#4dffb0', q % 3 === 0 ? 2.4 : 0.2) }
    E.U.uExpG.value = 0.9 + 0.1 * Math.sin(t * 1.4) + 0.2 * ss(0.2, 0.6, p);
  }, options)
}
