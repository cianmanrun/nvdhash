import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {existsSync} from 'node:fs'
import {Fault} from '../../../server/common.mjs'
import {start} from '../../launch/test/vm.mjs'
import {certify,creator,platform,keeper,trader,machines,details} from '../../launch/test/util.mjs'
import {prepare} from '../../launch/launch.mjs'
import {transaction} from '../../launch/common.mjs'
import {claimPlatform} from '../../launch/fees.mjs'
import {buy} from '../../launch/trade.mjs'
import {database,projection} from '../store.mjs'
import {migrationQueue} from '../keeper.mjs'
import {relay} from '../relay.mjs'
import {reader} from '../rpc.mjs'
import {dbcAccount} from './pool-fixture.mjs'
import defaults from '../../config.json' with {type:'json'}

const kit=createRequire(new URL('../../launch/package.json',import.meta.url))('@solana/kit')
const exe=new URL('../../launch/target/debug/launch-vm'+(process.platform==='win32'?'.exe':''),import.meta.url)
const opt={skip:existsSync(exe)?false:'Build the LiteSVM runner first.'}
const decode=s=>kit.getTransactionDecoder().decode(Buffer.from(s,'base64'))
const wire=kit.getBase64EncodedWireTransaction
const sign=async(job,user)=>({tx:wire(await kit.signTransactionWithSigners([user],decode(job.transactions[0])))})

