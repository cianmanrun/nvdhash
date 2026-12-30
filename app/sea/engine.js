// 方块世界的显示部分：读 world.bin，画方块、倒影、空气里的光、会动的小东西，再做收尾
import * as THREE from './three.module.js'
const V3 = THREE.Vector3, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), ss = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x) }
export { THREE, clamp, ss }
const H = (x, y = 0, z = 0) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1440662683); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296 }
export const hash = H
// —— 贴图：每张 64×64，x 是明暗（128=原色），y 是发光遮罩 ——
const GL = ['0111010001100111010110001011100', '1000110001111111000110001100010', '1111100001000100010001000011111', '0010001110101010010000100001000', '1111110001100011000110001111111', '0111000100001000010000100011111', '1010110101101011111100100001000', '1111100100001000010011111000010', '1000101010001000101010001100010', '0010001010100010101000100000000', '1111000010011100001000001111110', '0100011110010000100001001001100', '1101111011000001101111011000000', '0001000100111110010001000100000', '1010101010101011010110101101010', '0111010001000010001000000001000']
const T = {
  flat: () => [128, 0], grain: (x, y) => [116 + H(x >> 2, y >> 2, 1) * 24, 0],
  stone: (x, y) => { const a = H(x >> 2, y >> 2, 2), b = H(x >> 4, y >> 4, 3); return [96 + a * 34 + b * 26 - (H(x >> 2, y >> 3, 4) > 0.9 ? 26 : 0), 0] },
  soil: (x, y) => [92 + H(x >> 2, y >> 2, 5) * 60, 0],
  grass: (x, y) => [98 + H(x >> 2, y >> 2, 6) * 62, 0], leaf: (x, y) => { const a = H(x >> 3, y >> 3, 7); return [80 + a * 84, 0] },
  plank: (x, y) => { const r = y >> 4, e = (y & 15) < 2, j = ((x + r * 23) & 63) < 2; return [e || j ? 78 : 112 + H(x >> 4, r, 8) * 14 + H(x >> 2, y >> 1, 9) * 16, 0] },
  brick: (x, y) => { const r = y >> 3, u = (x + (r & 1) * 8) & 15; return [(y & 7) < 1 || u < 1 ? 74 : 108 + H((x + (r & 1) * 8) >> 4, r, 10) * 40, 0] },
  tile: (x, y) => [(x & 31) < 2 || (y & 31) < 2 ? 82 : 118 + H(x >> 5, y >> 5, 11) * 16 + H(x >> 1, y >> 1, 12) * 4, 0],
  panel: (x, y) => { const X = x & 63, Y = y & 63, e = Math.min(X, Y, 63 - X, 63 - Y); if (e < 2) return [66, 0]; if (e < 4) return [X < 32 || Y > 32 ? 152 : 104, 0]; const r = (Math.abs(X - 8) < 2 || Math.abs(X - 55) < 2) && (Math.abs(Y - 8) < 2 || Math.abs(Y - 55) < 2); return [r ? 168 : 122 + H(X >> 3, Y >> 4, 13) * 8, 0] },
  plate: (x, y) => { const q = H(x >> 5, y >> 5, 14), X = x & 31, Y = y & 31, e = Math.min(X, Y); if (e < 1) return [70, 0]; if (q > 0.7 && X > 6 && X < 26 && Y > 6 && Y < 26) return [(Y & 3) < 2 ? 78 : 138, 0]; return [112 + q * 28 + (e < 3 ? 18 : 0), 0] },
  vent: (x, y) => [(y & 7) < 3 ? 60 : (y & 7) < 4 ? 160 : 118, 0],
  rib: (x, y) => [(x & 15) < 3 ? 70 : (x & 15) < 5 ? 158 : 118, 0],
  rack: (x, y) => { const r = y >> 3, Y = y & 7, X = x & 31; if (X < 2) return [52, 0]; if (Y < 1) return [50, 0]; if (X > 4 && X < 21 && Y > 1 && Y < 7) return [(X & 3) < 1 ? 74 : 104, 0]; const q = H(x >> 5, r, 15); if (X > 22 && X < 25 && Y > 2 && Y < 6) return [120, q > 0.25 ? 255 : 0]; if (X > 26 && X < 29 && Y > 2 && Y < 6) return [120, q > 0.6 ? 170 : 0]; return [92, 0] },
  circuit: (x, y) => { const cx = x >> 3, cy = y >> 3, X = x & 7, Y = y & 7, q = H(cx, cy, 16); const on = q < 0.38 ? Math.abs(X - 3.5) < 1 : q < 0.76 ? Math.abs(Y - 3.5) < 1 : q < 0.9 ? Math.max(Math.abs(X - 3.5), Math.abs(Y - 3.5)) < 2.6 : false; return [on ? 150 : 104 + H(x >> 2, y >> 2, 17) * 14, on ? 255 : 0] },
  screen: (x, y) => { const X = x & 63, Y = y & 63; if (Math.min(X, Y, 63 - X, 63 - Y) < 4) return [60, 0]; const r = Y >> 2; return [40, (r & 1) && X < 10 + H(r, 1, 18) * 50 && H(X >> 2, r, 19) > 0.25 ? 255 : 34] },
  window: (x, y) => { const X = x & 31, Y = y & 31; return X < 2 || Y < 2 || Math.abs(X - 16) < 1 ? [50, 0] : [140, 200 + H(x >> 3, y >> 3, 20) * 55] },
  glyph: (x, y) => { const g = GL[Math.floor(H(x >> 3, y >> 3, 21) * 16)], X = x & 7, Y = y & 7; return [70, X > 0 && X < 6 && Y > 0 && Y < 7 && g[(6 - Y) * 5 + X - 1] === '1' ? 255 : 0] },
  glow: () => [170, 255], lines: (x, y) => [118, (y & 31) > 13 && (y & 31) < 18 ? 255 : 0],
  ore: (x, y) => { const a = H(x >> 3, y >> 3, 22); return [90 + H(x >> 2, y >> 2, 23) * 40, a > 0.82 ? 255 : 0] },
  cloth: (x, y) => [((x >> 3) & 1) ? 150 : 104, 0], cable: (x, y) => [(x & 15) < 4 ? 70 : 126, 0],
}
const NAMES = Object.keys(T)
function tileArray() { const n = NAMES.length, d = new Uint8Array(64 * 64 * 4 * n); NAMES.forEach((k, l) => { for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const [a, b] = T[k](x, y), i = (l * 4096 + y * 64 + x) * 4; d[i] = a; d[i + 1] = b; d[i + 3] = 255 } }); const t = new THREE.DataArrayTexture(d, 64, 64, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t }

