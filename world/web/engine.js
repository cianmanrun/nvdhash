// 方块世界的显示部分：读 world.bin，画方块、倒影、空气里的光、会动的小东西，再做收尾
import { on } from './bus.js'
import { track, pose, panel } from './engine-track.js'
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
function tileArray() { const n = NAMES.length, d = new Uint8Array(64 * 64 * 4 * n); NAMES.forEach((k, l) => { for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const [a, b] = T[k](x, y), i = (l * 4096 + y * 64 + x) * 4; d[i] = a; d[i + 1] = b; d[i + 3] = 255 } }); const t = new THREE.DataArrayTexture(d, 64, 64, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t }

const VERT = `precision highp float; precision highp int;
in vec4 aP; in vec4 aRect;
#ifdef BUILD
uniform highp usampler2D uCell;
#endif
uniform mat4 uVP; uniform vec3 uEye; uniform float uT; uniform vec3 uDim;
out vec3 vW; out vec2 vGrid; flat out ivec4 vRect; flat out vec3 vN; flat out float vB;
#ifdef BUILD
BUILDFN
#endif
void main(){ int d=int(aP.w); vec2 c=vec2(gl_VertexID&1,(gl_VertexID>>1)&1)*aRect.xy; vec3 p=aP.xyz, n; 
 if(d<2){ p+=vec3(d==0?1.:0.,c.y,c.x); n=vec3(d==0?1.:-1.,0,0);} else if(d<4){ p+=vec3(c.x,d==2?1.:0.,c.y); n=vec3(0,d==2?1.:-1.,0);} else { p+=vec3(c.x,c.y,d==4?1.:0.); n=vec3(0,0,d==4?1.:-1.);}
 vec3 q=p;
 #ifdef BUILD
 int id=int(aRect.z);
 vB=0.; q=build(p,aP.xyz+.5,vec2(texelFetch(uCell,ivec2(id&1023,id>>10),0).yz)/255.);
 #endif
 if(dot(n,uEye-q)<-.6) { gl_Position=vec4(2.,2.,2.,1.); return; }
 vW=q; vN=n; vGrid=c; vRect=ivec4(aRect);
 gl_Position=uVP*vec4(q,1.); }`
export const COMMON = `
uniform highp sampler2DArray uTile; uniform highp sampler2D uMat; uniform highp sampler3D uVol; uniform vec3 uDim; uniform float uT, uLmax, uExpG, uFogK, uClip, uPx, uFogH, uFogY, uFogS; uniform vec3 uEye; uniform vec3 uGcol; uniform float uDark;
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec4 volAt(vec3 p){ vec4 v=texture(uVol,p/uDim); return v*v*uLmax; }
SKYFN
vec3 fogged(vec3 c, vec3 w){ vec3 d=w-uEye; float l=length(d); d/=l; float k=uFogK*max(0.,1.-uFogS/l); if(uFogH>0.){ float a=uEye.y-uFogY, b=w.y-uFogY; float m=abs(d.y)<1e-3? exp(-a/uFogH) : (exp(-a/uFogH)-exp(-b/uFogH))*uFogH/(d.y*l); k*=clamp(m,0.,6.); } float t=exp(-pow(l*k,1.25)); return mix(fogCol(d),c,t); }
`
const FRAG = `precision highp float; precision highp int;
in vec3 vW; in vec2 vGrid; flat in ivec4 vRect; uniform highp usampler2D uCell,uLit; flat in vec3 vN; flat in float vB;
out vec4 o;
#ifdef MIRROR
uniform highp sampler2D uRef; uniform vec2 uRes,uMirrorScale; uniform float uRefOn;
#endif
${COMMON}
MATFN
vec4 unpackLight(uint c){return vec4((uvec4(c)>>uvec4(0,8,16,24))&255u)*(1./255.);}
void main(){
 #ifdef MIRROR
 if(vW.y<uClip) discard;
 #endif

 vec2 xy=clamp(vGrid,vec2(0.),vec2(vRect.xy));
 ivec2 cell=min(ivec2(xy),vRect.xy-1);
 vec2 vUv=xy-vec2(cell);
 int id=vRect.z+cell.x+cell.y*vRect.x, d=vRect.w&7;
 ivec2 addr=ivec2(id&1023,id>>10);
 ivec4 data=ivec4(texelFetch(uCell,addr,0));
 ivec2 vI=ivec2(vRect.w>>3,data.w); vec2 vH=vec2(data.yz)/255.;
 uvec4 lit=texelFetch(uLit,addr,0);
 vec4 l0=unpackLight(lit.x), l1=unpackLight(lit.y), l2=unpackLight(lit.z), l3=unpackLight(lit.w);
 vec4 m0=texelFetch(uMat,ivec2(vI.x,0),0), m1=texelFetch(uMat,ivec2(vI.x,1),0), m2=texelFetch(uMat,ivec2(vI.x,2),0); int kind=int(m2.w+.5);
 vec3 tp=vW-vN*.01; vec2 uv=(d<2?vec2(d==0?-tp.z:tp.z,tp.y):d<4?tp.xz:vec2(d==4?tp.x:-tp.x,tp.y))/m2.y;
 #ifdef BUILD
 if(vB>0.) uv=(vUv+vH*8.)/m2.y;
 #endif
  mediump vec4 t=texture(uTile,vec3(uv,m2.x));
 mediump vec4 L=mix(mix(l0,l1,vUv.x),mix(l2,l3,vUv.x),vUv.y); L=L*L*uLmax; mediump vec3 light=L.rgb+uGcol*L.a*uExpG;
 mediump float vr=1.+(vH.x-.5)*2.*m2.z; mediump vec3 alb=m0.rgb*(t.x*2.)*vr; alb*=1.+(vH.y-.5)*vec3(.10,0.,-.10)*m2.z*4.; albfn(alb,vW,vI.x);
 float px=length(fwidth(vGrid)); int e=vI.y;
 vec2 edge=min(mix(vUv,vec2(1e5),bvec2((e&1)==0,(e&4)==0)),mix(1.-vUv,vec2(1e5),bvec2((e&2)==0,(e&8)==0)));
 float r=1.-smoothstep(0.,max(.07,px*.7),min(edge.x,edge.y));
 vec2 g=min(vUv,1.-vUv); float gr=1.-smoothstep(0.,max(.035,px*.6),min(g.x,g.y)); float far=1.-smoothstep(.12,.5,px);
 vec3 c=alb*light*(1.-gr*.22*far); c+=(alb*.7+.03)*light*r*.75*mix(.35,1.,far);
 #ifdef MIRROR
 vec3 V=normalize(uEye-vW);
 #endif
 if(m0.w>0.){
 #ifndef MIRROR
 vec3 V=normalize(uEye-vW);
 #endif
 float fr=1.-clamp(dot(V,vN),0.,1.); fr*=fr; fr*=fr;
 vec3 R=reflect(-V,vN); vec4 s=volAt(vW+vN*1.5+R*5.)*.6+volAt(vW+vN*1.5+R*14.)*.4; c+=(s.rgb+uGcol*s.a*uExpG)*m0.w*mix(.35,1.6,fr)*(t.x*1.6); }
 float em=t.y; mediump vec3 E=m1.rgb*m1.w;
 if(kind==1){ vec2 cell=floor(uv*8.); float col=h21(vec2(cell.x,floor(dot(vN,vec3(3.,5.,7.)))+floor(vW.x*abs(vN.x)+vW.z*abs(vN.z)))); float sp=mix(3.,9.,col), len=mix(18.,46.,fract(col*7.3)); float ph=fract((cell.y+uT*sp)/len+col*13.); float sw=h21(cell+floor(uT*(1.+col*3.)+col*9.)); em=t.y*(pow(ph,5.)*1.4+.10)*step(.28,col)*mix(.6,1.,sw); c+=vec3(1.)*t.y*smoothstep(.97,1.,ph)*step(.28,col)*m1.w*.5; }
 else if(kind==2){ vec2 cell=floor(uv*8.); float q=h21(cell+float(vI.x)); em*=mix(.25,1.,step(.35,fract(q*9.+uT*mix(.2,1.6,fract(q*31.))))); }
 c+=E*em*mix(1.,uExpG,step(.5,texelFetch(uMat,ivec2(vI.x,3),0).x));
 #ifdef MIRROR
 if(kind==3||kind==4){ if(uRefOn>.5){ vec2 q=gl_FragCoord.xy/uRes; float n1=h21(floor(vW.xz*4.)), n2=sin(vW.x*.7+uT*1.3)+sin(vW.z*1.1-uT*1.1+vW.x*.3); vec2 off=kind==4?vec2(n2*.0022,(n2*.5+sin(vW.z*2.7+uT*2.))*.006):vec2((n1-.5)*.004,(n1-.5)*.02); float puddle=kind==4?1.:smoothstep(.35,.62,h21(floor(vW.xz/7.))*.35+.5*(.5+.5*sin(vW.x*.13+1.7*sin(vW.z*.07)))+.25*n1); vec3 rf=texture(uRef,clamp(q+off,0.,1.)*uMirrorScale).rgb; float k=mix(kind==4?.28:.12,1.,pow(1.-clamp(V.y,0.,1.),kind==4?3.:2.))*mix(.35,1.,puddle)*m0.w; c=mix(c,rf,clamp(k,0.,.92)); } }
 #endif
 matfn(c,vW,vN,vI.x,uv,light); 
 o=vec4(fogged(c*uDark,vW),1.); }`