async function exercise(t,single) {
  const old=process.cwd()
  let vm
  process.chdir(fileURLToPath(new URL('../../launch/',import.meta.url)))
  try {vm=await start()} finally {process.chdir(old)}
  const db=database()
  t.after(()=>{vm.close();db.close()})
  const config=structuredClone(defaults)
  config.platformWallet=platform.address
  config.fee.prepay.fileBytes=1000000000
  if(single) Object.assign(config.fee.trading,{creatorPct:0,platformPct:100})
  const users=[creator,platform,trader,keeper]
  await vm.fund(users)
  const card=await certify(defaults.genesis.params,'migration32'+single)
  const options={rpc:vm.rpc,settings:config,machines}
  const {mint,pool,config:address,transactions}=await prepare({...details,card},options)
  for(const tx of transactions) await vm.send('launch',tx,creator)
  const commit=projection(db,config).commit
  const apply=event=>commit({tx:vm.history.at(-1).transaction.signatures[0],at:1,slot:1,events:[{mint,pool,...event}]})
  apply({kind:'launch',config:address,card,...details,about:'',verified:true})
  const state={sends:0,simulations:0}, receipts=[]
  let clock=0
  const rpc=reader({},{signal:new AbortController().signal,clock:()=>clock,sleep:async n=>{clock+=n},
    rpc:async(method,args)=>{
      if(method==='getBlockHeight') return await vm.rpc('getSlot')+BigInt(state.extra??0)
      if(method==='getSignatureStatuses') return {value:[state.previous===args[0][0]?
        {confirmationStatus:'confirmed',err:{InstructionError:[1,'Custom']}}:null]}
      if(method==='sendTransaction') {
        state.sends++
        if(state.error) throw state.error
        if(state.pause) {
          state.enter.resolve()
          await state.pause.promise
        }
        const tx=decode(args[0]), signer=users.find(u=>u.address===Object.keys(tx.signatures)[0])
        const result=await vm.send('relay',tx,signer)
        receipts.push(result)
        return result.x.transaction.signatures[0]
      }
      const result=await vm.rpc(method,args)
      if(method==='simulateTransaction') {
        state.simulations++
        state.last=args
        if(state.bad) return {value:state.bad}
        if(state.legacy) return {context:result.context,value:{err:null,accounts:[{lamports:result.value.postBalances[0]}]}}
      }
      if(method==='getBalance' && state.skew) result.context.slot++
      return result
    }})
  const deps={db,rpc,config,now:Date.now}
  const queue=migrationQueue({...deps,payer:null})
  db.exec('CREATE TABLE prepared_messages(hash TEXT PRIMARY KEY, expires INTEGER)')
  const sender=relay(deps), request={mint,payer:keeper.address}
  await assert.rejects(queue.prepare({...request,payer:'bad'}),{code:'INVALID_INPUT'})
  await assert.rejects(queue.prepare({...request,mint:platform.address}),{code:'NOT_FOUND'})
  await assert.rejects(queue.prepare(request),{code:'NOT_READY'})
  const context={...options,mint,pool,config:address,owner:trader.address}
  const {instructions}=await buy({...context,amount:100000000000n})
  await vm.send('graduate',await transaction(trader.address,instructions,vm.rpc),trader)
  apply({kind:'graduation'})
  assert.deepEqual((await queue.pending()).items,[{mint,name:details.name,symbol:details.symbol}])
  assert.equal(db.prepare('SELECT count(*) n FROM migration_jobs').get().n,0)
  const external=migrationQueue({...deps,payer:platform.address})
  await external.tick()
  const [queued]=(await external.list()).items
  assert.equal(queued.payer,platform.address)
  const [job,duplicate]=await Promise.all([queue.prepare(request),queue.prepare(request)])
  assert.deepEqual(job,duplicate)
  assert.notEqual(job.transactions[0],queued.transactions[0])
  assert.equal((await external.list()).items[0].transactions[0],queued.transactions[0])
  assert.equal(state.simulations,1)
  assert.equal(state.last[0],job.transactions[0])
  assert.deepEqual(state.last[1].accounts.addresses,[request.payer])
  assert.equal(state.last[1].replaceRecentBlockhash,false)
  assert.equal(state.last[1].sigVerify,false)
  assert.equal(job.status,'awaiting_signature')
  assert.equal(job.positions.length,single?1:2)
  const unsigned=decode(job.transactions[0]), keys=Object.keys(unsigned.signatures)
  const msg=kit.getCompiledTransactionMessageDecoder().decode(unsigned.messageBytes)
  const accounts=Array.from(msg.instructions[2].accountIndices,i=>msg.staticAccounts[i])
  assert.equal(keys[0],keeper.address)
  assert.equal(unsigned.signatures[keys[0]],null)
  assert.equal(accounts[19],keys[0])
  assert.deepEqual(keys.slice(1).sort(),(single?[accounts[5]]:[accounts[5],accounts[8]]).sort())
  assert.deepEqual(job.positions,single?[accounts[7]]:[accounts[7],accounts[10]])
  if(single) assert.equal(accounts[8],config.dbcProgram)
  assert.equal((await vm.get(request.payer)).lamports,300000000000n)
  const signed=await sign(job,keeper)
  await assert.rejects(sender.send(signed),{code:'INVALID_TRANSACTION'})
  sender.remember(job)
  const altered=Buffer.from(signed.tx,'base64')
  altered[70]^=1
  await assert.rejects(sender.send({tx:altered.toString('base64')}),{code:'INVALID_TRANSACTION'})
  const other=sender.remember(await queue.prepare({mint,payer:trader.address}))
  const rival=await sign(other,trader)
  if(!single) {
    assert.equal(job.costLamports,12047250)
    for(const [bad,code] of [[{err:'BlockhashNotFound'},'EXPIRED'],[{err:'InsufficientFundsForFee'},'FAILED'],
      [{err:null},'RPC_UNAVAILABLE'],[{err:null,preBalances:[0],postBalances:[1]},'RPC_UNAVAILABLE']]) {
      state.bad=bad
      await assert.rejects(queue.prepare(request),{code})
    }
    state.bad=null
    state.legacy=state.skew=true
    await assert.rejects(queue.prepare(request),{code:'RPC_UNAVAILABLE'})
    state.skew=false
    assert.equal((await queue.prepare(request)).costLamports,job.costLamports)
    state.legacy=false
    const extra=await transaction(keeper.address,[{programAddress:'ComputeBudget111111111111111111111111111111',
      data:Uint8Array.of(2,1,0,0,0)}],vm.rpc)
    const fake=sender.remember({...job,transactions:[wire(extra)]})
    await assert.rejects(sender.send(await sign(fake,keeper)),{code:'INVALID_TRANSACTION'})
    state.extra=151
    await assert.rejects(sender.send(signed),{code:'EXPIRED'})
    state.extra=0
    assert.equal(state.sends,0)
    state.error=new Fault('FAILED','Preflight failed.',422)
    await assert.rejects(sender.send(signed),{code:'FAILED'})
    state.error=new Fault('TIMEOUT','No response.',504)
    const uncertain=await sign(sender.remember(await queue.prepare(request)),keeper)
    await assert.rejects(sender.send(uncertain),{code:'TIMEOUT'})
    state.error=null
    const restarted=relay(deps)
    assert.equal((await restarted.send(uncertain)).signature,kit.getSignatureFromTransaction(decode(uncertain.tx)))
    await assert.rejects(queue.prepare(request),{code:'PENDING'})
    await assert.rejects(restarted.send(rival),{code:'PENDING'})
    assert.equal(state.sends,2)
    state.previous=kit.getSignatureFromTransaction(decode(uncertain.tx))
  }
  const before=state.sends
  state.enter=Promise.withResolvers()
  state.pause=Promise.withResolvers()
  const sends=Promise.all([sender.send(signed),sender.send(signed)])
  await Promise.race([state.enter.promise,sends])
  try {await assert.rejects(sender.send(rival),{code:'PENDING'})}
  finally {state.pause.resolve()}
  const [first,second]=await sends
  assert.deepEqual(first,second)
  assert.equal(state.sends,before+1)
  assert.equal(receipts[0].debit,job.costLamports)
  assert.equal((await queue.pending()).items.length,0)
  const done=await queue.prepare(request)
  assert.equal(done.status,'migrated')
  assert.deepEqual(done.transactions,[])
  assert.equal(done.dammPool,job.dammPool)
  await assert.rejects(sender.send(rival),{code:'MIGRATED'})
  assert.equal(state.sends,before+1)
  await vm.tick()
  const claim=await claimPlatform(mint,{...context,positions:job.positions})
  const body={transactions:claim.transactions.map(wire)}
  const payout=await sign(body,platform)
  await assert.rejects(sender.send(payout),{code:'INVALID_TRANSACTION'})
  sender.remember(body)
  await sender.send(payout)
  assert.equal(BigInt(receipts[1].fee-receipts[1].debit),claim.quote)
  t.diagnostic(JSON.stringify({signatures:job.positions.length+1,estimate:job.costLamports,debit:receipts[0].debit,
    claim:String(claim.quote)}))
}

