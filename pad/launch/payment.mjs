import {getTransferSolInstruction,SYSTEM_PROGRAM_ADDRESS} from '@solana-program/system'
import {DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS as DBC,INITIALIZE_VIRTUAL_POOL_WITH_SPL_TOKEN_DISCRIMINATOR as INIT} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {MEMO,prefix,unpack} from './common.mjs'
import {parseMemo} from './card.mjs'
import {BUDGET} from './priority.mjs'

const positive=n=>Number.isSafeInteger(n) && n>0
export function prepayment(settings,commitment,estimateBytes) {
  const rule=settings.fee.prepay
  if (!rule?.enabled) return {lamports:0}
  // 出生证不含大小。正式签发和验链只能按后台核准值，客户端字节数仅用于估算。
  const {days,lamportsPerGbDay}=rule
  const bytes=rule.fileBytesByCommitment?.[commitment] ?? estimateBytes ?? rule.fileBytes
  if (![bytes,days,lamportsPerGbDay].every(positive))
    throw RangeError('The file size, billing period and daily rate must be positive integers.')
  const gb=Math.ceil(bytes/1e9), lamports=gb*days*lamportsPerGbDay
  if(!positive(lamports)) throw RangeError('The prepayment exceeds the supported limit.')
  return {gb,days,lamportsPerGbDay,lamports,memo:'selora:prepay:'+gb}
}

export function prepayInstructions(cost,payer,recipient) {
  if(!cost.lamports) return []
  if(!recipient || payer.address===recipient) throw RangeError('The platform must receive payment from a different account.')
  return [getTransferSolInstruction({source:payer,destination:recipient,amount:BigInt(cost.lamports)}),
    {programAddress:MEMO,data:new TextEncoder().encode(cost.memo)}]
}

// 一条付款指令只能对应一个用途。核对原始 System 指令和平台实际净增，拒绝同笔转出、重复 memo 或多次建池。
export function paid(x,payer,recipient,amount,text,standalone=false) {
  const t=unpack(x)
  if(!t || t.signers[0]!==payer || payer===recipient || !positive(amount)) return false
  const n=t.keys.indexOf(recipient), before=x.meta.preBalances?.[n], after=x.meta.postBalances?.[n]
  const balance=b=>Number.isSafeInteger(b) && b>=0 || typeof b==='string' && /^\d{1,20}$/.test(b)
  if(n<0 || !balance(before) || !balance(after) || BigInt(after)-BigInt(before)!==BigInt(amount)) return false
  const payments=t.outer.filter(i=>i.program===SYSTEM_PROGRAM_ADDRESS && i.keys[1]===recipient)
  const memo=t.outer.filter(i=>i.program===MEMO).map(i=>parseMemo(i)?.prepay??new TextDecoder().decode(i.data))
    .filter(text=>text.startsWith('selora:prepay:'))
  if (standalone) {
    const ix=t.outer.filter(i=>i.program!==BUDGET)
    if(ix.length!==2 || ix[1].program!==MEMO || new TextDecoder().decode(ix[1].data)!==text) return false
  } else if (t.outer.filter(i=>i.program===DBC && prefix(i.data,INIT)).length!==1 ||
      memo.length!==1 || memo[0]!==text) return false
  const ix=payments[0]
  if(payments.length!==1 || ix.keys.length!==2 || ix.keys[0]!==payer || ix.data.length!==12) return false
  const data=new DataView(ix.data.buffer,ix.data.byteOffset,ix.data.length)
  return data.getUint32(0,true)===2 && data.getBigUint64(4,true)===BigInt(amount)
}
