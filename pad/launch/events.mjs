import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as a from '@meteora-ag/cp-amm-sdk'
import {prefix,SPL,unpack} from './common.mjs'
import {feePolicy} from './config.mjs'
import {parseMemo} from './card.mjs'
import {BUDGET} from './priority.mjs'
import defaults from '../config.json' with {type:'json'}

const DBC=d.DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS, DAMM=a.CP_AMM_PROGRAM_ADDRESS
const CPI=[0xe4,0x45,0xa5,0x2e,0x51,0xcb,0x9a,0x1d]
function ui(n,decimals) {
  const s=String(n).padStart(decimals+1,'0')
  return (s.slice(0,-decimals)+'.'+s.slice(-decimals)).replace(/\.?0+$/,'')
}

// DBC 只校验签名人。核对实际转出的 WSOL 和接收账户归属，防止将转给第三方的款项入账。
function received(t,children,vault,target,recipient,amount) {
  if (target === vault) return false
  const transfer=children.find(({program,keys:k,data:b})=>program===SPL && b.length===10 &&
    b[0]===12 && b[9]===9 && k[0]===vault && k[1]===d.NATIVE_MINT && k[2]===target &&
    new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(1,true)===amount)
  if (!transfer) return false
  for (const ix of t.all.slice(t.all.indexOf(transfer)+1)) {
    if (ix.program!==SPL || ix.keys[0]!==target) continue
    if (ix.data[0]===9) return ix.keys[1]===recipient && ix.keys[2]===recipient
    if (ix.data[0]!==17) return false
  }
  return t.balances.some(b=>t.keys[b.accountIndex]===target && b.mint===d.NATIVE_MINT &&
    b.owner===recipient && BigInt(b.uiTokenAmount.amount)>=amount)
}

function decode(ix,children,options,t) {
  const dbc=ix.program===DBC, k=ix.keys, venue=dbc?'dbc':'damm-v2'
  const is=disc=>prefix(ix.data,disc)
  const records=children.filter(i=>i.program===ix.program && prefix(i.data,CPI)).map(i=>i.data.subarray(8))
  const one=(tag,decoder)=>{
    const data=records.find(b=>prefix(b,tag))
    return data && decoder().decode(data)
  }
  if (dbc && is(d.MIGRATION_DAMM_V2_DISCRIMINATOR) && k[12]===DAMM && k[14]===d.NATIVE_MINT)
    return [{kind:'migration',mint:k[13],from:k[0],pool:k[4],config:k[2],positions:[k[7],k[10]].filter(p=>p!==DBC)}]
  if (dbc && is(d.WITHDRAW_MIGRATION_FEE_DISCRIMINATOR)) {
    const e=one(d.EVT_WITHDRAW_MIGRATION_FEE_EVENT_DISCRIMINATOR,d.getEvtWithdrawMigrationFeeEventDecoder)
    const [,config,pool,tokenQuoteAccount,quoteVault,quote,recipient,program]=k
    if (!e?.fee || e.pool!==pool || e.flag!==ix.data[8] || e.flag>1 || quote!==d.NATIVE_MINT ||
        program!==SPL || !received(t,children,quoteVault,tokenQuoteAccount,recipient,e.fee)) return []
    return [{kind:'migrationFee',venue,config,pool,recipient,role:e.flag?'creator':'platform',
      tokenQuoteAccount,quoteVault,lamports:String(e.fee)}]
  }
  if (is(dbc?d.SWAP_DISCRIMINATOR:a.SWAP_DISCRIMINATOR) || is(dbc?d.SWAP2_DISCRIMINATOR:a.SWAP2_DISCRIMINATOR)) {
    // DBC 对同一笔成交发多代事件。优先读 v3，不能把三条都入账。
    const e=(dbc && one(d.EVT_SWAP3_EVENT_DISCRIMINATOR,d.getEvtSwap3EventDecoder)) ||
      (dbc ? one(d.EVT_SWAP2_EVENT_DISCRIMINATOR,d.getEvtSwap2EventDecoder) :
        one(a.EVT_SWAP2_EVENT_DISCRIMINATOR,a.getEvtSwap2EventDecoder))
    const offset=dbc?1:0
    if (!e || e.pool!==k[1+offset] || k[7+offset]!==d.NATIVE_MINT) return []
    const r=e.swapResult??e, buy=e.tradeDirection===1
    const amountIn=e.includedTransferFeeAmountIn??r.includedFeeInputAmount
    const amountOut=e.excludedTransferFeeAmountOut??r.outputAmount
    const trade={kind:'trade',venue,pool:e.pool,mint:k[6+offset],trader:k[8+offset],side:buy?'buy':'sell',
      amount:ui(buy?amountOut:amountIn,6),sol:ui(buy?amountIn:amountOut,9),
      amountIn:String(amountIn),amountOut:String(amountOut),protocolFee:String(r.protocolFee),
      fee:String(r.protocolFee+r.referralFee+(r.tradingFee??r.claimingFee+r.compoundingFee))}
    const finished=dbc && one(d.EVT_CURVE_COMPLETE_EVENT_DISCRIMINATOR,d.getEvtCurveCompleteEventDecoder)
    return finished?[trade,{kind:'graduation',mint:trade.mint,pool:e.pool,quoteReserve:String(finished.quoteReserve)}]:[trade]
  }
  const creator=dbc && is(d.CLAIM_CREATOR_TRADING_FEE_DISCRIMINATOR)
  if (dbc ? creator || is(d.CLAIM_TRADING_FEE_DISCRIMINATOR) : is(a.CLAIM_POSITION_FEE_DISCRIMINATOR)) {
    const e=!dbc?one(a.EVT_CLAIM_POSITION_FEE_EVENT_DISCRIMINATOR,a.getEvtClaimPositionFeeEventDecoder):
      creator?one(d.EVT_CLAIM_CREATOR_TRADING_FEE_EVENT_DISCRIMINATOR,d.getEvtClaimCreatorTradingFeeEventDecoder):
        one(d.EVT_CLAIM_TRADING_FEE_EVENT_DISCRIMINATOR,d.getEvtClaimTradingFeeEventDecoder)
    const offset=creator?1:0
    if (!e || e.pool!==k[dbc?2-offset:1] || k[8-offset]!==d.NATIVE_MINT) return []
    const recipient=dbc?k[9-offset]:e.owner, amount=e.tokenQuoteAmount??e.feeBClaimed
    const platform=dbc?!creator:recipient===options.platformWallet
    const fee={kind:'fee',venue,mint:k[7-offset],pool:e.pool,recipient,role:platform?'platform':'creator',
      baseUnits:String(e.tokenBaseAmount??e.feeAClaimed),lamports:String(amount),position:e.position}
    if(platform) {
      if(amount && !received(t,children,k[6],k[4],recipient,amount)) return []
      fee.platformLamports=String(amount)
      fee.computeLamports=feePolicy(options.fee).legacy ? String(amount*4n/5n) : '0'
    }
    return [fee]
  }
  return []
}