const VERT = `precision highp float; precision highp int;
in vec3 position; in vec4 aP; in vec4 aM; in vec4 L0; in vec4 L1; in vec4 L2; in vec4 L3;
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uEye; uniform float uT; uniform vec3 uDim;
out vec3 vW; out vec2 vUv; flat out vec4 l0; flat out vec4 l1; flat out vec4 l2; flat out vec4 l3; flat out ivec4 vI; flat out vec2 vH; flat out vec3 vN; flat out float vB;
BUILDFN
void main(){ int f=int(aP.w+.5), d=f&7; vec2 c=position.xy; vec3 p=aP.xyz, n;
 if(d<2){ p+=vec3(d==0?1.:0.,c.y,c.x); n=vec3(d==0?1.:-1.,0,0);} else if(d<4){ p+=vec3(c.x,d==2?1.:0.,c.y); n=vec3(0,d==2?1.:-1.,0);} else { p+=vec3(c.x,c.y,d==4?1.:0.); n=vec3(0,0,d==4?1.:-1.);}
 vB=0.; vec3 q=build(p,aP.xyz+.5,aM.yz/255.);
 vW=q; vN=n; vUv=c; l0=L0;l1=L1;l2=L2;l3=L3; vI=ivec4(int(aM.x+.5),f>>3,d,0); vH=aM.yz/255.;
 if(dot(n,uEye-q)<-.6) { gl_Position=vec4(2.,2.,2.,1.); return; }
 gl_Position=projectionMatrix*viewMatrix*vec4(q,1.); }`
