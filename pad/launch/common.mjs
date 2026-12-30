import {
  appendTransactionMessageInstructions, createSolanaRpc, createTransactionMessage,
  fetchEncodedAccount, getBase58Encoder, getTransactionEncoder, partiallySignTransactionMessageWithSigners,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash
} from '@solana/kit'
import {
  DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS as DBC, NATIVE_MINT,
  INITIALIZE_VIRTUAL_POOL_WITH_SPL_TOKEN_DISCRIMINATOR as INIT,
  deriveDbcPoolAddress, getVirtualPoolDecoder
} from '@meteora-ag/dynamic-bonding-curve-sdk'

import {budget,unitPrice} from './priority.mjs'
export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
export const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const prefix = (b,d) => d.every((v,i) => b[i] === v)
export const txOptions = {encoding:'json', maxSupportedTransactionVersion:1, commitment:'confirmed'}

export function asRpc(rpc) {
  if (typeof rpc === 'string') return createSolanaRpc(rpc)
  if (typeof rpc === 'function') return new Proxy({}, {get:(_,k)=>(...args)=>({
    send:()=>rpc(k, JSON.parse(JSON.stringify(args,(_,v)=>typeof v==='bigint'?Number(v):v)))
  })})
  if (!rpc) throw Error('A Solana RPC connection is required.')
  return rpc
}

export async function transaction(payer, instructions, rpc, lifetime,kind='swap',price) {
  const prefix=budget(kind,price??await unitPrice(asRpc(rpc)))
  const block = lifetime ?? (await asRpc(rpc).getLatestBlockhash({commitment:'confirmed'}).send()).value
  let msg = setTransactionMessageFeePayer(payer,createTransactionMessage({version:0}))
  msg = setTransactionMessageLifetimeUsingBlockhash(block,msg)
  const tx = await partiallySignTransactionMessageWithSigners(appendTransactionMessageInstructions([...prefix,...instructions],msg))
  if (getTransactionEncoder().encode(tx).length > 1232)
    throw Object.assign(new RangeError('The transaction exceeds 1,232 bytes. Reduce the metadata length.'),{code:'TX_SIZE'})
  return tx
}

// json RPC 的地址表顺序为静态、可写、只读。拒绝执行失败或未确认执行结果的记录。
export function unpack(x) {
  if (x?.meta?.err !== null || !x.transaction?.message?.accountKeys) return null
  const {message:m, signatures} = x.transaction, loaded = x.meta.loadedAddresses
  const keys = m.accountKeys.map(k=>k.pubkey??k).concat(loaded?.writable??[],loaded?.readonly??[])
  const signers = keys.slice(0,Number(m.header.numRequiredSignatures))
  const ix = i=>({program:keys[i.programIdIndex],keys:i.accounts.map(n=>keys[n]),
    data:typeof i.data==='string'?getBase58Encoder().encode(i.data):i.data, height:i.stackHeight})
  return {keys,signers,signature:signatures[0],outer:m.instructions.map(ix),
    inner:new Map((x.meta.innerInstructions??[]).map(g=>[Number(g.index),g.instructions.map(ix)]))}
}

export function birth(mint,x) {
  const t = unpack(x)
  if (!t) return null
  const list = t.outer.filter(i=>i.program===DBC && prefix(i.data,INIT) && i.keys[3]===mint)
  if (list.length!==1) return null
  const {keys:[config,,creator,,quote,pool],data}=list[0]
  return {config,creator,quote,pool,data,...t}
}

export async function findBirth(mint,rpc,signature) {
  rpc=asRpc(rpc)
  async function load(sig) {
    const x=await rpc.getTransaction(sig,txOptions).send()
    return x?.transaction.signatures[0]===sig ? birth(mint,x) : null
  }
  if (signature) return load(signature)
  let before, candidate
  // mint 也可能出现在每笔 swap 中。用分页定位最早的成功交易，优先用后端已索引的签名。
  for (;;) {
    const page=await rpc.getSignaturesForAddress(mint,{limit:1000,commitment:'confirmed',...(before&&{before})}).send()
    for (const i of page) if (!i.err && (i.memo?.includes('selora:1:') || i.memo?.includes('s2:'))) {
      const found=await load(i.signature)
      if(found) return found
    }
    const valid=page.findLast(i=>!i.err)
    if(valid) candidate=valid.signature
    if(page.length<1000) break
    if(page.at(-1).signature===before) throw Error('The RPC history cursor did not advance.')
    before=page.at(-1).signature
  }
  return candidate ? load(candidate) : null
}

export async function locate(mint,{pool,config,rpc,signature}) {
  if (pool && !config) {
    const a=await fetchEncodedAccount(asRpc(rpc),pool)
    if (a.exists && a.programAddress===DBC) config=getVirtualPoolDecoder().decode(a.data).poolState.config
  }
  if (!config) config=(await findBirth(mint,rpc,signature))?.config
  if (!config) throw Error('The pool configuration could not be located.')
  const derived=await deriveDbcPoolAddress(NATIVE_MINT,mint,config)
  if (pool && pool!==derived) throw Error('The pool address does not match the mint and configuration.')
  return {pool:derived,config}
}
