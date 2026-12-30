import { createRequire } from 'node:module'
import { Fault, coalesce, isMint } from '../../server/common.mjs'
import { base58,unbase58 } from '../../app/pool/wire.mjs'
import { slippage } from './rpc.mjs'
import { relay } from './relay.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const confirmed={commitment:'confirmed'}, encoded={...confirmed,encoding:'base64'}
const height=x=>(typeof x==='bigint'||typeof x==='number') && Number.isSafeInteger(Number(x)) && x>0
const reject=()=>{throw new Fault('INVALID_INPUT','The requested account or operation is invalid.')}
const address=s=>isMint(s) && unbase58(s).length===32 ? s : reject()
const units=s=>/^\d{1,20}$/.test(s) && BigInt(s)<1n<<64n ? BigInt(s) : reject()
const bounded=(map,key,value)=>{
  if (map.size>=512) map.delete(map.keys().next().value)
  map.set(key,value)
}

export function wallet({db,desk,rpc,config,now,signal,queue}) {
  const once=coalesce(), slots=new Map(), nft=new Map(), skipScan=new Map()
  const {lifetime,stop,...sender}=relay({db,rpc,config,now,signal,queue})
  let scanning=0
  const {decimals,quote:sol}=config, scale=10n**BigInt(decimals)
  const migration=db.prepare("SELECT tx,data FROM events WHERE mint=? AND kind='migration' ORDER BY slot DESC,id DESC LIMIT 1")
  const status=async (signature,history=false,{blockhash,lastValidBlockHeight}={})=>{
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature) || unbase58(signature).length!==64) reject()
    const read=searchTransactionHistory=>rpc('getSignatureStatuses',[[signature],{searchTransactionHistory}])
    const result=s=>{
      const status=['processed','confirmed','finalized'].includes(s?.confirmationStatus)?s.confirmationStatus:null
      if(status==='confirmed' || status==='finalized') stop(signature)
      return {status,err:slippage(s?.err)?'SLIPPAGE':s?.err ?? null}
    }
    const current=await once('status:'+history+':'+signature,()=>read(history),400)
    const s=current?.value?.[0]
    if(s!==null || !Array.isArray(current.value) || current.value.length!==1 ||
       blockhash==null && lastValidBlockHeight==null) return result(s)
    // 查询字符串只能指定要核对的交易，不能自行声明原签名已经过期。
    const bound=lifetime(signature)
    if(!bound) return {...result(null),unbound:true}
    if(blockhash!=null && blockhash!==bound.blockhash ||
       lastValidBlockHeight!=null && String(lastValidBlockHeight)!==String(bound.height)) return result(null)
    return once('expiry:'+signature,async()=>{
      const head=await once('head-height',()=>rpc('getBlockHeight',[confirmed]),500)
      if(!height(head)) return result(null)
      if(head<=bound.height) return {status:null,err:null,valid:true}
      const final={commitment:'finalized'}
      const root=await once('final-height',()=>rpc('getBlockHeight',[final]),500)
      if(!height(root) || root<=bound.height) return result(null)
      const valid=await rpc('isBlockhashValid',[bound.blockhash,final])
      const slot=valid?.context?.slot
      if(valid?.value!==false || !height(slot) || !height(current.context?.slot)) return result(null)
      // getSignatureStatuses 不支持 minContextSlot，须检查回包，并且不得复用查高度前的结果。
      const past=await read(true)
      if(!height(past?.context?.slot) || past.context.slot<slot || past.context.slot<current?.context?.slot ||
         !Array.isArray(past.value) || past.value.length!==1) return result(null)
      if(past.value[0]!==null) return result(past.value[0])
      stop(signature)
      return {status:'expired',err:null}
    },400)
  }
  async function balance(owner,mint) {
    address(owner)
    if (mint) desk.exists(address(mint))
    const [lamports,tokens]=await Promise.all([rpc('getBalance',[owner,confirmed]),
      mint && rpc('getTokenAccountsByOwner',[owner,{mint},{...confirmed,encoding:'jsonParsed'}])])
    let amount=0n
    if (tokens) for (const {account} of tokens.value) {
      const info=account.data.parsed.info
      if (info.owner!==owner || info.mint!==mint || info.tokenAmount.decimals!==decimals) reject()
      amount+=units(info.tokenAmount.amount)
    }
    return {lamports:String(units(lamports.value)),amount:String(amount)}
  }
  async function holders(mint) {
    const model=desk.exists(address(mint))
    return once('holders:'+mint+':'+model.pool,async()=>{
      const d=load('@meteora-ag/dynamic-bonding-curve-sdk'), a=load('@meteora-ag/cp-amm-sdk')
      const {TOKEN_PROGRAM_ADDRESS}=load('@solana-program/token')
      const [curve,pool]=await Promise.all([d.deriveDbcTokenVaultAddress(model.dbc,mint),
        model.graduated && a.deriveTokenVaultAddress(mint,model.pool)])
      const rows=new Map()
      function add(account,bytes) {
        const balance=bytes.readBigUInt64LE(32)
        if (!balance) return
        const kind=account===curve?'curve':account===pool?'pool':null
        const owner=kind ? account : base58(bytes.subarray(0,32))
        const amount=balance+(rows.get(owner)?.amount ?? 0n)
        rows.set(owner,{address:owner,kind,amount})
      }
      // 完整榜先合并同一钱包的所有 SPL 账户。限制并发和解压后大小，失败时不反复扫描大池。
      let partial=true
      if (scanning<2 && !(skipScan.get(mint)>now())) {
        scanning++
        try {
          const list=await rpc.scanHolders(TOKEN_PROGRAM_ADDRESS,mint)
          if (!Array.isArray(list) || list.length>5000) reject()
          for (const {pubkey,account} of list) {
            const bytes=account.owner===TOKEN_PROGRAM_ADDRESS && account.data[1]==='base64' && Buffer.from(account.data[0],'base64')
            if (bytes?.length!==40) reject()
            add(address(pubkey),bytes)
          }
          partial=false
        } catch { rows.clear();bounded(skipScan,mint,now()+300000) }
        finally { scanning-- }
      }
      if (partial) {
        const {value}=await rpc('getTokenLargestAccounts',[mint,confirmed])
        const top=value.slice(0,20).filter(r=>units(r.amount)>0n)
        if (top.length) {
          const accounts=await rpc('getMultipleAccounts',[top.map(r=>address(r.address)),encoded])
          for (const [i,r] of top.entries()) {
            const acct=accounts.value[i]
            const bytes=acct?.owner===TOKEN_PROGRAM_ADDRESS && acct.data[1]==='base64' && Buffer.from(acct.data[0],'base64')
            if (bytes?.length===165 && base58(bytes.subarray(0,32))===mint) add(r.address,bytes.subarray(32))
          }
        }
      }
      const items=[...rows.values()].sort((a,b)=>Number(b.amount-a.amount)).slice(0,20).map(({amount,...row})=>{
        const fraction=String(amount%scale).padStart(decimals,'0').replace(/0+$/,'')
        return {...row,amount:String(amount/scale)+(fraction?'.'+fraction:''),pct:100*Number(amount)/Number(BigInt(model.params)*scale)}
      })
      const wallets=[...rows.values()].filter(r=>!r.kind).length
      return {items,total:partial?null:rows.size,partial,coverage:partial?'largest-20-accounts':'all-accounts',
        walletTotal:partial?null:wallets,observedWallets:wallets}
    },30000)
  }
  async function allowedAccounts(row,owner) {
    const {findAssociatedTokenPda,TOKEN_PROGRAM_ADDRESS:tokenProgram}=load('@solana-program/token')
    const keys=[row.dbc,row.config,row.pool]
    if (owner) for (const mint of [row.mint,sol]) keys.push((await findAssociatedTokenPda({mint,owner:address(owner),tokenProgram}))[0])
    if (row.graduated) {
      const event=migration.get(row.mint)
      for (const position of JSON.parse(event.data).positions || []) keys.push(position,nft.get(position))
    }
    return keys
  }
  async function read({method,params=[],mint,owner}) {
    if (!config.platformWallet || !Array.isArray(params)) reject()
    const arg=params[0], model=desk.exists(address(mint))
    if (method==='getLatestBlockhash') return rpc(method,[confirmed])
    if (method==='getRecentPrioritizationFees' && !params.length) return rpc(method,[])
    if (method==='getMinimumBalanceForRentExemption' && arg===165) return rpc(method,[165,confirmed])
    if (method==='getSlot') {
      const slot=await rpc(method,[confirmed])
      bounded(slots,Number(slot),now()+30000)
      return slot
    }
    if (method==='getBlockTime' && Number.isSafeInteger(arg) && slots.get(arg)>now()) return rpc(method,[arg])
    const multi=method==='getMultipleAccounts'
    if (!multi && method!=='getAccountInfo') reject()
    const keys=multi?arg:[arg]
    if (!Array.isArray(keys) || !keys.length || keys.length>2) reject()
    keys.forEach(address)
    const allowed=await allowedAccounts(model,owner)
    if (keys.some(k=>!allowed.includes(k))) reject()
    const result=await rpc(method,[arg,encoded])
    if (multi && model.graduated) {
      const a=load('@meteora-ag/cp-amm-sdk')
      for (const [i,k] of keys.entries()) {
        const acct=result.value[i]
        if (acct?.owner!==a.CP_AMM_PROGRAM_ADDRESS || k===model.pool) continue
        const position=a.getPositionDecoder().decode(Buffer.from(acct.data[0],'base64'))
        if (position.pool===model.pool) bounded(nft,k,await a.derivePositionNftAccount(position.nftMint))
      }
    }
    return result
  }
  return {status,balance,holders,read,stop,...sender}
}