export const COMMON = `
uniform highp sampler2DArray uTile; uniform highp sampler2D uMat; uniform highp sampler3D uVol; uniform vec3 uDim; uniform float uT, uLmax, uExpG, uFogK, uClip, uPx, uFogH, uFogY, uFogS; uniform vec3 uEye; uniform vec3 uGcol; uniform float uDark;
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec4 volAt(vec3 p){ vec4 v=texture(uVol,p/uDim); return v*v*uLmax; }
SKYFN
vec3 fogged(vec3 c, vec3 w){ vec3 d=w-uEye; float l=length(d); d/=l; float k=uFogK*max(0.,1.-uFogS/l); if(uFogH>0.){ float a=uEye.y-uFogY, b=w.y-uFogY; float m=abs(d.y)<1e-3? exp(-a/uFogH) : (exp(-a/uFogH)-exp(-b/uFogH))*uFogH/(d.y*l); k*=clamp(m,0.,6.); } float t=exp(-pow(l*k,1.25)); return mix(fogCol(d),c,t); }
`
const FRAG = `precision highp float; precision highp int;
in vec3 vW; in vec2 vUv; flat in vec4 l0; flat in vec4 l1; flat in vec4 l2; flat in vec4 l3; flat in ivec4 vI; flat in vec2 vH; flat in vec3 vN; flat in float vB;
out vec4 o; uniform highp sampler2D uRef; uniform vec2 uRes; uniform float uRefOn;
${COMMON}
MATFN
void main(){ if(uClip>-1e3 && vW.y<uClip) discard;
 vec4 m0=texelFetch(uMat,ivec2(vI.x,0),0), m1=texelFetch(uMat,ivec2(vI.x,1),0), m2=texelFetch(uMat,ivec2(vI.x,2),0); int kind=int(m2.w+.5), d=vI.z;
 vec3 tp=vW-vN*.01; vec2 uv=(d<2?vec2(d==0?-tp.z:tp.z,tp.y):d<4?tp.xz:vec2(d==4?tp.x:-tp.x,tp.y))/m2.y; if(vB>0.) uv=(vUv+vH*8.)/m2.y;
 if(kind==1) uv.y-=0.; vec4 t=texture(uTile,vec3(uv,m2.x));
 vec4 L=mix(mix(l0,l1,vUv.x),mix(l2,l3,vUv.x),vUv.y); L=L*L*uLmax; vec3 light=L.rgb+uGcol*L.a*uExpG;
 float vr=1.+(vH.x-.5)*2.*m2.z; vec3 alb=m0.rgb*(t.x*2.)*vr; alb*=1.+(vH.y-.5)*vec3(.10,0.,-.10)*m2.z*4.; albfn(alb,vW,vI.x);
 float px=length(fwidth(vUv)); int e=vI.y; vec2 w=vec2(max(.07,px*.7)); float r=0.; if((e&1)!=0) r=max(r,1.-smoothstep(0.,w.x,vUv.x)); if((e&2)!=0) r=max(r,1.-smoothstep(0.,w.x,1.-vUv.x)); if((e&4)!=0) r=max(r,1.-smoothstep(0.,w.y,vUv.y)); if((e&8)!=0) r=max(r,1.-smoothstep(0.,w.y,1.-vUv.y));
 vec2 g=min(vUv,1.-vUv); float gr=1.-smoothstep(0.,max(.035,px*.6),min(g.x,g.y)); float far=smoothstep(.5,.12,px);
 vec3 c=alb*light*(1.-gr*.22*far); c+=(alb*.7+.03)*light*r*.75*mix(.35,1.,far);
 vec3 V=normalize(uEye-vW); float fr=pow(1.-clamp(dot(V,vN),0.,1.),4.);
 if(m0.w>0.){ vec3 R=reflect(-V,vN); vec4 s=volAt(vW+vN*1.5+R*5.)*.6+volAt(vW+vN*1.5+R*14.)*.4; c+=(s.rgb+uGcol*s.a*uExpG)*m0.w*mix(.35,1.6,fr)*(t.x*1.6); }
 float em=t.y; vec3 E=m1.rgb*m1.w; if(m1.w>=0.) { float gk=m2.w>99.?1.:1.; }
 if(kind==1){ vec2 cell=floor(uv*8.); float col=h21(vec2(cell.x,floor(dot(vN,vec3(3.,5.,7.)))+floor(vW.x*abs(vN.x)+vW.z*abs(vN.z)))); float sp=mix(3.,9.,col), len=mix(18.,46.,fract(col*7.3)); float ph=fract((cell.y+uT*sp)/len+col*13.); float sw=h21(cell+floor(uT*(1.+col*3.)+col*9.)); em=t.y*(pow(ph,5.)*1.4+.10)*step(.28,col)*mix(.6,1.,sw); c+=vec3(1.)*t.y*smoothstep(.97,1.,ph)*step(.28,col)*m1.w*.5; }
 else if(kind==2){ vec2 cell=floor(uv*8.); float q=h21(cell+float(vI.x)); em*=mix(.25,1.,step(.35,fract(q*9.+uT*mix(.2,1.6,fract(q*31.))))); }
 float hidden=0.; c+=E*em*mix(1.,uExpG,step(.5,texelFetch(uMat,ivec2(vI.x,3),0).x));
 if(kind==3||kind==4){ if(uRefOn>.5){ vec2 q=gl_FragCoord.xy/uRes; float n1=h21(floor(vW.xz*4.)), n2=sin(vW.x*.7+uT*1.3)+sin(vW.z*1.1-uT*1.1+vW.x*.3); vec2 off=kind==4?vec2(n2*.0022,(n2*.5+sin(vW.z*2.7+uT*2.))*.006):vec2((n1-.5)*.004,(n1-.5)*.02); float puddle=kind==4?1.:smoothstep(.35,.62,h21(floor(vW.xz/7.))*.35+.5*(.5+.5*sin(vW.x*.13+1.7*sin(vW.z*.07)))+.25*n1); vec3 rf=texture(uRef,q+off).rgb; float k=mix(kind==4?.28:.12,1.,pow(1.-clamp(V.y,0.,1.),kind==4?3.:2.))*mix(.35,1.,puddle)*m0.w; c=mix(c,rf,clamp(k,0.,.92)); } }
 matfn(c,vW,vN,vI.x,uv,light);
 o=vec4(fogged(c*uDark,vW),1.); }`
// 会动的小盒子
const AV = `precision highp float; in vec3 position; in vec3 normal; in mat4 iM; in vec4 iC; in vec4 iE; uniform mat4 viewMatrix, projectionMatrix; out vec3 vW, vN; out vec2 q; flat out vec4 c, e; void main(){ vec4 w=iM*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(iM)*normal); c=iC; e=iE; vec3 a=abs(normal); q=a.x>.5?position.zy:a.y>.5?position.xz:position.xy; gl_Position=projectionMatrix*viewMatrix*w; }`
const AF = `precision highp float; in vec3 vW, vN; in vec2 q; flat in vec4 c, e; out vec4 o; ${COMMON}
void main(){ if(uClip>-1e3 && vW.y<uClip) discard; vec3 n=normalize(vN); if(c.a<0.){ o=vec4(0.,0.,0.,-c.a*(1.-smoothstep(.2,.5,length(q)))); return; } vec4 L=volAt(vW+n*2.2)*.75+volAt(vW+n*5.)*.35; float up=.82+.24*n.y+.08*n.x; vec3 light=(L.rgb+uGcol*L.a*uExpG)*up; vec2 g=.5-abs(q); float px=length(fwidth(q)); float r=1.-smoothstep(0.,max(.05,px*.8),min(g.x,g.y)); vec3 V=normalize(uEye-vW); float fr=pow(1.-clamp(dot(V,n),0.,1.),3.); vec3 k=c.rgb*light*(1.+r*.35)+light*fr*.12*c.a; o=vec4(fogged((k+e.rgb*e.a)*uDark,vW),1.); }`
const FS = `precision highp float; in vec3 position; out vec2 uv; void main(){ uv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`

