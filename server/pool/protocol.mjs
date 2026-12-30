import { keccak_256 } from '@noble/hashes/sha3'
import { base58, unbase58 } from '../../app/pool/wire.mjs'

const messages = {
  INVALID_INPUT: 'The request is invalid.', BODY_LIMIT: 'The request exceeds the size limit.',
  INVALID_PROOF: 'The proof failed verification.', STATEMENT: 'The order does not match the public inputs.',
  ALREADY_SPENT: 'An input has already been spent.', UNKNOWN_ROOT: 'The specified root is unavailable.',
  RELAY_OFF: 'The relay is unavailable.', RELAY_LOW: 'The relay has insufficient funds.',
  RELAY_FEE: 'The relay fee is below the current minimum.', EXPIRED: 'The order has expired.',
  EXECUTOR: 'The executor does not match the relay.', CANCEL_KEY: 'The cancellation credential is invalid.',
  NOT_HELD: 'The order cannot be cancelled.', NOT_FOUND: 'The requested resource does not exist.',
  BUSY: 'The relay is at capacity.', SYNC: 'The event index is not synchronized.',
  DUPLICATE: 'An order already reserves this input.', MINIMUM: 'The minimum output requirement was not met.',
  TRIGGER: 'The trigger condition has not been met.', REVERT: 'The transaction failed simulation.',
  RPC_UNAVAILABLE: 'The RPC service is unavailable.', METHOD: 'This method is not supported.',
  STORAGE: 'Persistent storage is unavailable.', QUOTE: 'The required price is unavailable.'
}
export function fault(code, status = 422) {
  return Object.assign(Error(messages[code] || messages.RPC_UNAVAILABLE), { code, status })
}
export function check(ok, code = 'INVALID_INPUT', status = 422) { if (!ok) throw fault(code, status) }
export function publicError(e) {
  const code = Object.hasOwn(messages, e?.code) ? e.code : 'RPC_UNAVAILABLE'
  return [{ error: { code, message: messages[code] } }, e?.status >= 400 && e.status < 600 ? e.status : 503]
}
export const hash = a => Buffer.from(keccak_256(a))
export const bin = h => Buffer.from(h, 'hex')
export const hex = a => Buffer.from(a).toString('hex')
export const fixed = (s,n) => typeof s === 'string' && s.length === n*2 && /^[\da-f]+$/.test(s)
export const zero = '1'.repeat(32)
export function parseOrder(h) {
  const b = bin(h), kind = [null,'trade','exit','meter'][b[0]]
  check(kind && b.length === [0,155,93,163][b[0]])
  let i = 1
  const take = n => b.subarray(i,(i += n)), key = () => base58(take(32)), digest = () => hex(take(32))
  const u32 = () => take(4).readUInt32LE(), u64 = () => take(8).readBigUInt64LE(), time = () => Number(take(8).readBigInt64LE())
  const o = { kind }
  if (kind === 'trade') {
    Object.assign(o,{ assetIn:u32(), amountIn:u64(), assetOut:u32(), minOut:u64(), deadline:time(),
      venue:b[i++], pool:key(), triggerKind:b[i++], triggerPrice:u64() + (u64()<<64n) })
    check(o.assetIn && o.assetOut && (o.assetIn===1)!==(o.assetOut===1) && o.minOut && o.amountIn &&
      o.venue>=1 && o.venue<=3 && o.pool!==zero && o.triggerKind<=2 && (!o.triggerKind || o.triggerPrice))
  } else if (kind === 'exit') {
    Object.assign(o,{ asset:u32(), amount:u64(), recipient:key(), deadline:time() })
    check(o.asset && o.recipient!==zero)
  } else {
    Object.assign(o,{ amount:u64(), root:digest(), units:take(2).readUInt16LE(), unitLamports:u64(), payee:key(), expiresAt:time() })
    check(o.units && o.units<=4096 && o.unitLamports && o.payee!==zero && !/^0+$/.test(o.root))
  }
  o.executor=key()
  o.relayFee=u64()
  if (kind !== 'exit') o[kind==='trade'?'partialOut':'partialRefund']=digest()
  if (kind !== 'trade') check(o.amount > o.relayFee)
  if (kind === 'meter') check(o.amount===o.relayFee+BigInt(o.units)*o.unitLamports)
  check(Number.isSafeInteger(o.deadline ?? o.expiresAt))
  return o
}
export function statement(programId, kind, x, feeBps, payer, now, memoSize=60, resume=false) {
  check(x && Object.keys(x).sort().join(',')==='memos,order,proof,publicInputs' && fixed(x.publicInputs,328) &&
    typeof x.proof==='string' && x.proof.length<=384000 && fixed(x.proof,x.proof.length>>1) &&
    fixed(x.order,({trade:155,exit:93,meter:163})[kind]) && Array.isArray(x.memos) &&
    x.memos.length===(kind==='exit'?2:3) && x.memos.every(m=>fixed(m,memoSize)))
  const o=parseOrder(x.order), p=bin(x.publicInputs), limb=i=>p.readBigUInt64LE(8*i), digest=i=>hex(p.subarray(i*8,i*8+32))
  check(o.kind===kind)
  check(o.executor===payer || o.executor===zero,'EXECUTOR')
  if(!resume) check((o.expiresAt ?? o.deadline)>now,'EXPIRED')
  const ext=hash(Buffer.concat([Buffer.from('selora:1'),unbase58(programId),bin(x.order),
    ...[0,1,2].map(i=>hash(bin(x.memos[i]??'')))]))
  for(let i=0;i<41;i++) check(limb(i)<0xffffffff00000001n,'STATEMENT')
  for(let i=0;i<8;i++) check(limb(8+i)===BigInt(ext.readUInt32LE(i*4)),'STATEMENT')
  check(limb(0)===BigInt(o.assetIn ?? o.asset ?? 1) && !limb(1) && !limb(2) && limb(3)<=BigInt(Math.floor(now/86400)) &&
    limb(4)<=0xffffffffn && limb(5)<=0xffffffffn && !limb(6) && limb(4)+(limb(5)<<32n)===(o.amountIn??o.amount) &&
    limb(7)===BigInt(feeBps) && limb(40)<=0xffffffffn && (kind==='exit' || digest(36)===(o.partialOut??o.partialRefund)), 'STATEMENT')
  if(o.assetIn===1) check(o.amountIn>o.relayFee+o.amountIn*BigInt(feeBps)/10000n)
  const nfs=[digest(20),digest(24)]
  check(nfs[0].slice(0,32)!==nfs[1].slice(0,32),'ALREADY_SPENT')
  return {id:hex(ext),o,nfs,root:digest(16),tree:Number(limb(40)),change:[digest(28),digest(32)],body:x}
}
