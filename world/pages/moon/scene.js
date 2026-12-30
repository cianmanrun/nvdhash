import { load, make, rig, run, boot } from './engine.js'
import { on, emit } from './bus.js'
import { CHAPTERS } from './chapters.js'
import { crew } from './crew.js'
import { KEYS } from './camera.js'
import { acts, listen } from './acts.js'

const SKY = `
vec3 relief(vec2 p){
 vec2 i=floor(p), f=p-i, u=f*f*(3.-2.*f), g=6.*f*(1.-f);
 float a=h21(i), b=h21(i+vec2(1,0)), c=h21(i+vec2(0,1)), d=h21(i+1.);
 return vec3(mix(mix(a,b,u.x),mix(c,d,u.x),u.y),g*vec2(mix(b-a,d-c,u.y),mix(c-a,d-b,u.x)));
}
vec3 soil(vec2 q,float t){
 vec3 a=relief(q*.5), b=relief(q*.125), c=relief(q*.025);
 float fine=1.-smoothstep(250.,850.,t);
 float v=(a.x-.5)*.22*fine+b.x*.28+c.x*.72;
 vec2 g=a.yz*.09*fine+b.yz*.12+c.yz*.26;
 vec2 cell=floor(q/144.), p=fract(q/144.)-.5;
 float size=.13+.21*h21(cell); p-=(vec2(h21(cell+5.),h21(cell-3.))-.5)*.26;
 float r=length(p)/size;
 if(r<1.35){
   float rim=1.-smoothstep(.0,.35,abs(r-1.));
   v+=rim*.26-.31*(1.-smoothstep(.35,1.,r));
   g+=p/max(.001,length(p))*(r<1.? .76*r*r:-.36*rim);
 }
 vec3 reg=vec3(.485,.491,.485), regL=vec3(.672,.672,.651), regD=vec3(.235,.242,.254);
 vec3 al=mix(mix(regD,reg,smoothstep(.04,.45,v)),regL,smoothstep(.56,.95,v));
 vec3 n=normalize(vec3(-g.x,1.,-g.y));
 float lit=max(0.,dot(n,normalize(vec3(-.72,.50,.36))));
 return al*(vec3(.14,.15,.18)+vec3(2.15,2.1,2.02)*lit)*mix(1.,.23,smoothstep(245.,1400.,t));
}
vec3 sky(vec3 d){
 float h=d.y, az=atan(d.x,-d.z);
 vec3 c=vec3(.006,.0065,.009);
 const float G0=44.;
 bool land=false;
 if(h<.19){
   vec2 ray=d.xz/max(length(d.xz),.001);
   float slope=h/max(length(d.xz),.001);
   for(int k=0;k<3;k++){
     float i=float(k), dist=680.+i*590.;
     float y=slope+(uEye.y-G0)/dist;
     if(y<0.) break;
     vec2 p=ray*(9.+i*3.)+uEye.xz*(9.+i*3.)/dist+43.*i;
     vec3 a=relief(p), b=relief(p*3.7), f=relief(p*12.);
     float peak=.003+i*.014+.061*a.x*a.x+.023*b.x+.006*f.x;
     if(y<peak){
       float depth=peak-y;
       vec2 v=p*4.6+ray*depth*34.;
       vec3 g=relief(v), j=relief(v*3.6);
       vec2 flank=a.yz*a.x+b.yz*.4+f.yz*.18+.56*g.yz+.21*j.yz;
       float light=smoothstep(-.29,.53,dot(flank,vec2(.72,-.36))+.16);
       float al=mix(.07,.34,light)*(.65+.3*g.x+.3*j.x);
       vec3 foot=vec3(.399,.402,.412)*mix(1.,.23,smoothstep(245.,1400.,dist));
       c=mix(foot,mix(vec3(al),vec3(.115,.122,.141),.14+i*.32),smoothstep(0.,.024,y));
       land=true;
       break;
     }
   }
   if(!land && h<0. && uEye.y>G0){
     float t=(G0-uEye.y)/min(-.0001,d.y);
     vec2 q=uEye.xz+d.xz*t;
     c=soil(q,t);
     land=true;
   }
 }
 if(!land){
 vec2 s=vec2(az,asin(h))*165., si=floor(s), sf=fract(s)-.5;
 float q=h21(si);
 if(q>.984) c+=vec3(.93,.96,1.)*step(max(abs(sf.x),abs(sf.y)),.1+.13*fract(q*91.))*(.45+.24*sin(uT*1.6+q*84.));
 vec2 m=vec2((az-.355)*cos(h),asin(h)-.179);
 float r=length(m);
 if(r<.087){
   vec2 u=(floor(m*215.)+.5)/(.087*215.);
   vec3 n=vec3(u,sqrt(max(0.,1.-dot(u,u))));
   float lit=clamp(dot(n,normalize(vec3(-.74,.37,.55)))*1.24+.04,0.,1.);
   vec2 p=vec2(atan(n.x,n.z)+uT*.004,n.y)*3.4+3.;
   float a=.57*relief(p).x+.28*relief(p*2.1).x+.15*relief(p*4.4).x;
   float cl=smoothstep(.48,.71,relief(p*vec2(1.3,4.)+7.).x*.65+.35*a);
   vec3 k=mix(mix(vec3(.06,.2,.39),vec3(.29,.36,.32),step(.57,a)),vec3(1.05),cl*.86);
   c=k*lit*1.18+vec3(.025,.038,.062)*(1.-n.z);
 } else if(r<.19) c+=vec3(.045,.086,.17)*exp(-max(0.,r-.087)*68.);
 }
 return c;
}
vec3 fogCol(vec3 d){ return vec3(.115,.119,.125); }
float airD(vec3 p){ return 1.; }`

const MAT = `void matfn(inout vec3 c,vec3 w,vec3 n,int id,vec2 uv,vec3 light){
 float edge=min(min(w.x,320.-w.x),min(w.z,300.-w.z));
 if(edge<25. && n.y>.5 && w.y<50.) c=mix(soil(w.xz,length(w-uEye)),c,smoothstep(0.,25.,edge));
}`
async function start() {
  const w = await load('./world.bin'), E = make(document.getElementById('c'), w, { sky: SKY, mat: MAT, gcol: [1, 0.9, 0.8], fogK: 0.0006, fogS: 350, air: 0.0006, exposure: 0.9, bloom: 0.12, bloomAt: 1.6, vig: 0.22, sat: 1.06, far: 5000, near: 1 })
  const r = rig(E, KEYS, { sway: 0.006 })
  const chapters = CHAPTERS.map((c, index) => ({ index, id: c.id }))
  let last = -1
  listen(on)
  run(E, r, (p, t, dt, info) => {
    if (last !== info.chapter) { last = info.chapter; emit('chapter', chapters[last]) }
    crew(E.actor, w.marks.bots, t)
    acts(E.actor, p, t)
    if (window.__ui) window.__ui(p, info)
  })
}
start().catch(boot)
