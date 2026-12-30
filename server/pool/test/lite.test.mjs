import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import 'fake-indexeddb/auto'
import * as c from '../../../app/pool/client/index.mjs'
import { pda } from '../../../app/pool/program.mjs'
import { base58, unbase58, decodeTransaction, transaction } from '../../../app/pool/wire.mjs'
import { poolTransport } from '../../../app/pool/transport.mjs'
import { solana } from '../chain.mjs'
import { relay } from '../relay.mjs'
import { hex, zero } from '../protocol.mjs'
import { available,lite } from '../local/lite.mjs'

test('LiteSVM: real program, v1 signatures, WASM proofs and Session refund',{skip:!available},async t=>{
  const vm=await lite(), {rpc,payer,programId,send,sent,market}=vm
  t.after(()=>vm.stop())
  const chain=solana({rpc,programId,assets:[{...market,id:2}]})
  const db=new DatabaseSync(':memory:'), r=relay({db,chain,client:c,wallet:vm.wallet,key:randomBytes(32),opts:{heapSize:262144}})
  t.after(async()=>{await r.stop();db.close()})
  const seed=await c.generateSeed(), amount=200000000n, recipient=base58(randomBytes(32))
  const d=await c.prepareDeposit(seed,1,amount)
  const balance=async address=>BigInt((await rpc('getBalance',[address])).value)
  const transport=await poolTransport({programId,rpc})
  async function deposit(asset,amount,lock,parts) {
    const {message,version}=decodeTransaction(await transport.build({payer,kind:'deposit',asset,amount,lock,...parts}))
    assert.equal(version,'legacy')
    const sig=await rpc('sendTransaction',[Buffer.from(transaction(message,vm.wallet.sign(message))).toString('base64')])
    assert.ok(await transport.confirm(sig))
  }
  await deposit(1,amount,false,d)
  assert.equal(await transport.deposits(payer),amount)
  const first=c.leaf(d.part,1,amount), leaves=[first]
  assert.equal((await chain.trees())[0].root,c.merkle(leaves).root.slice(2))
  const [input]=await c.recover(seed,[{type:1,asset:1,tree:0,index:0,unlockDay:0,leaf:first,memo:d.memo,amount}])
  const q=await r.quote()
  async function execute(inputs,order,kind) {
    const start=performance.now(), n=sent.length
    const result=await c.prove({seed,programId,inputs,leaves,order:{...order,executor:payer,relayFee:BigInt(q.fees[kind])},feeBps:50})
    const body={proof:result.proof.slice(2),publicInputs:result.publicInputs.slice(2),order:hex(c.orderBytes(result.order)),memos:result.memos.map(x=>x.slice(2))}
    const v=performance.now(), {id}=await r.accept(order.kind,body), verified=Math.round(performance.now()-v)
    const j={id,body}
    for(let i=0;i<12 && r.status(id).status!=='settled';i++) await r.tick()
    const state=r.status(id)
    assert.equal(state.status,'settled',state.code)
    assert.equal(await chain.exists(chain.sessionKey(j),payer),false)
    const rows=sent.slice(n)
    assert.equal(rows.filter(x=>x.op===4).length,35)
    t.diagnostic(JSON.stringify({kind,ms:Math.round(performance.now()-start),verifySplitChecksMs:verified,
      count:rows.length,bytes:Math.max(...rows.map(x=>x.size)),cu:Math.max(...rows.map(x=>x.cu)),quote:q.fees[kind]}))
    return {body,rows}
  }
  const before=await balance(payer)
  const {body,rows}=await execute([input],{kind:'exit',amount:20000000n,asset:1,recipient,deadline:Math.floor(Date.now()/1000)+300},'exit')
  assert.equal(await balance(recipient),20000000n-BigInt(q.fees.exit))
  assert.equal(rows.length,38)
  // 两个 nf 偶尔落在同一新桶，少付一个 8 字节桶头和一份账户开销。
  const inputs=Buffer.from(body.publicInputs,'hex')
  const shared=(inputs.readUInt16BE(160)>>6)===(inputs.readUInt16BE(192)>>6)
  const rent=async size=>BigInt(await rpc('getMinimumBalanceForRentExemption',[size]))
  assert.equal(await balance(payer),before+(shared?2n*await rent(24)-await rent(40):0n))
  assert.equal(await chain.spent([input.nf]),true)
  const b=Buffer.from(body.publicInputs,'hex')
  leaves.push(...[224,256].map(i=>'0x'+hex(b.subarray(i,i+32))))
  assert.equal((await chain.trees())[0].root,c.merkle(leaves).root.slice(2))
  const [change]=await c.recover(seed,[{type:1,asset:1,tree:0,index:1,unlockDay:0,leaf:leaves[1],memo:body.memos[0],amount:0}])
  assert.equal(change.amount,180000000n)
  const {mint,venue,pool}=market, ata='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
  const token=(await rpc('getAccountInfo',[mint])).value.owner
  const pub=unbase58, pd=(...args)=>pda(programId,...args)
  const vaultAta=pda(ata,pub(chain.vault),pub(token),pub(mint))
  const registry=[payer,pd('config'),mint,token,pd('asset',pub(mint)),pd('asset-id',Buffer.of(2,0,0,0)),
    chain.vault,vaultAta,zero,ata,pd('event'),programId]
  await send([{programId,data:Buffer.of(1),keys:registry.map((pubkey,i)=>({
    pubkey,isSigner:!i,isWritable:[0,1,4,5,6,7].includes(i)}))}])
  const buy={kind:'trade',assetIn:1,assetOut:2,amountIn:50000000n,venue,pool,minOut:1n,
    triggerKind:1,triggerPrice:(1n<<127n),deadline:Math.floor(Date.now()/1000)+300}
  const pos=await execute([change],buy,'held')
  const fee=BigInt(await chain.exitFee(2,BigInt(q.fees.exit),payer))
  assert.ok(await chain.exitValue(2,fee,payer)>=BigInt(q.fees.exit))
  assert.ok(await chain.exitValue(2,fee-1n,payer)<BigInt(q.fees.exit))
  const id=pos.body.publicInputs.slice(256,320)
  await r.tick()
  assert.equal(await chain.pinned(id),false)
  assert.ok(pos.rows.some(x=>x.op===11) && pos.rows.some(x=>x.op===5))
  const readTokens=async()=>Buffer.from((await rpc('getAccountInfo',[vaultAta])).value.data[0],'base64').readBigUInt64LE(64)
  const got=await readTokens()
  assert.ok(got>0n)
  const changes=(body,asset,amount)=>{
    const index=leaves.length
    leaves.push(...[224,256].map(i=>'0x'+body.publicInputs.slice(2*i,2*i+64)))
    if(asset) leaves.push(c.leaf(body.order.slice(-64),asset,amount))
    return body.memos.map((memo,i)=>({type:1,asset:i===2?asset:1,amount:i===2?amount:0,
      memo,tree:0,index:index+i,leaf:leaves[index+i],unlockDay:0}))
  }
  const [sol,coin]=await c.recover(seed,changes(pos.body,2,got))
  assert.equal((await chain.trees())[0].root,c.merkle(leaves).root.slice(2))
  assert.equal(sol.amount,130000000n)
  assert.equal(coin.amount,got)
  const vaultBal=await balance(chain.vault)
  const sell=await execute([coin],{...buy,assetIn:2,assetOut:1,amountIn:got,triggerKind:0,triggerPrice:0n},'trade')
  assert.equal(await readTokens(),0n)
  assert.equal(sell.rows.length,38)
  const net=await balance(chain.vault)-vaultBal
  changes(sell.body,1,net)
  assert.equal((await chain.trees())[0].root,c.merkle(leaves).root.slice(2))
  const m=c.meter(10), unit=50000n, total=unit*10n+BigInt(q.fees.meter)
  const meter=await execute([sol],{kind:'meter',amount:total,units:10,root:m.root,unitLamports:unit,
    payee:payer,expiresAt:Math.floor(Date.now()/1000)+600},'meter')
  changes(meter.body)
  const pre=await balance(payer)
  await send(await chain.instructions({kind:'meter_close',payer,root:m.root,k:3,preimage:m.reveal(3)}))
  assert.equal(await balance(payer)-pre,3n*unit-5000n)
  const refund=c.leaf(meter.body.order.slice(-64),1,unit*7n)
  leaves.push(refund)
  const [note]=await c.recover(seed,[{type:1,index:leaves.length-1,tree:0,asset:1,unlockDay:0,leaf:refund,
    amount:unit*7n,memo:meter.body.memos[2]}])
  assert.equal(note.amount,350000n)
  assert.equal((await chain.trees())[0].root,c.merkle(leaves).root.slice(2))
  await send([{programId,data:Buffer.of(13,2,2,0,0,0),keys:[
    {pubkey:payer,isSigner:true,isWritable:true},{pubkey:pd('config'),isWritable:true}]}])
  const userAta=pda(ata,pub(payer),pub(token),pub(mint)), n=5000000n
  await vm.seedToken(userAta,mint,token,n)
  const lock=await c.prepareDeposit(seed,2,n,true), day=Math.floor(vm.time/86400), unlock=Math.ceil((day+30)/7)*7
  await deposit(2,n,true,lock)
  leaves.push(c.leaf(lock.part,2,n,unlock))
  assert.equal((await chain.trees())[0].root,c.merkle(leaves).root.slice(2))
  assert.equal(await readTokens(),n)
  t.diagnostic(JSON.stringify({swapOut:String(got),sellNet:String(net),refund:String(note.amount),locked:String(n),sessionRent:q.sessionRent}))
  const start=performance.now(), original=await balance(payer), received=await balance(recipient), firstTx=sent.length
  const x=await c.prove({seed,programId,feeBps:50,inputs:[note],leaves,order:{
    kind:'exit',asset:1,amount:note.amount,recipient,executor:zero,relayFee:0n,deadline:Math.floor(Date.now()/1000)+300}})
  const proof={...x,order:hex(c.orderBytes(x.order))}, ext=c.externalHash(programId,x.order,x.memos).slice(2)
  const provider={features:{'solana:signAndSendTransaction':{async signAndSendTransaction(args){
    const {message,instructions}=decodeTransaction(args.transaction)
    assert.equal(instructions.length,1)
    assert.equal(instructions[0].programId,zero)
    const signature=vm.wallet.sign(message)
    await rpc('sendTransaction',[Buffer.from(transaction(message,signature)).toString('base64')])
    return [{signature}]
  }}}}
  const self=await transport.self({account:{address:payer,chains:['solana:mainnet']},provider,body:proof,id:ext})
  const part=async(kind,data,index)=>assert.ok(await transport.confirm(await self.send({kind,data,index,id:ext,payer:self.payer})))
  const pieces=c.split(x.proof,x.publicInputs)
  for(const [i,data] of pieces.begin.entries()) await part('begin',data,i)
  await Promise.all(pieces.queries.map((data,i)=>part('query',data,i)))
  assert.equal((await transport.status(ext,self.payer)).queries.length,35)
  await part('finish')
  await self.close()
  assert.equal(await balance(self.payer),0n)
  assert.equal(await balance(recipient)-received,note.amount)
  assert.equal(sent.length-firstTx,40)
  assert.equal(await chain.exists(chain.sessionKey({body:proof}),self.payer),false)
  t.diagnostic(JSON.stringify({selfMs:Math.round(performance.now()-start),selfCount:sent.length-firstTx,
    selfReceived:String(note.amount),selfCost:String(original-await balance(payer)),selfRemaining:'0'}))
})
