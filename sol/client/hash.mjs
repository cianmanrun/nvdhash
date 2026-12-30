const rc='dd5743e7f2a5a5d9cb3a864e58ada44bffa2449ed32f8cdc42025f65d6bd13ee7889175e2550632334b98bb03d24b737bdcc535ecc4faa2a5b20ad869fc0d033f1dda5b9259dfcb427515210be112d594227d1718c766c3f26d333161a5bd79449b938957bf4b0264a56b5938b2136691120426b48c8353d6b323c3f10a56cadce57d6245ddca6b2b1fc8d402bba1eb1b5c5096ca959bd046db55cd306d31f7fc49d293a81cb96411ce55a4fe979719fa92e60a9d178a4d1002cc64973bcfd8ccea721cce82fb11be5b55eb8098ece814e30525c6f1ddd6643c6702827070987aca68430a7b5762a3674238634df9c9388cee1c825e33433de99ae8d74b57176014ef1197d3413469725e20825d07394fdb25aef2c5bae3bbe5402dc598c971e93a5711f04cdca3dc45a9a5b2f8fb97bfe8946a9249335452af997a27369091caa62c88e0b294011058eb9d810ce9f74b3cb23eced349ae4a3648177a77b4a8443153d905992d95df4e2a97cda44aa4b5baa2702b908682f082923bdf4f750d198ae09a325893803f8a6475077968838ceb0735bf00b2c5f0a1a5d953888e0722fcb190489f94475b5be06270dec69fc739cb934b09acf8b537750b75ec7f25be9dd318bae1f3961f7462137299efe1ab1f6b8eee9adb940bdebcc8a809dfe6b40fc1f791b1781133ac1c3362d0148649a016184bdb8aeba95f2394459fbc25e488897d85ff51f561140737ccb162218a7eeb9215866ed359bd2976fee49fcc9c0c8f0de580a3fcc4fb2dae6ee8fc793343a89f35f37395b223b525a77ca72c856ccb62574aaa918c4d507d8027af9eda080673cf0b7e95cf0184884eb70dcf8044f10b0cb3d5c69e9e3f7993938f1861b761c80e772f459606cec607a1b5fac14a0c2e1d45f03cd4eace8855398574ff905ca7103eff3e6f8c8f8d20862c059b524fe8bdd678e5afbb7865901a1ec41'.match(/.{16}/g).map(s=>BigInt('0x'+s))
const initial=rc.slice(0,32),final=rc.slice(32,64),inner=rc.slice(64)
const diagonal=[0xfffffffeffffffffn,0x0000000000000001n,0x0000000000000002n,0x7fffffff80000001n,0x0000000000000003n,0x7fffffff80000000n,0xfffffffefffffffen,0xfffffffefffffffdn]
const P = 0xffffffff00000001n
import {assetId,bytes,hex,fail,uint} from './codec.mjs'
function field(x){
  if(typeof x!=='bigint'||x<0n||x>=P)fail('FIELD')
  return x
}
function pack(xs){
  const v=new DataView(new ArrayBuffer(xs.length*8))
  xs.forEach((x,i)=>v.setBigUint64(8*i,field(x),true))
  return hex(new Uint8Array(v.buffer))
}
function unpack(x,n=4){
  const b=bytes(x,n*8),v=new DataView(b.buffer,b.byteOffset,b.length)
  return Array.from({length:n},(_,i)=>field(v.getBigUint64(8*i,true)))
}
function perm(left,right) {
  let x=[...left,...right]
  if(left.length!==4||right.length!==4)fail('WIDTH')
  x.forEach(field)
  const external = () => {
    const y = x.map((v, i) => {
      const j = i & 4, k = i & 3
      return x.slice(j, j + 4).reduce((s, t, l) => s + t * [2n,3n,1n,1n][(l - k) & 3], 0n)
    })
    x = y.map((v, i) => (2n * v + y[i ^ 4]) % P)
  }
  external()
  const full = constants => {
    for (let r = 0; r < 4; r++) {
      x = x.map((v, i) => (v + constants[r * 8 + i]) ** 7n % P)
      external()
    }
  }
  full(initial)
  for (const c of inner) {
    x[0] = (x[0] + c) ** 7n % P
    const sum = x.reduce((a, b) => a + b)
    x = x.map((v, i) => (sum + v * diagonal[i]) % P)
  }
  full(final)
  return x
}
const compress=(a,b)=>pack(perm(unpack(a),unpack(b)).slice(4))
const zero = [pack([0n,0n,0n,0n])]
for (let i = 0; i < 20; i++) zero.push(compress(zero[i], zero[i]))

export function limbs(x,bits,n){
  x=uint(x,bits*n)
  const width=BigInt(bits)
  return Array.from({length:n},(_,i)=>(x>>(BigInt(i)*width))&((1n<<width)-1n))
}
const lo=(a,b)=>perm(a,b).slice(0,4), tag=t=>[0n,0n,0n,t]
export const owner=sk=>lo(sk,tag(1n))
export const partial=(pk,rho)=>pack(lo(pk,[...rho,2n]))
export const token=(asset,unlockDay=0)=>[assetId(asset),0n,0n,uint(unlockDay,32)]
export const leaf=(part,asset,value,unlockDay=0)=>pack(lo(lo(token(asset,unlockDay),[...limbs(value,32,2),0n,4n]),perm(unpack(part),tag(3n)).slice(4)))
const nullifier=(sk,coin,index,tree,day,t)=>pack(lo(unpack(coin),perm(sk,[uint(index,20),uint(tree,32),uint(day,32),t]).slice(4)))
export const nf=(sk,coin,index,tree)=>nullifier(sk,coin,index,tree,0,5n)
export const dayNf=(sk,coin,index,tree,day)=>nullifier(sk,coin,index,tree,day,6n)
export function merkle(leaves,index=0){
  if(!Array.isArray(leaves)||leaves.length>2**20)fail('TREE')
  index=Number(uint(index,20))
  let layer=leaves.slice(),path=[]
  for(let j=0;j<20;j++){
    if(layer.length%2)layer.push(zero[j])
    path.push(layer[index^1]??zero[j])
    let next=[]
    for(let k=0;k<layer.length;k+=2)next.push(compress(layer[k],layer[k+1]))
    layer=next
    index>>=1
  }
  return {root:layer[0]??zero[20],path}
}
export {P,pack,unpack,zero,compress}