// 会动的小盒子
const AV = `precision highp float; in vec3 position; in vec3 normal; in mat4 iM; in vec4 iC; in vec4 iE; uniform mat4 viewMatrix, projectionMatrix; out vec3 vW, vN; out vec2 q; flat out vec4 c, e; void main(){ vec4 w=iM*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(iM)*normal); c=iC; e=iE; vec3 a=abs(normal); q=a.x>.5?position.zy:a.y>.5?position.xz:position.xy; gl_Position=projectionMatrix*viewMatrix*w; }`
const AF = `precision highp float; in vec3 vW, vN; in vec2 q; flat in vec4 c, e; out vec4 o; ${COMMON}
void main(){
 #ifdef MIRROR
 if(vW.y<uClip) discard;
 #endif
 vec3 n=normalize(vN); if(c.a<0.){ o=vec4(0.,0.,0.,-c.a*(1.-smoothstep(.2,.5,length(q)))); return; } vec4 L=volAt(vW+n*2.2)*.75+volAt(vW+n*5.)*.35; float up=.82+.24*n.y+.08*n.x; vec3 light=(L.rgb+uGcol*L.a*uExpG)*up; vec2 g=.5-abs(q); float px=length(fwidth(q)); float r=1.-smoothstep(0.,max(.05,px*.8),min(g.x,g.y)); vec3 V=normalize(uEye-vW); float fr=pow(1.-clamp(dot(V,n),0.,1.),3.); vec3 k=c.rgb*light*(1.+r*.35)+light*fr*.12*c.a; o=vec4(fogged((k+e.rgb*e.a)*uDark,vW),1.); }`
const FS = `precision highp float; in vec3 position; out vec2 uv; void main(){ uv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`

export async function load(url) { const r = await fetch(url), buf = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))); let o = 4 + n; const nf = head.nf, inter = (T, st) => { const a = new T(buf.slice(o, (o += T.BYTES_PER_ELEMENT * nf * st))), b = new T(nf * st); for (let s = 0; s < st; s++) for (let i = 0, q = s * nf; i < nf; i++) b[i * st + s] = a[q + i]; return b }; const pos = inter(Uint16Array, 4), mv = inter(Uint8Array, 4), lit = inter(Uint8Array, 16), vn = head.vdim[0] * head.vdim[1] * head.vdim[2] * 4; return { ...head, pos, mv, lit, vol: new Uint8Array(buf, o, vn), fogv: new Uint8Array(buf, o + vn, vn) } }