export async function load(url, signal, preview = false) {
  const response = await fetch(url, { signal, cache:'force-cache', priority:preview ? 'high' : 'low' })
  if (!response.ok) throw Error('Scene unavailable')
  const buf = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const n = new DataView(buf).getUint32(0,true)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,n)))
  let o = n+4
  const { nf, vdim } = head, vn = vdim.reduce((a,b)=>a*b,4)
  if (buf.byteLength !== o + nf*(preview ? 13 : 28) + 2*vn) throw Error('Incomplete scene')
  function unpack(T,channels,stride=channels) {
    const count = nf*channels, length = count*T.BYTES_PER_ELEMENT
    const src = o%T.BYTES_PER_ELEMENT ? new T(buf.slice(o,o+length)) : new T(buf,o,count)
    o += length
    const dst = new T(nf*stride)
    for (let c=0;c<channels;c++) for(let i=0;i<nf;i++) dst[i*stride+c]=src[c*nf+i]
    return dst
  }
  const pos=unpack(Uint16Array,4), mv=unpack(Uint8Array,preview?1:4,4), lit=unpack(Uint8Array,preview?4:16,16)
  if (preview) {
    for (let i=0;i<nf;i++) {
      mv[4*i+1] = mv[4*i+2] = 128
      for (let k=4;k<16;k++) lit[16*i+k]=lit[16*i+k%4]
    }
  }
  return { ...head, pos, mv, lit, vol:new Uint8Array(buf,o,vn), fogv:new Uint8Array(buf,o+vn,vn) }
}

