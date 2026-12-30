import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {verify} from '../machine/client/verify.js'
import {pem,fields,one} from '../machine/client/cert.js'

export const hex=x=>Buffer.from(x,'hex')
export const hash=(...parts)=>{
  const h=createHash('sha256')
  for(const p of parts) h.update(p)
  return h.digest()
}
export const i64=n=>{const b=Buffer.alloc(8);b.writeBigInt64LE(BigInt(n));return b}
export const compress=xy=>Buffer.concat([Buffer.of(2+(xy[63]&1)),xy.subarray(0,32)])
const seconds=s=>Math.floor(Date.parse(s)/1000)
function crlTimes(der){
  const [tbs]=fields(one(der,48))
  return fields(tbs.v).slice(3,5).map(({tag,v})=>{
    let s=Buffer.from(v).toString()
    if(tag===23) s=(s[0]>='5'?'19':'20')+s
    if(!/^\d{14}Z$/.test(s)) throw Error('Unsupported CRL time')
    return seconds(s.replace(/^(....)(..)(..)(..)(..)(..)Z$/,'$1-$2-$3T$4:$5:$6Z'))
  })
}

// 只在离线演练的独立 Node 进程内重放时间与四个 HTTP 回包。沿用产品验证器，缺材料即失败。
export async function review(f){
  const raw=readFileSync('fixtures/intel.json'),seen=seconds(f.fetchedAt)
  const cache=JSON.parse(raw), clock=Date.now, net=globalThis.fetch
  const reviewed=Math.max(seen,...Object.values(cache).map(r=>seconds(r.headers.date)))
  try {
    globalThis.fetch=async url=>{
      if(!Object.hasOwn(cache,url)) throw Error('Missing offline collateral')
      const {headers,data}=cache[url]
      return new Response(Buffer.from(data,'base64'),{headers})
    }
    Date.now=()=>reviewed*1000
    if(f.proof.simulator!==false || f.proof.gpu || f.policy.simulator || f.policy.publicKey!==f.proof.machine)
      throw Error('Expected a production CPU attestation')
    await verify(f.proof,f.nonce,f.policy)
  } finally {
    Date.now=clock
    globalThis.fetch=net
  }
  const q=hex(f.proof.intel_quote), start=1226+q.readUInt16LE(1218)
  const certs=q.subarray(start,636+q.readUInt32LE(632))
  const chain=pem(certs.toString()), key=compress(Buffer.from(chain[0].spki).subarray(-64))
  const times=chain.map(c=>[c.from/1000,c.to/1000])
  let identity,info
  for(const [url,{data,headers}] of Object.entries(cache)){
    const b=Buffer.from(data,'base64')
    if(url.includes('rootcacrl')) times.push(crlTimes(hex(b.toString())))
    else if(url.includes('pckcrl')) times.push(crlTimes(b))
    else {
      const obj=JSON.parse(b), body=obj.tcbInfo??obj.enclaveIdentity
      if(obj.enclaveIdentity) identity=obj
      else info=body
      const header=headers['sgx-enclave-identity-issuer-chain']??headers['tcb-info-issuer-chain']
      times.push([seconds(body.issueDate),seconds(body.nextUpdate)],
        ...pem(decodeURIComponent(header)).map(c=>[c.from/1000,c.to/1000]))
    }
  }
  if(times.length!==11 || !identity || !info) throw Error('Incomplete collateral')
  const from=Math.max(...times.map(t=>t[0])),until=Math.min(...times.map(t=>t[1]))
  if(!(from<=seen && reviewed<until)) throw Error('Expired collateral')
  const qe=identity.enclaveIdentity
  const body=Buffer.concat([key,hash(certs),hash(q.subarray(48,168),q.subarray(770,1090)),hash(raw),
    i64(from),i64(until),i64(seen),hex(f.nonce),Buffer.from(qe.issueDate),hash(JSON.stringify(qe))])
  return {body,from,until,seen,reviewed,key,identity,summary:{from,until,seen,reviewed,fmspc:info.fmspc,
    tcbEvaluationDataNumber:info.tcbEvaluationDataNumber,qeEvaluationDataNumber:qe.tcbEvaluationDataNumber,
    intelSha256:hash(raw).toString('hex'),certSha256:hash(certs).toString('hex')}}
}