function surfaces(w, pad, merge) {
  const { pos, mv, lit, nf } = w, chunks = [], h = Math.ceil(nf / 1024), data = new Uint8Array(h * 4096), light = new Uint32Array(h * 4096)
  const p = new Uint16Array(nf * 16), rect = new Float32Array(nf * 16), idx = new Uint32Array(nf * 6)
  const src = new Uint32Array(lit.buffer, lit.byteOffset, lit.length / 4)
  let count = 0, offset = 0, map = new Int32Array(0)
  for (const [a, n, x, y, z, X, Y, Z] of w.chunks) {
    const bounds = new THREE.Box3(new V3(x, y, z), new V3(X, Y, Z)).expandByScalar(pad), dirs = []
    const sx = X - x + 1, sy = sx * (Z - z + 1), len = sy * (Y - y + 1)
    if (map.length < len) map = new Int32Array(len)
    const key = i => pos[i * 4] - x + (pos[i * 4 + 2] - z) * sx + (pos[i * 4 + 1] - y) * sy
    for (let start = a; start < a + n;) {
      const d = pos[start * 4 + 3] & 7, u = d < 2 ? sx : 1, v = d === 2 || d === 3 ? sx : sy, first = count
      let end = start
      do { map[key(end)] = end + 1; end++ } while (end < a + n && (pos[end * 4 + 3] & 7) === d)
      for (let i = start; i < end; i++) {
        const k = key(i), m = mv[i * 4]
        if (!map[k]) continue
        let b = 1, c = 1
        if (merge) {
          while (map[k + b * u] && mv[(map[k + b * u] - 1) * 4] === m) b++
          rows: while (true) {
            for (let j = 0; j < b; j++) {
              const q = map[k + j * u + c * v]
              if (!q || mv[(q - 1) * 4] !== m) break rows
            }
            c++
          }
        }
        const r = count * 4
        for (let t = 0; t < 4; t++) {
          const l = (r + t) * 4
          p[l] = pos[i * 4]; p[l + 1] = pos[i * 4 + 1]; p[l + 2] = pos[i * 4 + 2]; p[l + 3] = d
          rect[l] = b; rect[l + 1] = c; rect[l + 2] = offset; rect[l + 3] = (m << 3) | d
        }
        const f = count++ * 6
        idx[f] = r; idx[f + 1] = r + 1; idx[f + 2] = r + 2; idx[f + 3] = r + 2; idx[f + 4] = r + 1; idx[f + 5] = r + 3
        for (let l = 0; l < c; l++) for (let j = 0; j < b; j++) {
          const z = k + l * v + j * u, q = (map[z] - 1) * 4, o = offset++ * 4
          map[z] = 0
          data[o + 1] = mv[q + 1]; data[o + 2] = mv[q + 2]; data[o + 3] = pos[q + 3] >> 3
          for (let t = 0; t < 4; t++) light[o + t] = src[q + t]
        }
      }
      dirs.push({ start: first * 24, count: (count - first) * 6, d }); start = end
    }
    chunks.push({ bounds, dirs, center: bounds.getCenter(new V3()), distance: 0 })
  }
  const geo = new THREE.BufferGeometry()
  geo.setIndex(new THREE.BufferAttribute(idx.slice(0, count * 6), 1))
  geo.setAttribute('aP', new THREE.BufferAttribute(p.slice(0, count * 16), 4))
  geo.setAttribute('aRect', new THREE.BufferAttribute(rect.slice(0, count * 16), 4))
  const texture = (d, type) => { const t = new THREE.DataTexture(d, 1024, h, THREE.RGBAIntegerFormat, type); t.needsUpdate = true; return t }
  return { geo, chunks, cells: texture(data, THREE.UnsignedByteType), lights: texture(light, THREE.UnsignedIntType) }
}

// 查询结果晚几帧才可读，满队列时跳过采样，不能等 GPU。
function meter(gl) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), target = ext?.TIME_ELAPSED_EXT
  const pool = ext ? Array.from({ length: 8 }, () => gl.createQuery()) : null
  let read = 0, count = 0, busy = false, external = false, ms = 0, valid = 0
  return {
    begin() {
      if (!ext) return
      external = !!gl.getQuery(target, gl.CURRENT_QUERY)
      if (external) return
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) { count = valid = 0; ms = 0 }
      while (count && gl.getQueryParameter(pool[read], gl.QUERY_RESULT_AVAILABLE)) {
        const t = gl.getQueryParameter(pool[read], gl.QUERY_RESULT) * 1e-6
        read = (read + 1) & 7; count--
        if (t > 0 && t < 500) { ms += (t - ms) * (valid ? 0.16 : 1); valid++ }
      }
      if (count < pool.length) { gl.beginQuery(target, pool[(read + count) & 7]); busy = true }
    },
    end() { if (busy) { gl.endQuery(target); count++; busy = false } },
    get time() { return !ext || external ? -1 : valid >= 5 ? ms : 0 }
  }
}

function quality(E) {
  let budget = 1000 / 60, mean = 0, last = 0, room = 0, frames = 0
  return (now, dt) => {
    if (!dt || dt > 200 || document.hidden) { frames = mean = room = 0; return }
    if (dt >= 4 && dt < budget * 1.2) budget += (dt - budget) * (dt < budget ? .08 : .04)
    mean += (Math.min(dt, budget * 2) - mean) * (frames ? 0.06 : 1)
    const ms = E.gpu
    // 垂直同步把有余量的帧也补齐，没计时扩展时只把持续超出的部分当作负载。
    const load = (ms < 0 ? mean - budget * .5 : ms) / budget
    if (++frames < 20 || !load) { last = now; return }
    if (load < .6) { if (!room) room = now } else room = 0
    if (now - last < 400) return
    const s = E.scale
    if (load > .65 && s > .4) E.setScale(s - .06)
    else if (room && now - room >= 2000 && s < 1) E.setScale(s + .06)
    else return
    last = now; room = 0
  }
}

