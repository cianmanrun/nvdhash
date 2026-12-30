import {wordlist} from './english.mjs'
import {keccak_256} from './noble/sha3.js'
import {limbs,P,owner,partial,leaf,nf,unpack,pack,zero} from './hash.mjs'
export {abi} from './abi.mjs'
export const OKB='0x'+'00'.repeat(20)
export const stages=Object.freeze(['witness','prove','verify','done'])
const hex=a=>'0x'+Array.from(a,x=>x.toString(16).padStart(2,'0')).join('')
const bytes=h=>Uint8Array.from(h.slice(2).match(/../g)??[],x=>parseInt(x,16))
const random=n=>crypto.getRandomValues(new Uint8Array(n))
const sha=async a=>new Uint8Array(await crypto.subtle.digest('SHA-256',a))
const binary=a=>Array.from(a,x=>x.toString(2).padStart(8,'0')).join('')
const utf=x=>new TextEncoder().encode(x)
const address=t=>{if(!/^0x[\da-f]{40}$/i.test(t))throw Error('地址格式错误');return t.toLowerCase()}
const word=(n,size=32)=>{
  const x=BigInt(n)
  if(x<0n||x>=1n<<BigInt(8*size))throw Error('整数越界')
  return x.toString(16).padStart(size*2,'0')
}
export async function generateSeed(){
  const a=random(32)
  const bits=binary(a)+binary((await sha(a)).slice(0,1))
  return bits.match(/.{11}/g).map(x=>wordlist[parseInt(x,2)]).join(' ')
}
async function keys(seed){
  const ids=seed.normalize('NFKD').trim().split(/\s+/).map(x=>wordlist.indexOf(x))
  if(ids.length!==24||ids.includes(-1))throw Error('需要 24 个 BIP-39 英文词')
  const bits=ids.map(i=>i.toString(2).padStart(11,'0')).join('')
  const a=Uint8Array.from(bits.match(/.{8}/g),x=>parseInt(x,2))
  if((await sha(a.slice(0,32)))[0]!==a[32])throw Error('助记词校验和错误')
  const k=await crypto.subtle.importKey('raw',a.slice(0,32),'HKDF',false,['deriveBits','deriveKey'])
  a.fill(0)
  const params=info=>({name:'HKDF',hash:'SHA-256',salt:utf('SeloraPool/v1'),info:utf(info)})
  const aes=await crypto.subtle.deriveKey(params('memo'),k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  for(let i=0;;i++){
    const sk=unpack(hex(new Uint8Array(await crypto.subtle.deriveBits(params('spend/'+i),k,256))))
    if(sk.every(x=>x<P))return {sk,pk:owner(sk),aes}
  }
}
function nonce(){
  for(;;){
    const d=unpack(hex(random(24)))
    if(d.every(x=>x<P))return d
  }
}
async function seal(k,token,amount){
  const rho=nonce(),part=partial(k.pk,rho),iv=random(12)
  const data=address(token)+pack(rho).slice(2)+(amount==null?'':word(amount,12))
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},k.aes,bytes(data))
  return {rho,part,memo:hex([...iv,...new Uint8Array(encrypted)])}
}
export async function prepareDeposit(seed,amount){
  if(BigInt(amount)<=0n)throw Error('金额须为正')
  const {part,memo}=await seal(await keys(seed),OKB,amount)
  return {partial:part,memo,value:BigInt(amount)}
}
export async function recover(seed,events){
  const k=await keys(seed),spent=new Set(),trees={},notes=[],balances={}
  for(const {eventName,args:a} of events){
    if(eventName==='Spent')spent.add(a.nullifier.toLowerCase())
    if(eventName!=='Note')continue
    const ls=trees[a.tree]??=[],i=Number(a.index)
    if(i!==ls.length)throw Error('事件缺失、重复或顺序错误')
    ls.push(a.leaf.toLowerCase())
    const enc=bytes(a.memo)
    if(![72,84].includes(enc.length))continue
    let plain
    try{
      plain=hex(new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:enc.slice(0,12)},k.aes,enc.slice(12))))
    }catch{continue}
    const token=plain.slice(0,42),rho=unpack('0x'+plain.slice(42,90))
    const amount=plain.length===90?BigInt(a.amount):BigInt('0x'+plain.slice(90))
    if(amount===0n)continue
    const coin=leaf(partial(k.pk,rho),token,amount)
    if(coin!==ls[i])continue
    notes.push({token,amount,rho,tree:Number(a.tree),index:i,nullifier:nf(k.sk,coin,i,a.tree)})
  }
  const unspent=notes.filter(n=>!spent.has(n.nullifier))
  for(const n of unspent)balances[n.token]=(balances[n.token]??0n)+n.amount
  return {trees,notes:unspent,balances}
}

