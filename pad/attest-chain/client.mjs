import {createRequire} from 'node:module'
import {compress,hex} from './collateral.mjs'
export const kit=createRequire(new URL('../launch/package.json',import.meta.url))('@solana/kit')
export const bytes=address=>Buffer.from(kit.getAddressEncoder().encode(address))
export const address=bytes=>kit.getAddressDecoder().decode(bytes)
export const ID=address(Buffer.from('Selora-LiteSVM-Machine-Registry!'))
const R1='Secp256r1SigVerify1111111111111111111111111'
const SYS='11111111111111111111111111111111'
const IX='Sysvar1nstructions1111111111111111111111111'
const meta=(address,role=0)=>({address,role})
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b}
const pda=async(...seeds)=>(await kit.getProgramDerivedAddress({programAddress:ID,seeds}))[0]
export const registry=(machine,compose)=>pda('machine',bytes(machine),hex(compose))
export const snapshot=nonce=>pda('intel',hex(nonce))
const order=0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
function p256(key,sig,msg){
  const s=BigInt('0x'+sig.subarray(32).toString('hex'))
  const low=s<=order/2n?sig:Buffer.concat([sig.subarray(0,32),hex((order-s).toString(16).padStart(64,'0'))])
  const data=Buffer.concat([Buffer.of(1,0),...[49,65535,16,65535,113,msg.length,65535].map(u16),key,low,msg])
  return {programAddress:R1,accounts:[],data}
}
function instruction(op,accounts,...parts){
  return {programAddress:ID,accounts,data:Buffer.concat([Buffer.of(op),...parts])}
}
function eventBytes(e){
  if(e.version!==1 || e.imr!==3 || e.event_type!==0x08000001 || !/^(?:[0-9a-f]{2})*$/.test(e.event_payload))
    throw Error('Unsupported event encoding')
  const name=Buffer.from(e.event),payload=hex(e.event_payload)
  if(name.length>255) throw Error('Invalid event')
  return Buffer.concat([Buffer.of(name.length),u16(payload.length),name,payload])
}
export async function signed(blockhash,payer,ix,extra=[]){
  const m=kit.pipe(kit.createTransactionMessage({version:'legacy'}),
    m=>kit.setTransactionMessageFeePayer(payer.address,m),
    m=>kit.setTransactionMessageLifetimeUsingBlockhash({blockhash,lastValidBlockHeight:999999n},m),
    m=>kit.appendTransactionMessageInstructions(ix,m))
  const tx=await kit.signTransactionWithSigners([payer,...extra],kit.compileTransaction(m))
  const data=Buffer.from(kit.getTransactionEncoder().encode(tx))
  if(data.length>1232) throw Error('Oversize transaction: '+data.length)
  return data
}
export async function client(payer,f,snap){
  const {proof,policy}=f, q=hex(proof.intel_quote)
  const stage=await pda('stage',bytes(payer.address)),record=await registry(proof.machine,policy.composeHash)
  const receipt=await snapshot(f.nonce)
  const p=meta(payer.address,3),a=meta(stage,1),s=meta(receipt),sys=meta(SYS),ix=meta(IX)
  const ak=compress(q.subarray(700,764))
  const qe=p256(snap.key,q.subarray(1154,1218),q.subarray(770,1154))
  const td=p256(ak,q.subarray(636,700),q.subarray(0,632))
  const events=proof.event_log.map(eventBytes)
  const plan=[['暂存 + 上传 0',[instruction(1,[p,a,sys],u16(q.length),q.subarray(0,980))]]]
  for(let i=980;i<q.length;i+=1010)
    plan.push(['上传 '+i,[instruction(2,[p,a],u16(i),q.subarray(i,i+1010))]])
  plan.push(['QE',[qe,instruction(3,[p,a,s,ix])]],
    ['Quote',[td,instruction(4,[p,a,s,ix],bytes(proof.machine),hex(proof.box),hex(proof.request_nonce))]])
  for(let i=0;i<events.length;){
    const limit=Buffer.alloc(5)
    limit[0]=2
    limit.writeUInt32LE(400000,1)
    const budget={programAddress:'ComputeBudget111111111111111111111111111111',accounts:[],data:limit}
    const first=i,batch=[]
    let length=0
    while(i<events.length && i-first<12 && length+events[i].length<=960){
      length+=events[i].length
      batch.push(events[i++])
    }
    if(!batch.length) throw Error('Oversize event')
    plan.push(['RTMR3 '+(first+1),[budget,instruction(5,[p,a],...batch)]])
  }
  const info=snap.identity
  const signer=hex('0243451bcc73c9d5917caf766e61af3fe98087dd4f13257b261e851897799dd13d')
  const identity=p256(signer,hex(info.signature),Buffer.from(JSON.stringify(info.enclaveIdentity)))
  plan.push(['登记',[identity,instruction(6,[p,a,s,meta(record,1),sys,ix])]])
  return {plan,stage,record,receipt,abort:[instruction(7,[p,a])],
    publish:([x,y],body=snap.body)=>[instruction(0,[p,meta(receipt,1),meta(x.address,2),meta(y.address,2),sys],body)],
    dispute:(x,digest)=>[instruction(8,[meta(receipt,1),meta(x.address,2)],digest)],
    newer:[identity,instruction(9,[meta(receipt,1),ix])]}
}
export function decode(data){
  if(data.length!==229 || data[0]!==1) throw Error('Invalid registration')
  const h=(i,j)=>data.subarray(i,j).toString('hex')
  return {machine:address(data.subarray(1,33)),composeHash:h(33,65),appId:h(65,85),bootHash:h(85,117),
    verifiedAt:Number(data.readBigInt64LE(117)),snapshot:address(data.subarray(125,157)),
    quoteSha256:h(157,189),nextUpdate:Number(data.readBigInt64LE(189)),nonce:h(197,229)}
}
