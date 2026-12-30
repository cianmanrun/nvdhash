import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {getBase58Decoder,getCompiledTransactionMessageDecoder,getBase64EncodedWireTransaction,signTransactionWithSigners} from '@solana/kit'
import {hash,size} from './util.mjs'
import state from '../fixtures/state.json' with {type:'json'}
import programs from '../fixtures/programs.json' with {type:'json'}

const b58=b=>getBase58Decoder().decode(b)
export async function start() {
  for (const [id,{sha256}] of Object.entries(programs))
    if(hash(readFileSync('fixtures/'+id+'.so')).toString('hex')!==sha256) throw Error('Snapshot mismatch: '+id)
  const vm=spawn(resolve('target/debug/launch-vm'+(process.platform==='win32'?'.exe':'')),[],{stdio:['pipe','pipe','inherit'],windowsHide:true})
  const responses=createInterface({input:vm.stdout})[Symbol.asyncIterator]()
  async function call(data) {
    if(data) vm.stdin.write(JSON.stringify(data)+'\n')
    const {done,value}=await responses.next()
    if(done) throw Error('LiteSVM exited.')
    return JSON.parse(value)
  }
  let {blockhash}=await call(), slot=state.slot, time=state.time
  const history=[], balances=a=>Number(a?.lamports??0)
  async function accounts(keys) {
    const {accounts}=await call({get:keys})
    return accounts.map(a=>a && {...a,executable:false,space:Buffer.from(a.data,'base64').length,
      data:[a.data,'base64'],lamports:BigInt(a.lamports)})
  }
  const get=async key=>(await accounts([key]))[0]
  const rpc=async (method,[a,opts]=[])=>{
    switch(method) {
      case 'getSlot':return BigInt(slot)
      case 'simulateTransaction':return {context:{slot},value:await call({simulate:a})}
      case 'getBalance':return {context:{slot},value:balances(await get(a))}
      case 'getBlockTime':return BigInt(time)
      case 'getLatestBlockhash':return {value:{blockhash,lastValidBlockHeight:BigInt(slot+150)}}
      case 'getMultipleAccounts':return {value:await accounts(a)}
      case 'getAccountInfo':return {value:await get(a)}
      case 'getMinimumBalanceForRentExemption':return BigInt((await call({rent:Number(a)})).rent)
      case 'getTransaction':return history.find(t=>t.transaction.signatures[0]===a)
      case 'getSignaturesForAddress':return history.filter(t=>t.transaction.message.accountKeys.includes(a)).reverse()
        .slice(0,opts.limit).map(t=>({signature:t.transaction.signatures[0],err:null,slot:t.slot}))
      default:throw Error(method)
    }
  }
  async function send(label,tx,signer) {
    const signed=await signTransactionWithSigners([signer],tx)
    const m=getCompiledTransactionMessageDecoder().decode(tx.messageBytes), keys=m.staticAccounts
    const pre=await accounts(keys)
    const {error,logs,cu,fee,inner}=await call({tx:getBase64EncodedWireTransaction(signed)})
    if(error) throw Error(label+' '+error+'\n'+logs.slice(-25).join('\n'))
    const post=await accounts(keys)
    const added=post.flatMap((a,i)=>a&&!pre[i]?[{address:keys[i],owner:a.owner,length:a.space,cost:balances(a)}]:[])
    const instruction=i=>({programIdIndex:i.programAddressIndex??i.programIdIndex,accounts:Array.from(i.accountIndices??i.accounts??[]),
      data:b58(typeof i.data==='string'?Buffer.from(i.data,'base64'):i.data??new Uint8Array()),stackHeight:i.stackHeight??1})
    const x={slot,blockTime:time,transaction:{signatures:Object.values(signed.signatures).map(b58),
      message:{header:{numRequiredSignatures:m.header.numSignerAccounts},accountKeys:keys,instructions:m.instructions.map(instruction)}},
      meta:{err:null,fee,preBalances:pre.map(balances),postBalances:post.map(balances),computeUnitsConsumed:cu,
        innerInstructions:inner.flatMap((g,index)=>g.length?[{index,instructions:g.map(instruction)}]:[])}}
    const debit=balances(pre[0])-balances(post[0]), bytes=size(signed)
    history.push(x)
    if(process.env.TRACE) console.log(label,bytes,cu,debit,added.map(a=>[a.length,a.cost]),logs.filter(l=>l.startsWith('Program log: Instruction:')))
    return {label,x,bytes,cu,fee,debit,added}
  }
  return {get,rpc,history,send,fund:users=>call({fund:users.map(u=>u.address)}),close:()=>vm.stdin.end(),
    async tick(){blockhash=(await call({tick:true})).blockhash; slot+=3;time+=2}}
}