export function make(canvas, w, cfg) {
  const phone = matchMedia('(pointer: coarse)').matches || innerWidth < 700, Q = new URLSearchParams(location.search), low = Q.has('low') || (phone && !Q.has('high'))
  const R = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false }); R.autoClear = false; R.sortObjects = false; R.outputColorSpace = THREE.LinearSRGBColorSpace; R.toneMapping = THREE.NoToneMapping
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, cfg.near || 1, cfg.far || 2000), sky = cfg.sky
  const vt = (d) => { const t = new THREE.Data3DTexture(d, ...w.vdim); t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t }, vol = vt(w.vol), fogv = vt(w.fogv), vd = new V3(...w.vdim).multiplyScalar(w.vc)
  const md = new Float32Array(256 * 4 * 4); w.mats.forEach((m, i) => { if (!m) return; md.set([...m.c, m.sp], i * 4); md.set([...m.e, m.ei], (256 + i) * 4); md.set([Math.max(0, NAMES.indexOf(m.t)), m.s, m.vr, m.k], (512 + i) * 4); md.set([m.g, 0, 0, 0], (768 + i) * 4) }); const mt = new THREE.DataTexture(md, 256, 4, THREE.RGBAFormat, THREE.FloatType); mt.needsUpdate = true
  const vp = new THREE.Matrix4(), defines = {}
  if (cfg.build) defines.BUILD = 1
  if (cfg.mirror !== undefined) defines.MIRROR = 1
  const U = { uVP: { value: vp }, uTile: { value: tileArray() }, uMat: { value: mt }, uVol: { value: vol }, uDim: { value: vd }, uT: { value: 0 }, uLmax: { value: w.Lmax }, uExpG: { value: 1 }, uGcol: { value: new V3(...(cfg.gcol || [1, 1, 1])) }, uFogK: { value: cfg.fogK ?? 0.001 }, uFogH: { value: cfg.fogH || 0 }, uFogY: { value: cfg.fogY || 0 }, uFogS: { value: cfg.fogS || 0 }, uClip: { value: -1e4 }, uPx: { value: 1 }, uEye: { value: new V3() }, uRef: { value: null }, uRes: { value: new THREE.Vector2() }, uMirrorScale: { value: new THREE.Vector2() }, uRefOn: { value: 0 }, uBuild: { value: new THREE.Vector4(0, 0, 0, 0) }, uDark: { value: 1 }, ...(cfg.uniforms || {}) }
  const decl = 'uniform vec4 uBuild;' + (cfg.decl || '') + '\n', skyfn = decl + sky, fix = (s) => s.replace('SKYFN', skyfn).replace('BUILDFN', decl + (cfg.build || 'vec3 build(vec3 p, vec3 c, vec2 h){ return p; }')).replace('MATFN', (cfg.alb || 'void albfn(inout vec3 a, vec3 w, int id){}') + '\n' + (cfg.mat || 'void matfn(inout vec3 c, vec3 w, vec3 n, int id, vec2 uv, vec3 light){}'))
  const raw = (v, f, o = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, defines, vertexShader: fix(v), fragmentShader: fix(f), uniforms: U, ...o })
  const mat = raw(VERT, FRAG, { side: THREE.DoubleSide })
  // 同平面同材质合成矩形，角光、边线和色差仍逐格查，不能跨格插值。
  const { geo, chunks, cells, lights } = surfaces(w, cfg.buildPad || 0, !cfg.build)
  U.uCell = { value: cells }; U.uLit = { value: lights }
  // Three 的批量提交在无 WEBGL_multi_draw 时会回落到逐段 drawElements。
  const batch = new THREE.Mesh(geo, mat), frustum = new THREE.Frustum()
  batch.isBatchedMesh = true; batch._colorsTexture = null; batch.frustumCulled = false
  batch._multiDrawStarts = new Int32Array(chunks.length * 6); batch._multiDrawCounts = new Int32Array(chunks.length * 6)
  scene.add(batch)
  const order = (eye, camera, all) => {
    for (let i = 0; i < chunks.length; i++) {
      const m = chunks[i], d = m.center.distanceToSquared(eye)
      m.distance = d
      let j = i
      while (j && chunks[j - 1].distance > d) { chunks[j] = chunks[j - 1]; j-- }
      chunks[j] = m
    }
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    let k = 0
    for (let i = 0; i < chunks.length; i++) {
      const m = chunks[i], b = m.bounds
      if (!all && !frustum.intersectsBox(b)) continue
      const mask = (eye.x >= b.min.x ? 1 : 0) | (eye.x <= b.max.x ? 2 : 0) | (eye.y >= b.min.y ? 4 : 0) | (eye.y <= b.max.y ? 8 : 0) | (eye.z >= b.min.z ? 16 : 0) | (eye.z <= b.max.z ? 32 : 0)
      for (let j = 0; j < m.dirs.length; j++) {
        const part = m.dirs[j]
        if (!all && !(mask & (1 << part.d))) continue
        batch._multiDrawStarts[k] = part.start; batch._multiDrawCounts[k++] = part.count
      }
    }
    batch._multiDrawCount = k
  }
  // 小盒子
  const AN = cfg.actors || 3000, ag = new THREE.InstancedBufferGeometry(), bx = new THREE.BoxGeometry(1, 1, 1); ag.setAttribute('position', bx.attributes.position); ag.setAttribute('normal', bx.attributes.normal); ag.setIndex(bx.index)
  const am = new Float32Array(AN * 16), ac = new Float32Array(AN * 4), ae = new Float32Array(AN * 4)
  const attr = (name, data, n) => { const b = new THREE.InstancedBufferAttribute(data, n).setUsage(THREE.DynamicDrawUsage); b.range = { start: 0, count: 0 }; ag.setAttribute(name, b); return b }
  const iM = attr('iM', am, 16), iC = attr('iC', ac, 4), iE = attr('iE', ae, 4)
  const upload = b => { b.range.count = cnt * b.itemSize; b.updateRanges[0] = b.range; b.needsUpdate = true }
  const amesh = new THREE.Mesh(ag, raw(AV, AF, { transparent: true, premultipliedAlpha: false })); amesh.frustumCulled = false; amesh.renderOrder = 2; scene.add(amesh)
  let cnt = 0, next = 3
  const pose = new Float64Array([1, 0, 1, 0, 0, 0, 1, 0])
  const ids = new Map(), rgb = new THREE.Color(), pal = new Float32Array(3 * (AN * 2 + 1)), empty = {}
  const colorAt = (dst, j, h) => {
    if (Array.isArray(h) || ArrayBuffer.isView(h)) { dst[j] = h[0]; dst[j + 1] = h[1]; dst[j + 2] = h[2]; return }
    let i = ids.get(h)
    if (i === undefined) {
      if (next === pal.length) { ids.clear(); next = 3 }
      i = next; next += 3; ids.set(h, i); rgb.set(h).toArray(pal, i)
    }
    dst[j] = pal[i]; dst[j + 1] = pal[i + 1]; dst[j + 2] = pal[i + 2]
  }
  const actor = { at(x, y, z, yaw = 0, scale = 1, tilt = 0) {
      pose[0] = Math.cos(yaw) * scale; pose[1] = Math.sin(yaw) * scale; pose[2] = scale; pose[3] = x; pose[4] = y; pose[5] = z; pose[6] = Math.cos(tilt); pose[7] = Math.sin(tilt); return actor },
    box(x, y, z, a, b, c, color, e, ei = 0, rx = 0, py = 0, rz = 0) {
      if (cnt >= AN) return actor
      const C = pose[0], S = pose[1], s = pose[2], X = pose[3], Y = pose[4], Z = pose[5], ct = pose[6], st = pose[7]
      const j = cnt++ * 4, i = j * 4, cr = Math.cos(rx), sr = Math.sin(rx), cz = Math.cos(rz), sz = Math.sin(rz)
      const ux = cz * a, uy = sz * a * ct, uz = sz * a * st
      const vx = -sz * b * cr, vy = b * (cz * cr * ct - sr * st), vz = b * (cz * cr * st + sr * ct)
      const wy = -c * (sr * ct + cr * st), wz = c * (cr * ct - sr * st)
      const y1 = py + (y - py) * cr, z1 = z + (y - py) * sr, qy = y1 * ct - z1 * st, qz = y1 * st + z1 * ct
      am[i] = C * ux + S * uz; am[i + 1] = s * uy; am[i + 2] = C * uz - S * ux
      am[i + 4] = C * vx + S * vz; am[i + 5] = s * vy; am[i + 6] = C * vz - S * vx
      am[i + 8] = S * wz; am[i + 9] = s * wy; am[i + 10] = C * wz
      am[i + 12] = X + C * x + S * qz; am[i + 13] = Y + s * qy; am[i + 14] = Z + C * qz - S * x; am[i + 15] = 1
      colorAt(ac, j, color); ac[j + 3] = 1
      if (e) colorAt(ae, j, e); else ae[j] = ae[j + 1] = ae[j + 2] = 0
      ae[j + 3] = ei; return actor },
    shadow(r, y = 0.06, k = 0.55) { if (cnt < AN) { actor.box(0, y, 0, r * 2, 0.02, r * 2, '#000000'); ac[(cnt - 1) * 4 + 3] = -k } return actor },
    // 方脑袋小机器人，高 8 格
    bot(o = empty) { const t = o.t || 0, wk = o.walk ? Math.sin(t * 7) * 0.7 : 0, bob = o.walk ? Math.abs(Math.cos(t * 7)) * 0.25 : Math.sin(t * 1.7) * 0.07, c = o.c || '#dfe6e2', d = o.d || '#2a3134', g = o.g || '#7dffc4', a = o.arm ?? 0; if (o.shadow !== false) actor.shadow(2.3)
      actor.box(-0.75, 1, 0, 1, 2, 1.1, d, 0, 0, wk, 2).box(0.75, 1, 0, 1, 2, 1.1, d, 0, 0, -wk, 2).box(0, 3.1 + bob, 0, 2.7, 2.4, 1.9, c).box(0, 3.2 + bob, 0.97, 0.9, 0.7, 0.1, d, g, 0.5).box(-1.75, 3.2 + bob, 0, 0.7, 2.1, 0.9, d, 0, 0, a ? -a : -wk * 0.8, 4.1 + bob).box(1.75, 3.2 + bob, 0, 0.7, 2.1, 0.9, d, 0, 0, a ? -(o.arm2 ?? a) : wk * 0.8, 4.1 + bob)
      const hy = 6 + bob; actor.box(0, hy, 0, 3.9, 3.1, 3.3, c).box(0, hy, 1.66, 3.2, 2.2, 0.16, '#0c1213'); const bl = Math.sin(t * 0.9 + (o.seed || 0)) > 0.985 ? 0.15 : 1; actor.box(-0.72, hy + 0.05, 1.77, 0.62, 0.95 * bl, 0.08, g, g, o.ei ?? 2.2).box(0.72, hy + 0.05, 1.77, 0.62, 0.95 * bl, 0.08, g, g, o.ei ?? 2.2); if (o.ant !== false) actor.box(1.1, hy + 2.1, 0, 0.25, 1.2, 0.25, d).box(1.1, hy + 2.8, 0, 0.55, 0.55, 0.55, g, g, 1.6); return actor } }
  // 天空、合成
  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); const fsS = new THREE.Scene(), fsM = new THREE.Mesh(tri); fsM.frustumCulled = false; fsS.add(fsM); const fc = new THREE.Camera()
  const P = { uScale: { value: new THREE.Vector2(1, 1) }, uAirScale: { value: new THREE.Vector2(1, 1) }, uGlowScale: { value: new THREE.Vector2(1, 1) }, iVP: { value: new THREE.Matrix4() }, tA: { value: null }, tB: { value: null }, tC: { value: null }, tD: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 0 }, uFogV: { value: fogv }, uFmax: { value: w.fmax }, uFogA: { value: cfg.air ?? 0.01 }, uSteps: { value: low ? 10 : 14 }, uFrame: { value: 0 }, uAR: { value: 1 }, uExp: { value: cfg.exposure || 1 }, uBloom: { value: cfg.bloom ?? 0.5 }, uVig: { value: cfg.vig ?? 0.35 }, uSat: { value: cfg.sat ?? 1.05 }, uLift: { value: new V3(...(cfg.lift || [0, 0, 0])) }, uGain: { value: new V3(...(cfg.gain || [1, 1, 1])) }, uFade: { value: 1 }, uShade: { value: new THREE.Vector2(0, 0) }, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) } }
  const fsMat = (f, o) => { const u = { ...U, ...P }; return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FS, fragmentShader: `precision highp float; precision highp int; in vec2 uv; out vec4 o; uniform mat4 iVP; uniform highp sampler2D tA,tB,tC,tD; uniform vec2 px,uScale,uAirScale,uGlowScale; uniform float k,uFmax,uFogA,uAR,uExp,uBloom,uVig,uSat,uFade; uniform int uSteps; uniform float uFrame; uniform highp sampler3D uFogV; uniform vec3 uLift,uGain; uniform vec4 uFlash; uniform vec2 uShade; ${fix(COMMON)} vec4 tap(vec2 q){return texture(tA,min(q,uScale-px*.5));} vec3 dirAt(vec2 q){ vec4 a=iVP*vec4(q*2.-1.,1.,1.); return normalize(a.xyz/a.w-uEye); } ${f}`, uniforms: u, depthTest: false, depthWrite: false, ...o }) }
  const M = { sky: fsMat('void main(){ o=vec4(sky(dirAt(uv))*uDark,1.); }', { vertexShader: FS.replace('xy,0.,1.', 'xy,1.,1.'), depthTest: true, depthFunc: THREE.LessEqualDepth, transparent: true, blending: THREE.NoBlending }),
    air: fsMat(`void main(){ float z=texture(tB,uv*uScale).x; vec4 a=iVP*vec4(uv*2.-1.,z*2.-1.,1.); vec3 w=a.xyz/a.w, d=w-uEye; float l=length(d), depth=l; d/=l; if(z>=.99999) l=1e5; vec3 i=1./d, t0=-uEye*i, t1=(uDim-uEye)*i, mn=min(t0,t1), mx=max(t0,t1); float s=max(0.,max(mn.x,max(mn.y,mn.z))), e=min(l,min(mx.x,min(mx.y,mx.z))); vec3 c=vec3(0.); if(e>s){ float n=float(uSteps), h=(e-s)/n, j=fract(uFrame*.618033989+52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); for(int q=0;q<uSteps;q++){ vec3 p=uEye+d*(s+h*(float(q)+j)); vec4 v=texture(uFogV,p/uDim); v*=v*uFmax; c+=(v.rgb+uGcol*v.a*uExpG)*h*airD(p); } } o=vec4(c*uFogA*uDark,depth); }`),
    blur: fsMat(`void main(){
      vec4 center=tap(uv*uScale);
      vec3 s=vec3(0.); float w=0.;
      float inv=1./max(2.,.06*center.a);
      for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){
        vec4 v=tap(uv*uScale+vec2(x,y)*px);
        float dz=(v.a-center.a)*inv, g=exp2(-float(x*x+y*y)*.32-dz*dz);
        s+=v.rgb*g; w+=g;
      }
      o=vec4(s/w,center.a);
    }`),
    down: fsMat('void main(){ vec3 a=tap(uv*uScale+px*vec2(-1,-1)).rgb+tap(uv*uScale+px*vec2(1,-1)).rgb+tap(uv*uScale+px*vec2(-1,1)).rgb+tap(uv*uScale+px).rgb; vec3 b=tap(uv*uScale).rgb; vec3 c=a*.2+b*.2; if(k>0.){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(k,k*2.2,l); c=min(c,vec3(14.)); } o=vec4(c,1.); }'),
    up: fsMat('void main(){ vec2 a=px*.625,b=vec2(a.x,-a.y); vec3 s=tap(uv*uScale+a).rgb+tap(uv*uScale-a).rgb+tap(uv*uScale+b).rgb+tap(uv*uScale-b).rgb; o=vec4(s*(.25*k),1.); }', { blending: THREE.AdditiveBlending, transparent: true }),
    out: fsMat(`vec3 aces(vec3 x){ mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777), b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081); return clamp(b*x,0.,1.); }
      void main(){ vec3 c=tap(uv*uScale).rgb; vec3 n=tap(uv*uScale+px*vec2(1,0)).rgb+tap(uv*uScale-px*vec2(1,0)).rgb+tap(uv*uScale+px*vec2(0,1)).rgb+tap(uv*uScale-px*vec2(0,1)).rgb; vec3 sh=c+(c-n*.25)*.22; c=clamp(sh,min(c,n*.25)*.75,max(c,n*.25)*1.25); c+=texture(tC,min(uv*uAirScale,uAirScale-.5/vec2(textureSize(tC,0)))).rgb; c+=texture(tD,min(uv*uGlowScale,uGlowScale-.5/vec2(textureSize(tD,0)))).rgb*uBloom; vec2 q=(uv-.5)*vec2(min(uAR,1.6)/1.3,1.); c*=1.-uVig*smoothstep(.25,.95,length(q)); c=GRADE(c); if(uShade.x+uShade.y>0.){ float m=uAR<1.?smoothstep(.40,.60,uv.y)*.86:(1.-smoothstep(.24,.57,uv.x))*.88; float r=1.-smoothstep(.12,1.,length((uv-vec2(.5,.60))/vec2(uAR<1.?.9:.50,.40))); c*=1.-max(m*uShade.x,r*.86*uShade.y); } c=pow(clamp(c,0.,1.),vec3(1./2.2)); c=mix(c,uFlash.rgb,uFlash.a); c+=(h21(gl_FragCoord.xy+fract(uT)*97.)-.5)*.012; o=vec4(c,1.); }`.replace('GRADE(c)', cfg.grade || '(c*=uExp, c=aces(c*1.25), c=max(vec3(0.),mix(vec3(dot(c,vec3(.25,.65,.1))),c,uSat)*uGain+uLift*(1.-c)))')) }
  const pass = (m, rt, src, k = 0) => {
    if (src) { P.tA.value = src.texture; P.px.value.set(1 / src.width, 1 / src.height); P.uScale.value.copy(src.ratio); P.k.value = k }
    fsM.material = m; R.setRenderTarget(rt); R.render(fsS, fc)
  }
  const HF = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
  const gl = R.getContext(), packed = gl.getExtension('EXT_color_buffer_float') && gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES)
  const rgb11 = { ...HF, type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat }
  let rt, air1, air2, bl = [], ref, W = 0, Hh = 0, scale = 1
  const timer = meter(gl)
  let maxW = 0, maxH = 0
  const view = (t, w, h) => {
    w = clamp(w, 1, t.width); h = clamp(h, 1, t.height)
    t.viewport.set(0, 0, w, h); t.scissor.copy(t.viewport); t.scissorTest = scale < 1
    t.ratio ??= new THREE.Vector2()
    t.ratio.set(w / t.width, h / t.height)
  }
  const setScale = s => {
    scale = clamp(s, .4, 1)
    const a = Math.round(maxW * scale), b = Math.round(maxH * scale)
    view(rt, a, b); view(air1, Math.ceil(a / 4), Math.ceil(b / 4)); view(air2, air1.viewport.z, air1.viewport.w)
    for (let i = 0; i < bl.length; i++) view(bl[i], a >> (i + 1), b >> (i + 1))
    if (ref) view(ref, a >> 1, b >> 1)
    P.uAirScale.value.copy(air2.ratio); P.uGlowScale.value.copy(bl[0].ratio)
  }
  const size = () => {
    W = Math.max(canvas.clientWidth, 1); Hh = Math.max(canvas.clientHeight, 1)
    const dpr = devicePixelRatio || 1, limit = phone ? 1200000 : 2600000
    const pr = Math.min(dpr, 2, Math.sqrt(limit / (W * Hh)), R.capabilities.maxTextureSize / Math.max(W, Hh))
    const a = Math.max(2, Math.floor(W * pr)), b = Math.max(2, Math.floor(Hh * pr))
    const samples = phone || low ? 0 : dpr >= 1.5 ? 2 : 4, hdr = packed && (!samples || packed[0] >= samples) ? rgb11 : HF
    P.uAR.value = cam.aspect = W / Hh
    if (maxW === a && maxH === b && rt.samples === samples) return
    maxW = a; maxH = b; R.setSize(a, b, false)
    for (const t of [rt, air1, air2, ref, ...bl]) t?.dispose()
    rt = new THREE.WebGLRenderTarget(a, b, { ...hdr, depthBuffer: true, samples })
    rt.depthTexture = new THREE.DepthTexture(a, b, THREE.UnsignedIntType)
    air1 = new THREE.WebGLRenderTarget(Math.ceil(a / 4), Math.ceil(b / 4), HF); air2 = air1.clone()
    bl = []
    for (let i = 1; i <= 5; i++) bl.push(new THREE.WebGLRenderTarget(Math.max(2, a >> i), Math.max(2, b >> i), hdr))
    if (cfg.mirror !== undefined) ref = new THREE.WebGLRenderTarget(a >> 1, b >> 1, { ...hdr, depthBuffer: true })
    setScale(scale)
  }
  addEventListener('resize', size); size()
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true; U.uRef.value = blank; const mc = new THREE.PerspectiveCamera(), reflection = new THREE.Matrix4()
  // 同一次 render 提交天空，避免多做一次 MSAA resolve。
  const skyMesh = new THREE.Mesh(tri, M.sky); skyMesh.frustumCulled = false; scene.add(skyMesh)
  const worldPass = (c, t, all = false) => {
    U.uEye.value.setFromMatrixPosition(c.matrixWorld); order(U.uEye.value, c, all)
    P.iVP.value.copy(vp).invert()
    R.setRenderTarget(t); R.clearDepth(); R.render(scene, c)
  }
  const shift = { dx: 0, dy: 0, chapter: 0, local: 0 }
  const project = () => {
    cam.updateProjectionMatrix()
    const m = cam.projectionMatrix
    m.elements[8] -= shift.dx; m.elements[9] -= shift.dy
    cam.projectionMatrixInverse.copy(m).invert(); cam.updateMatrixWorld()
  }
  const E = { shift, raw, R, scene, cam, U, P, actor, low, phone, size, get aspect() { return W / Hh }, get w() { return W }, get h() { return Hh }, world: w, get scale() { return scale }, get gpu() { return timer.time }, setScale,
    begin() { cnt = 0 },
    async warm() {
      const shaders = new THREE.Scene()
      for (const m of [M.air, M.blur, M.down, M.up, M.out]) shaders.add(new THREE.Mesh(tri, m))
      const tmp = new THREE.WebGLRenderTarget(8, 8, { type: rt.texture.type, format: rt.texture.format, samples: rt.samples })
      project(); ag.instanceCount = cnt
      const hidden = []
      scene.traverse(m => { if (m.frustumCulled) { hidden.push(m); m.frustumCulled = false } })
      try {
        R.setRenderTarget(tmp)
        await Promise.all([R.compileAsync(scene, cam), R.compileAsync(shaders, fc)])
        worldPass(cam, tmp, true)
      } finally {
        for (const m of hidden) m.frustumCulled = true
        R.setRenderTarget(null); tmp.dispose()
      }
    },
    render(t) { timer.begin(); U.uT.value = t; ag.instanceCount = cnt; if (cnt) { upload(iM); upload(iC); upload(iE) } project()
      if (ref) { const y = cfg.mirror; U.uRefOn.value = 0; U.uRef.value = blank; U.uClip.value = y + 0.02; mc.copy(cam, false); mc.projectionMatrix.copy(cam.projectionMatrix); const F = reflection.set(1, 0, 0, 0, 0, -1, 0, 2 * y, 0, 0, 1, 0, 0, 0, 0, 1); mc.matrixAutoUpdate = false; mc.matrixWorldAutoUpdate = false; mc.matrixWorld.copy(F).multiply(cam.matrixWorld); mc.matrixWorldInverse.copy(mc.matrixWorld).invert(); worldPass(mc, ref); U.uClip.value = -1e4; U.uRef.value = ref.texture; U.uRefOn.value = 1; U.uRes.value.set(rt.viewport.z, rt.viewport.w); U.uMirrorScale.value.copy(ref.ratio) }
      worldPass(cam, rt); if (E.after) E.after(rt)
      if (P.uFogA.value > 0) { P.uFrame.value = (P.uFrame.value + 1) % 1024; P.tB.value = rt.depthTexture; pass(M.air, air1, rt); pass(M.blur, air2, air1) } else { R.setRenderTarget(air2); R.setClearColor(0, 1); R.clear() }
      for (let i = 0; i < bl.length; i++) pass(M.down, bl[i], i ? bl[i - 1] : rt, i ? 0 : cfg.bloomAt ?? 0.9)
      for (let i = bl.length - 1; i > 0; i--) pass(M.up, bl[i - 1], bl[i], i === 1 ? 0.5 : i === 2 ? 0.55 : 0.6)
      P.tC.value = air2.texture; P.tD.value = bl[0].texture; pass(M.out, null, rt); timer.end() } }
  return E
}
export function rig(E, stops, o = {}) {
  const Q = new URLSearchParams(location.search), lock = Q.has('p') ? +Q.get('p') : null, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; let p = lock ?? 0, v = 0, x = p, rest = 0, mx = 0, my = 0, sx = 0, sy = 0
  const w = matchMedia('(pointer: coarse)').matches ? 11 : 7.5, h = 1 / 240
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mx = (e.clientX / innerWidth) * 2 - 1; my = (e.clientY / innerHeight) * 2 - 1 } })
  const state = pose(), right = new V3(), up = new V3()
  let aspect = 0, path, distance = 0, vel = 0, shown = p, speed = 0
  const evaluate = (pos, t) => {
    const { e, t: g, q } = path.at(pos, state)
    const sway = reduce || lock !== null ? 0 : o.sway ?? .03
    if (sway) {
      const l = e.distanceTo(g) * sway
      right.set(1, 0, 0).applyQuaternion(q)
      e.addScaledVector(right, l * (sx + Math.sin(t * .23) * .22))
      e.y += l * .6 * (-sy + Math.sin(t * .31) * .2)
    }
    if (o.minY) e.y = Math.max(o.minY, e.y)
  }
  const want = () => { const H = document.documentElement.scrollHeight - innerHeight; return H > 0 ? clamp(scrollY / H) : 0 }
  return { get p() { return shown }, get v() { return speed }, lock, reduce, want, step(dt, t, seek) {
    if (seek != null) { p = x = clamp(seek); v = rest = 0 }
    else if (lock !== null) p = lock
    else {
      const target = want()
      if (reduce) { p = x = target; v = rest = 0 }
      else {
        rest += dt
        while (rest >= h) {
          v += (w * w * (target - x) - 2 * w * v) * h
          x += v * h; rest -= h
        }
        // 补足小步之间的余量，避免 60 Hz 以外出现四步、五步交替的抖动。
        p = clamp(x + rest * v)
        if (Math.abs(target - x) < 1e-7 && Math.abs(v) < 1e-6) { p = x = target; v = 0 }
      }
    }
    sx += (mx - sx) * (1 - Math.exp(-dt * 3)); sy += (my - sy) * (1 - Math.exp(-dt * 3))
    if (aspect !== E.aspect) {
      aspect = E.aspect; path = track(stops, aspect); distance = path.distance(shown); vel = 0
    }
    const goal = path.distance(p), prev = shown
    if (reduce || lock !== null || !dt) { shown = p; distance = goal; vel = 0 }
    else {
      // 长坡上滚一小格就要走十几格，所以再限一道加速度。按秒算，不同刷新率手感一样；离得远时按剩余路程提前刹车
      const gap = goal - distance, acc = 2100, top = Math.sqrt(2 * acc * Math.abs(gap))
      vel = clamp(clamp(gap / dt, -top, top), vel - acc * dt, vel + acc * dt)
      distance = clamp(distance + vel * dt, 0, path.length)
      shown = path.progress(distance)
      if (Math.abs(distance - goal) < .0005 && Math.abs(vel) < .02) { shown = p; distance = goal; vel = 0 }
    }
    evaluate(shown, t)
    speed = dt && !reduce ? (shown - prev) / dt : 0
    const c = E.cam
    c.position.copy(state.e); c.quaternion.copy(state.q); c.fov = state.f
    if (!reduce && lock === null && (o.sway !== 0 || o.minY)) {
      c.up.copy(up.set(0, 1, 0).applyQuaternion(state.q)); c.lookAt(state.t)
    }
    panel(shown, aspect, E.shift, reduce)
    return shown
  } }
}
export function run(E, r, frame, o = {}) {
  let last = 0, t = 0, paused = !!document.querySelector('dialog[open]'), ready = false
  const adjust = quality(E), Q = new URLSearchParams(location.search), fixed = Q.has('t') ? +Q.get('t') : null
  const info = { v: 0, chapter: 0, local: 0 }
  const update = (dt, seek) => {
    const p = r.step(dt, t, seek)
    info.v = r.v; info.chapter = E.shift.chapter; info.local = E.shift.local
    E.P.uShade.value.set(info.chapter === 0 ? info.local : 0, info.chapter === 5 ? info.local : 0)
    E.begin(); frame(p, t, dt, info)
  }
  const tick = now => {
    if (paused) return
    const ms = last ? now - last : 0, dt = Math.min(.1, ms / 1000 || 1 / 60)
    last = now; t = fixed ?? t + dt
    update(dt); E.render(t)
    if (fixed === null) adjust(now, ms)
  }
  on('sheet', ({ open }) => {
    if (paused === !!open) return
    paused = !!open; last = 0
    if (ready) E.R.setAnimationLoop(paused ? null : tick)
  })
  window.__scene = {
    get p() { return r.p }, get v() { return r.v }, scale: () => E.scale, E,
    draw(p, tt = 20) { if (!paused && ready) { t = tt; update(0, p); E.render(t) } }
  }
  const start = async () => {
    t = fixed ?? 0; update(0)
    await E.warm()
    E.render(t)
    // 等首帧和所有上传都完成，轮询栅栏不阻塞主线程。
    const gl = E.R.getContext(), fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (fence) {
      gl.flush()
      while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise(requestAnimationFrame)
      gl.deleteSync(fence)
    }
    document.body.classList.add('live'); window.__ready = ready = true
    if (!paused) E.R.setAnimationLoop(tick)
  }
  start().catch(boot)
}
export const boot = (e) => { console.error(e); document.body.classList.add('still') }

// 自动滚到某一处，手一动就停
export function glide(p, secs, done) { const H = document.documentElement.scrollHeight - innerHeight, a = scrollY, b = p * H, t0 = performance.now(); let go = true; const stop = () => { go = false; for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) removeEventListener(e, stop) }; for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(e, stop, { passive: true }); const f = (n) => { if (!go) return; const u = clamp((n - t0) / 1000 / secs), k = secs > 6 ? u + (Math.sin(u * 6.2832) * -0.02) : u * u * (3 - 2 * u); scrollTo(0, a + (b - a) * k); u < 1 ? requestAnimationFrame(f) : (stop(), done && done()) }; requestAnimationFrame(f); return stop }