test('LiteSVM 双仓迁移模拟、费用、超时重试、转发验签和平台领取',opt,t=>exercise(t,false))
test('LiteSVM 单仓迁移仅放行本站生成的两签消息',opt,t=>exercise(t,true))

test('后台按 100 条分批读取全部待迁移模型，排除无效发行和已迁移的池',async t=>{
  const db=database(),accounts=new Map(),batches=[]
  t.after(()=>db.close())
  const config={...defaults,platformWallet:platform.address}, {commit}=projection(db,config)
  for(let i=0;i<103;i++) {
    const mint=(await kit.generateKeyPairSigner()).address, pool='pool'+i
    const card={owner:creator.address,params:'750000000',at:1,commitment:'card'+i}
    const options={mint,config:trader.address,creator:creator.address}
    accounts.set(pool,dbcAccount({...options,state:{migrationProgress:i===102?3:2}}))
    commit({tx:'tx'+i,at:1,slot:1,events:[
      {kind:'launch',...options,pool,card,...details,about:'',verified:i!==101},
      {kind:'graduation',mint,pool}]})
  }
  const queue=migrationQueue({db,config,payer:null,rpc:async(method,[keys])=>{
    assert.equal(method,'getMultipleAccounts')
    batches.push(keys.length)
    return {value:keys.map(k=>accounts.get(k))}
  }})
  const {items}=await queue.pending()
  assert.equal(items.length,101)
  assert.deepEqual(batches,[100,2])
})