const words=(...a)=>a.map(x=>word(x)).join('')
function tails(memos){
  let head='',end=''
  for(const m of memos){
    head+=word(32*memos.length+end.length/2)
    end+=word((m.length-2)/2)+m.slice(2).padEnd(Math.ceil((m.length-2)/64)*64,'0')
  }
  return head+end
}
const hash=x=>hex(keccak_256(bytes('0x'+x)))
export function externalHash(chainId,pool,o,memos){
  const head=words(chainId,address(pool))
  if(o.memos)return hash(head+words(96,o.token,o.amount,o.recipient,o.deadline,o.executor,o.relayFee,224)+tails(o.memos))
  return hash(head+words(o.tokenIn,o.amountIn,o.tokenOut,o.minOut,o.deadline,o.triggerKind,o.triggerPrice,
    o.executor,o.relayFee,o.partialOut,hash(word(32)+tails(memos))))
}
// Quote result mirrors SeloraPool.quote. gross is measured in the output asset.
export function tradeAmounts(tokenIn,amountIn,gross,feeBps,relayFee=0n){
  const buy=address(tokenIn)===OKB,amount=BigInt(amountIn),received=BigInt(gross)
  const bps=BigInt(feeBps),relay=BigInt(relayFee)
  word(amount,12);word(relay,12);word(received)
  if(bps<0n||bps>=10000n)throw Error('费率越界')
  const fee=(buy?amount:received)*bps/10000n
  const swapIn=buy?amount-fee-relay:amount,net=buy?received:received-fee-relay
  if(swapIn<=0n||net<=0n)throw Error('扣费后金额须为正')
  word(net,12)
  return {swapIn,gross:received,fee,net}
}
export function fillPrice({tokenIn,swapIn,gross}){
  const buy=address(tokenIn)===OKB
  return BigInt(buy?swapIn:gross)*10n**18n/BigInt(buy?gross:swapIn)
}
const node=typeof process!=='undefined'&&!!process.versions?.node
async function workerProof(data,leaves,onStage){
  const WorkerClass=node?(await import('node:worker_threads')).Worker:Worker
  const w=new WorkerClass(new URL('./worker.mjs',import.meta.url),{type:'module',execArgv:[]})
  try{
    return await new Promise((resolve,reject)=>{
      const accept=m=>{
        if(m.error)return reject(Error(m.error))
        if(m.data)return resolve(m.data)
        try{onStage(stages[m.stage])}catch(e){reject(e)}
      }
      if(node){w.on('message',accept);w.on('error',reject)}
      else {w.onmessage=e=>accept(e.data);w.onerror=e=>reject(Error(e.message))}
      w.postMessage({data,leaves},[data.buffer])
    })
  }finally{await w.terminate()}
}
export async function prove({seed,chainId,pool,feeBps,inputs,leaves,order,change0},onStage=()=>{}){
  onStage(stages[0])
  const k=await keys(seed),exit=order.recipient!=null
  if(![1,2].includes(inputs.length))throw Error('输入数须为一或二')
  const t=address(exit?order.token:order.tokenIn),amount=BigInt(exit?order.amount:order.amountIn)
  const relayFee=BigInt(order.relayFee??0n)
  word(amount,12);word(relayFee,12)
  if(exit){
    if(relayFee>=amount)throw Error('取出金额须大于代发费')
  }else{
    word(order.minOut,12)
    if((t===OKB)===(address(order.tokenOut)===OKB))throw Error('无效交易路径')
    if(t===OKB)tradeAmounts(t,amount,1n,feeBps,relayFee)
  }
  const tree=inputs[0].tree
  if(!Array.isArray(leaves)||leaves.length>2**20)throw Error('树大小错误')
  const total=inputs.reduce((s,n)=>s+n.amount,0n)
  if(total<amount||amount<=0n||new Set(inputs.map(n=>n.index)).size!==inputs.length)throw Error('余额不足或重复输入')
  const a=BigInt(change0??total-amount),b=total-amount-a
  const changes=await Promise.all([seal(k,t,a),seal(k,t,b)])
  const result=exit?{rho:nonce()}:await seal(k,order.tokenOut,null)
  const memos=changes.map(x=>x.memo)
  if(!exit)memos.push(result.memo)
  const o=exit?{...order,relayFee,memos}:{...order,relayFee,partialOut:result.part}
  const ext=externalHash(chainId,pool,o,memos)
  const data=[...k.sk,...limbs(t,40,4),...limbs(amount,32,3),BigInt(feeBps),...limbs(ext,32,8),BigInt(tree),...result.rho]
  for(let i=0;i<2;i++){
    const n=inputs[i]??{tree,index:0,rho:nonce(),amount:0n,token:t}
    if(n.tree!==tree||address(n.token)!==t||n.index<0||n.index>=2**20)throw Error('输入树或币种不一致')
    if(inputs[i]&&leaves[n.index]!==leaf(partial(k.pk,n.rho),t,n.amount))throw Error('输入不属于该钥匙或路径不符')
    const path=zero.slice(0,20)
    data.push(inputs[i]?0n:1n,BigInt(n.index),...limbs(n.amount,32,3),...n.rho,...path.flatMap(unpack),
      ...limbs([a,b][i],32,3),...changes[i].rho)
  }
  if(data.length!==212||!data.every(x=>typeof x==='bigint'&&x>=0n&&x<P))throw Error('见证格式错误')
  const buf=await workerProof(BigUint64Array.from(data),leaves,onStage)
  const publicInputs=hex(buf.slice(0,328)),proof=hex(buf.slice(328))
  onStage(stages[3])
  return {proof,publicInputs,order:o,...(exit?{}:{memos})}
}