export function make(canvas, w, cfg) {
  const phone = matchMedia('(pointer: coarse)').matches || innerWidth < 700, Q = new URLSearchParams(location.search), low = Q.has('low') || (phone && !Q.has('high'))
  const R = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false }); R.autoClear = false; R.outputColorSpace = THREE.LinearSRGBColorSpace; R.toneMapping = THREE.NoToneMapping
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, cfg.near || 1, cfg.far || 2000), sky = cfg.sky, dim = new V3(...w.dims)
  const vt = (d) => { const t = new THREE.Data3DTexture(d, ...w.vdim); t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t }, vol = vt(w.vol), fogv = vt(w.fogv), vd = new V3(...w.vdim).multiplyScalar(w.vc)
  const md = new Float32Array(256 * 4 * 4); w.mats.forEach((m, i) => { if (!m) return; md.set([...m.c, m.sp], i * 4); md.set([...m.e, m.ei], (256 + i) * 4); md.set([Math.max(0, NAMES.indexOf(m.t)), m.s, m.vr, m.k], (512 + i) * 4); md.set([m.g, 0, 0, 0], (768 + i) * 4) }); const mt = new THREE.DataTexture(md, 256, 4, THREE.RGBAFormat, THREE.FloatType); mt.needsUpdate = true
  const U = { uTile: { value: tileArray() }, uMat: { value: mt }, uVol: { value: vol }, uDim: { value: vd }, uT: { value: 0 }, uLmax: { value: w.Lmax }, uExpG: { value: 1 }, uGcol: { value: new V3(...(cfg.gcol || [1, 1, 1])) }, uFogK: { value: cfg.fogK ?? 0.001 }, uFogH: { value: cfg.fogH || 0 }, uFogY: { value: cfg.fogY || 0 }, uFogS: { value: cfg.fogS || 0 }, uClip: { value: -1e4 }, uPx: { value: 1 }, uEye: { value: new V3() }, uRef: { value: null }, uRes: { value: new THREE.Vector2() }, uRefOn: { value: 0 }, uBuild: { value: new THREE.Vector4(0, 0, 0, 0) }, uDark: { value: 1 }, ...(cfg.uniforms || {}) }
  const decl = 'uniform vec4 uBuild;' + (cfg.decl || '') + '\n', skyfn = decl + sky, fix = (s) => s.replace('SKYFN', skyfn).replace('BUILDFN', decl + (cfg.build || 'vec3 build(vec3 p, vec3 c, vec2 h){ return p; }')).replace('MATFN', (cfg.alb || 'void albfn(inout vec3 a, vec3 w, int id){}') + '\n' + (cfg.mat || 'void matfn(inout vec3 c, vec3 w, vec3 n, int id, vec2 uv, vec3 light){}'))
  const raw = (v, f, o = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: fix(v), fragmentShader: fix(f), uniforms: U, ...o })
  const mat = raw(VERT, FRAG, { side: THREE.DoubleSide }), quad = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3), idx = new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1), grp = new THREE.Group(); scene.add(grp)
  for (const [a, n, x0, y0, z0, x1, y1, z1] of w.chunks) { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', quad); g.setIndex(idx); g.instanceCount = n; g.setAttribute('aP', new THREE.InstancedBufferAttribute(w.pos.subarray(a * 4, (a + n) * 4), 4)); g.setAttribute('aM', new THREE.InstancedBufferAttribute(w.mv.subarray(a * 4, (a + n) * 4), 4)); const ib = new THREE.InstancedInterleavedBuffer(w.lit.subarray(a * 16, (a + n) * 16), 16); for (let k = 0; k < 4; k++) g.setAttribute('L' + k, new THREE.InterleavedBufferAttribute(ib, 4, k * 4, true)); g.boundingSphere = new THREE.Sphere(new V3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + (cfg.buildPad || 0)); const m = new THREE.Mesh(g, mat); m.matrixAutoUpdate = false; grp.add(m) }
  // 小盒子
  const AN = cfg.actors || 3000, ag = new THREE.InstancedBufferGeometry(), bx = new THREE.BoxGeometry(1, 1, 1); ag.setAttribute('position', bx.attributes.position); ag.setAttribute('normal', bx.attributes.normal); ag.setIndex(bx.index)
  const am = new Float32Array(AN * 16), ac = new Float32Array(AN * 4), ae = new Float32Array(AN * 4), iM = new THREE.InstancedInterleavedBuffer(am, 16).setUsage(THREE.DynamicDrawUsage), iC = new THREE.InstancedBufferAttribute(ac, 4).setUsage(THREE.DynamicDrawUsage), iE = new THREE.InstancedBufferAttribute(ae, 4).setUsage(THREE.DynamicDrawUsage)
  { const m = new THREE.InstancedBufferAttribute(am, 16); m.setUsage(THREE.DynamicDrawUsage); ag.setAttribute('iM', m); ag.setAttribute('iC', iC); ag.setAttribute('iE', iE); ag.userData.m = m }
  const amesh = new THREE.Mesh(ag, raw(AV, AF, { transparent: true, premultipliedAlpha: false })); amesh.frustumCulled = false; amesh.renderOrder = 2; scene.add(amesh)
  let cnt = 0; const st = [1, 0, 0, 0, 0, 0, 1], cache = {}, col = (h) => { if (Array.isArray(h)) return h; if (cache[h]) return cache[h]; const c = new THREE.Color(h); return (cache[h] = [c.r, c.g, c.b]) }
  const actor = { at(x, y, z, yaw = 0, s = 1, tilt = 0) { st[0] = Math.cos(yaw) * s; st[1] = Math.sin(yaw) * s; st[2] = s; st[3] = x; st[4] = y; st[5] = z; st[6] = tilt; return actor },
    // 盒子中心、尺寸、颜色、发光色、强度、绕 x 轴摆角、摆动支点高度
    box(x, y, z, a, b, c, color, e, ei = 0, rx = 0, py = 0, rz = 0) { if (cnt >= AN) return actor; const [C, S, s, X, Y, Z, tl] = st, i = cnt++ * 16, cr = Math.cos(rx), sr = Math.sin(rx), dy = y - py, y1 = py + dy * cr - z * sr * 0, z1 = z + dy * sr, cz = Math.cos(rz), sz = Math.sin(rz)
      let ux = [cz * a, sz * a, 0], uy = [-sz * b * cr, cz * b * cr, b * sr], uz = [0, -c * sr, c * cr], q = [x, y1, z1]; if (tl) { const ct = Math.cos(tl), st_ = Math.sin(tl), f = (v) => [v[0], v[1] * ct - v[2] * st_, v[1] * st_ + v[2] * ct]; ux = f(ux); uy = f(uy); uz = f(uz); q = f(q) }
      const put = (k, v, w) => { am[i + k] = C * v[0] + S * v[2]; am[i + k + 1] = s * v[1]; am[i + k + 2] = -S * v[0] + C * v[2]; am[i + k + 3] = w }; put(0, ux, 0); put(4, uy, 0); put(8, uz, 0); put(12, q, 1); am[i + 12] += X; am[i + 13] += Y; am[i + 14] += Z
      const c1 = col(color), j = i / 4; ac[j] = c1[0]; ac[j + 1] = c1[1]; ac[j + 2] = c1[2]; ac[j + 3] = 1; const e1 = e ? col(e) : [0, 0, 0]; ae[j] = e1[0]; ae[j + 1] = e1[1]; ae[j + 2] = e1[2]; ae[j + 3] = ei; return actor },
    shadow(r, y = 0.06, k = 0.55) { actor.box(0, y, 0, r * 2, 0.02, r * 2, '#000000'); ac[(cnt - 1) * 4 + 3] = -k; return actor },
    // 方脑袋小机器人，高 8 格
    bot(o = {}) { const t = o.t || 0, wk = o.walk ? Math.sin(t * 7) * 0.7 : 0, bob = o.walk ? Math.abs(Math.cos(t * 7)) * 0.25 : Math.sin(t * 1.7) * 0.07, c = o.c || '#dfe6e2', d = o.d || '#2a3134', g = o.g || '#7dffc4', a = o.arm ?? 0; if (o.shadow !== false) actor.shadow(2.3)
      actor.box(-0.75, 1, 0, 1, 2, 1.1, d, 0, 0, wk, 2).box(0.75, 1, 0, 1, 2, 1.1, d, 0, 0, -wk, 2).box(0, 3.1 + bob, 0, 2.7, 2.4, 1.9, c).box(0, 3.2 + bob, 0.97, 0.9, 0.7, 0.1, d, g, 0.5).box(-1.75, 3.2 + bob, 0, 0.7, 2.1, 0.9, d, 0, 0, a ? -a : -wk * 0.8, 4.1 + bob).box(1.75, 3.2 + bob, 0, 0.7, 2.1, 0.9, d, 0, 0, a ? -(o.arm2 ?? a) : wk * 0.8, 4.1 + bob)
      const hy = 6 + bob; actor.box(0, hy, 0, 3.9, 3.1, 3.3, c).box(0, hy, 1.66, 3.2, 2.2, 0.16, '#0c1213'); const bl = Math.sin(t * 0.9 + (o.seed || 0)) > 0.985 ? 0.15 : 1; actor.box(-0.72, hy + 0.05, 1.77, 0.62, 0.95 * bl, 0.08, g, g, o.ei ?? 2.2).box(0.72, hy + 0.05, 1.77, 0.62, 0.95 * bl, 0.08, g, g, o.ei ?? 2.2); if (o.ant !== false) actor.box(1.1, hy + 2.1, 0, 0.25, 1.2, 0.25, d).box(1.1, hy + 2.8, 0, 0.55, 0.55, 0.55, g, g, 1.6); return actor } }
  // 天空、合成
  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); const fsS = new THREE.Scene(), fsM = new THREE.Mesh(tri); fsM.frustumCulled = false; fsS.add(fsM); const fc = new THREE.Camera()
  const P = { iVP: { value: new THREE.Matrix4() }, tA: { value: null }, tB: { value: null }, tC: { value: null }, tD: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 0 }, uFogV: { value: fogv }, uFmax: { value: w.fmax }, uFogA: { value: cfg.air ?? 0.01 }, uSteps: { value: low ? 10 : Q.has('high') ? 26 : 16 }, uAR: { value: 1 }, uExp: { value: cfg.exposure || 1 }, uBloom: { value: cfg.bloom ?? 0.5 }, uVig: { value: cfg.vig ?? 0.35 }, uSat: { value: cfg.sat ?? 1.05 }, uLift: { value: new V3(...(cfg.lift || [0, 0, 0])) }, uGain: { value: new V3(...(cfg.gain || [1, 1, 1])) }, uFade: { value: 1 }, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) } }
  const fsMat = (f, o) => { const u = { ...U, ...P }; return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FS, fragmentShader: `precision highp float; precision highp int; in vec2 uv; out vec4 o; uniform mat4 iVP; uniform highp sampler2D tA,tB,tC,tD; uniform vec2 px; uniform float k,uFmax,uFogA,uAR,uExp,uBloom,uVig,uSat,uFade; uniform int uSteps; uniform highp sampler3D uFogV; uniform vec3 uLift,uGain; uniform vec4 uFlash; ${fix(COMMON)} vec3 dirAt(vec2 q){ vec4 a=iVP*vec4(q*2.-1.,1.,1.); return normalize(a.xyz/a.w-uEye); } ${f}`, uniforms: u, depthTest: false, depthWrite: false, ...o }) }
  const M = { sky: fsMat('void main(){ o=vec4(sky(dirAt(uv))*uDark,1.); }'),
    air: fsMat(`void main(){ float z=texture(tB,uv).x; vec4 a=iVP*vec4(uv*2.-1.,z*2.-1.,1.); vec3 w=a.xyz/a.w, d=w-uEye; float l=length(d); d/=l; if(z>=.99999) l=1e5; vec3 i=1./d, t0=-uEye*i, t1=(uDim-uEye)*i, mn=min(t0,t1), mx=max(t0,t1); float s=max(0.,max(mn.x,max(mn.y,mn.z))), e=min(l,min(mx.x,min(mx.y,mx.z))); vec3 c=vec3(0.); if(e>s){ float n=float(uSteps), h=(e-s)/n, j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); for(int q=0;q<uSteps;q++){ vec3 p=uEye+d*(s+h*(float(q)+j)); vec4 v=texture(uFogV,p/uDim); v*=v*uFmax; c+=(v.rgb+uGcol*v.a*uExpG)*h*airD(p); } } o=vec4(c*uFogA*uDark,1.); }`),
    blur: fsMat('void main(){ vec3 s=vec3(0.); float w=0.; for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ float g=exp(-float(x*x+y*y)*.28); s+=texture(tA,uv+vec2(x,y)*px).rgb*g; w+=g; } o=vec4(s/w,1.); }'),
    down: fsMat('void main(){ vec3 a=texture(tA,uv+px*vec2(-1,-1)).rgb+texture(tA,uv+px*vec2(1,-1)).rgb+texture(tA,uv+px*vec2(-1,1)).rgb+texture(tA,uv+px).rgb; vec3 b=texture(tA,uv).rgb; vec3 c=a*.2+b*.2; if(k>0.){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(k,k*2.2,l); c=min(c,vec3(14.)); } o=vec4(c,1.); }'),
    up: fsMat('void main(){ vec3 a=vec3(0.); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) a+=texture(tA,uv+vec2(x,y)*px).rgb*(x==0?2.:1.)*(y==0?2.:1.); o=vec4(a/16.*k,1.); }', { blending: THREE.AdditiveBlending, transparent: true }),
    out: fsMat(`vec3 aces(vec3 x){ mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777), b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081); return clamp(b*x,0.,1.); }
      void main(){ vec3 c=texture(tA,uv).rgb; vec3 n=texture(tA,uv+px*vec2(1,0)).rgb+texture(tA,uv-px*vec2(1,0)).rgb+texture(tA,uv+px*vec2(0,1)).rgb+texture(tA,uv-px*vec2(0,1)).rgb; vec3 sh=c+(c-n*.25)*.22; c=clamp(sh,min(c,n*.25)*.75,max(c,n*.25)*1.25); c+=texture(tC,uv).rgb; c+=texture(tD,uv).rgb*uBloom; vec2 q=(uv-.5)*vec2(min(uAR,1.6)/1.3,1.); c*=1.-uVig*smoothstep(.25,.95,length(q)); c=GRADE(c); c=pow(clamp(c,0.,1.),vec3(1./2.2)); c=mix(c,uFlash.rgb,uFlash.a); c+=(h21(gl_FragCoord.xy+fract(uT)*97.)-.5)*.012; o=vec4(c,1.); }`.replace('GRADE(c)', cfg.grade || '(c*=uExp, c=aces(c*1.25), c=max(vec3(0.),mix(vec3(dot(c,vec3(.25,.65,.1))),c,uSat)*uGain+uLift*(1.-c)))')) }
  const pass = (m, rt, u = {}) => { for (const k in u) P[k].value = u[k]; fsM.material = m; R.setRenderTarget(rt); R.render(fsS, fc) }
  const HF = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }; let rt, air1, air2, bl = [], ref, W = 0, Hh = 0, scale = 1
  const size = () => { W = canvas.clientWidth; Hh = canvas.clientHeight; const pr = Math.min(devicePixelRatio || 1, low ? 1.5 : 1.7, Math.sqrt((low ? 840000 : Q.has('high') ? 2650000 : 1900000) / (W*Hh))) * scale, a = Math.max(2, Math.round(W * pr)), b = Math.max(2, Math.round(Hh * pr)); if(rt && rt.width===a && rt.height===b){P.uAR.value=cam.aspect=W/Hh;return} R.setSize(a, b, false); for (const t of [rt, air1, air2, ref, ...bl]) t && t.dispose(); rt = new THREE.WebGLRenderTarget(a, b, { ...HF, depthBuffer: true, samples: !low && Q.has('high') ? 4 : 0 }); rt.depthTexture = new THREE.DepthTexture(a, b, THREE.UnsignedIntType); const q = low ? 5 : Q.has('high') ? 3 : 4; air1 = new THREE.WebGLRenderTarget(Math.ceil(a / q), Math.ceil(b / q), HF); air2 = air1.clone(); bl = []; for (let i = 1; i <= 6; i++) bl.push(new THREE.WebGLRenderTarget(Math.max(2, a >> i), Math.max(2, b >> i), HF)); if (cfg.mirror !== undefined) ref = new THREE.WebGLRenderTarget(a >> 1, b >> 1, { ...HF, depthBuffer: true }); P.uAR.value = W / Hh; cam.aspect = W / Hh }
  addEventListener('resize', size, {signal:cfg.signal}); size()
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true; U.uRef.value = blank; const mc = new THREE.PerspectiveCamera(), px = (t, k = 1) => new THREE.Vector2(k / t.width, k / t.height)
  const skyPass = (c, t) => { P.iVP.value.copy(c.projectionMatrix).multiply(c.matrixWorldInverse).invert(); pass(M.sky, t) }
  const E = { raw, R, scene, cam, U, P, actor, low, phone, size, get aspect() { return W / Hh }, get w() { return W }, get h() { return Hh }, world: w, setScale(s) { scale = s; size() },
    begin() { cnt = 0 },
    render(t) { U.uT.value = t; ag.instanceCount = cnt; ag.userData.m.clearUpdateRanges(); ag.userData.m.addUpdateRange(0, cnt * 16); iC.clearUpdateRanges(); iC.addUpdateRange(0, cnt * 4); iE.clearUpdateRanges(); iE.addUpdateRange(0, cnt * 4); ag.userData.m.needsUpdate = iC.needsUpdate = iE.needsUpdate = true; cam.updateProjectionMatrix(); cam.updateMatrixWorld()
      if (ref) { const y = cfg.mirror; U.uRefOn.value = 0; U.uRef.value = blank; U.uClip.value = y + 0.02; mc.copy(cam, false); mc.projectionMatrix.copy(cam.projectionMatrix); const F = new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 2 * y, 0, 0, 1, 0, 0, 0, 0, 1); mc.matrixAutoUpdate = false; mc.matrixWorldAutoUpdate = false; mc.matrixWorld.copy(F).multiply(cam.matrixWorld); mc.matrixWorldInverse.copy(mc.matrixWorld).invert(); U.uEye.value.setFromMatrixPosition(mc.matrixWorld); skyPass(mc, ref); R.clearDepth(); R.render(scene, mc); U.uClip.value = -1e4; U.uRef.value = ref.texture; U.uRefOn.value = 1; U.uRes.value.set(rt.width, rt.height) }
      U.uEye.value.setFromMatrixPosition(cam.matrixWorld); skyPass(cam, rt); R.clearDepth(); R.render(scene, cam); if (E.after) E.after(rt)
      if (P.uFogA.value > 0) { pass(M.air, air1, { tB: rt.depthTexture }); pass(M.blur, air2, { tA: air1.texture, px: px(air1) }); pass(M.blur, air1, { tA: air2.texture, px: px(air1, 2) }) } else { R.setRenderTarget(air1); R.setClearColor(0, 1); R.clear() }
      let s = rt; bl.forEach((b, i) => { pass(M.down, b, { tA: s.texture, px: px(s), k: i ? 0 : cfg.bloomAt ?? 0.9 }); s = b }); for (let i = bl.length - 1; i > 0; i--) pass(M.up, bl[i - 1], { tA: bl[i].texture, px: px(bl[i]), k: [0, 0.5, 0.55, 0.6, 0.6, 0.6][i] })
      pass(M.out, null, { tA: rt.texture, tC: air1.texture, tD: bl[0].texture, px: px(rt) }) } }
  // Update the existing GPU buffers in place without replacing the camera, clock or actors.
  E.refine = full => {
    if (full.nf !== w.nf || full.vol.length !== w.vol.length) return
    w.lit.set(full.lit)
    w.mv.set(full.mv)
    for (const mesh of grp.children) {
      mesh.geometry.attributes.L0.data.needsUpdate = true
      mesh.geometry.attributes.aM.needsUpdate = true
    }
    w.vol.set(full.vol)
    w.fogv.set(full.fogv)
    vol.needsUpdate = fogv.needsUpdate = true
  }
  return E
}
// —— 滚动和镜头：stops = [{p, wide:{e,t,f}, tall:{e,t,f}}]，e 眼睛 t 看哪 f 视角 ——
export function rig(E, stops, o = {}) {
  const lock = null, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; let p = lock ?? o.progress(), mx = 0, my = 0, sx = 0, sy = 0
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mx = (e.clientX / innerWidth) * 2 - 1; my = (e.clientY / innerHeight) * 2 - 1 } }, {signal:o.signal})
  const flat = (s, a) => { const k = clamp((a - 0.5) / (1.6 - 0.5)), t = s.tall || s.wide, w = s.wide, m = (x, y) => x + (y - x) * k, v = [...w.e.map((q, i) => m(t.e[i], q)), ...w.t.map((q, i) => m(t.t[i], q)), m(Math.log(t.f), Math.log(w.f))]; if (a > 1.9 && !s.fix) v[6] += Math.log(1) ; return v }
  const at = (p, a) => { const K = stops.map((s) => flat(s, a)), n = stops.length; let i = 0; while (i < n - 2 && p > stops[i + 1].p) i++; const p0 = stops[i].p, p1 = stops[i + 1].p, h = p1 - p0, u = clamp((p - p0) / h), T = (j) => { if (j === 0 || j === n - 1 || stops[j].rest) return K[j].map(() => 0); const d0 = stops[j].p - stops[j - 1].p, d1 = stops[j + 1].p - stops[j].p; return K[j].map((v, q) => { const a = (v - K[j - 1][q]) / d0, b = (K[j + 1][q] - v) / d1; return a * b <= 0 ? 0 : (3 * (d0 + d1)) / ((2 * d1 + d0) / a + (d1 + 2 * d0) / b) }) }, a0 = T(i), a1 = T(i + 1), u2 = u * u, u3 = u2 * u; return K[i].map((v, q) => (2 * u3 - 3 * u2 + 1) * v + (u3 - 2 * u2 + u) * h * a0[q] + (-2 * u3 + 3 * u2) * K[i + 1][q] + (u3 - u2) * h * a1[q]) }
  const want = o.progress
  return { get p() { return p }, lock, reduce, want, step(dt, t) { if (lock === null) { const q = want(), k = reduce ? 1 : 1 - Math.exp(-dt * 5.5); p += (q - p) * k; if (Math.abs(q - p) < 1e-5) p = q } sx += (mx - sx) * (1 - Math.exp(-dt * 3)); sy += (my - sy) * (1 - Math.exp(-dt * 3))
    const a = E.aspect, k = at(p, a), c = E.cam, e = new V3(k[0], k[1], k[2]), g = new V3(k[3], k[4], k[5]), d = g.clone().sub(e), l = d.length(), r = new V3().crossVectors(d, new V3(0, 1, 0)).normalize(), w = o.sway ?? 0.03, idle = reduce || lock !== null ? 0 : 1; e.addScaledVector(r, l * w * (sx + Math.sin(t * 0.23) * 0.22 * idle)); e.y += l * w * 0.6 * (-sy + Math.sin(t * 0.31) * 0.2 * idle); if (o.minY) e.y = Math.max(o.minY, e.y); c.position.copy(e); c.up.set(0, 1, 0); c.lookAt(g); c.fov = Math.exp(k[6]); return p } }
}
export function run(E, r, frame, {signal, onFrame, onError, paused}) {
  let last = 0, t = 0, n = 0, slow = 0, scale = 1, next = 0
  const target = 1000/(E.phone ? 30 : 60)
  const adaptive = !new URLSearchParams(location.search).has('high')
  const tick = now => {
    if (signal.aborted || document.hidden || !E.R.domElement.isConnected) return
    const hold = r.reduce || paused()
    if (n && hold && Math.abs(r.p - r.want()) < 1e-4) return
    if (now+1 < next) return
    next = next + target <= now ? now + target : next + target
    const dt = Math.min(.16, (now-last)/1000 || .016)
    last = now
    if (!hold) t += Math.min(dt, .065)
    try {
      const p = r.step(dt, t)
      E.begin()
      frame(p, t, dt)
      E.render(t)
      onFrame(p, ++n)
      if (adaptive && !hold && n > 12 && scale > .64) {
        slow = Math.max(0, slow + (dt*1000 > target*1.45 ? 1 : -.75))
        if (slow > 16) { slow = 0; scale = Math.max(.64, scale*.86); E.setScale(scale) }
      }
    } catch (e) { E.R.setAnimationLoop(null); onError(e) }
  }
  addEventListener('resize', () => { n = 0 }, {signal})
  E.R.setAnimationLoop(tick)
}
