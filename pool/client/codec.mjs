export function fail(code){throw Object.assign(new Error(code),{code})}
const digits=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'))
export function hex(a){
  let s='0x'
  for(const b of a)s+=digits[b]
  return s
}
export function bytes(x,n){
  if(x instanceof Uint8Array){
    if(n!=null&&x.length!==n)fail('SIZE')
    return x
  }
  if(typeof x!=='string')fail('HEX')
  if(n!=null&&x.length>2*n+2)fail('SIZE')
  const h=x.startsWith('0x')?x.slice(2):x
  if(h.length%2||n!=null&&h.length!==2*n||!/^[0-9a-f]*$/i.test(h))fail('HEX')
  const b=new Uint8Array(h.length/2)
  for(let i=0;i<b.length;i++)b[i]=parseInt(h.slice(i*2,i*2+2),16)
  return b
}
export function integer(x){
  if(typeof x==='bigint'||Number.isSafeInteger(x)||typeof x==='string'&&x.length<=42&&/^-?[0-9]+$/.test(x))return BigInt(x)
  fail('INTEGER')
}
export function uint(x,bits){
  const t=integer(x)
  if(t<0n||t>=1n<<BigInt(bits))fail('RANGE')
  return t
}
export function le(x,n){
  let t=uint(x,n*8)
  const b=new Uint8Array(n)
  for(let i=0;i<n;i++,t>>=8n)b[i]=Number(t&255n)
  return b
}
export function join(...list){
  const b=new Uint8Array(list.reduce((n,v)=>n+v.length,0))
  let off=0
  for(const a of list){b.set(a,off);off+=a.length}
  return b
}
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function address(a){
  if(typeof a!=='string'||a.length>44||a.startsWith('0x'))return bytes(a,32)
  if(a.length<32)fail('ADDRESS')
  let x=0n
  for(const c of a){
    const i=alphabet.indexOf(c)
    if(i<0)fail('ADDRESS')
    x=x*58n+BigInt(i)
  }
  const b=le(x,32).reverse()
  let n=0
  while(b[n]===0)n++
  if(a.match(/^1*/)[0].length!==n)fail('ADDRESS')
  return b
}
export function assetId(x){
  const id=uint(x,32)
  if(!id)fail('ASSET')
  return id
}