// 仅解码成功交易的程序指令和真实 Anchor CPI，外部日志不作为记账凭据。
export function events(x,opts={}) {
  const t=unpack(x)
  if(!t) return []
  t.all=t.outer.flatMap((ix,index)=>[ix,...(t.inner.get(index)??[])])
  t.balances=x.meta.postTokenBalances??[]
  const settings=opts.settings??opts.config??defaults, out=[]
  const memos=t.outer.map(parseMemo).filter(Boolean)
  const user=memos.length===1 && t.signers.includes(memos[0].card.owner) && memos[0]
  if(user?.mint && t.outer.filter(i=>i.program!==BUDGET).length===1 && t.keys.includes(user.mint))
    out.push({kind:'version',mint:user.mint,creator:user.card.owner,card:user.card})
  for(const [index,root] of t.outer.entries()) {
    if(root.program===DBC && prefix(root.data,d.INITIALIZE_VIRTUAL_POOL_WITH_SPL_TOKEN_DISCRIMINATOR)) {
      const [config,,creator,mint,quote,pool]=root.keys
      if(user && !user.mint && creator===user.card.owner && t.signers.includes(mint) && quote===d.NATIVE_MINT) {
        const {params}=d.getInitializeVirtualPoolWithSplTokenInstructionDataDecoder().decode(root.data)
        out.push({kind:'launch',mint,pool,config,creator,card:user.card,...params})
      }
    }
    const group=[root,...(t.inner.get(index)??[])]
    for(const [i,ix] of group.entries()) {
      if ((ix.program!==DBC && ix.program!==DAMM) || prefix(ix.data,CPI)) continue
      const depth=Number(ix.height??(i?2:1)), children=[]
      for(const child of group.slice(i+1)) {
        if(child.height!=null && Number(child.height)<=depth) break
        if(child.height==null || Number(child.height)===depth+1) children.push(child)
      }
      out.push(...decode(ix,children,settings,t))
    }
  }
  return out.map((e,index)=>({...e,tx:t.signature,index}))
}
export const decodeEvents=events
