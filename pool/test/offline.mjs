import {Worker,isMainThread,parentPort} from 'node:worker_threads'
import {checkFolds} from './folds.mjs'
import {wrongOwner} from './ownership.mjs'
import assert from 'node:assert/strict'
import {decodeErrorResult,decodeEventLog,toHex,hexToBytes} from 'viem'
import {validateMnemonic} from '@scure/bip39'
import {wordlist} from '@scure/bip39/wordlists/english'
import {addr,curve,tokens,wrapped} from './rpc.mjs'
import {pool,guardian,treasury,recipient,user,c,setup,gas,enc,dec,encode,depData,layout,generateSeed,prepareDeposit,OKB,make,recover,merkle,priceOrder,exitOrder,amount,relay,bps,save,metrics,address,digest} from './common.mjs'
import {prove,fillPrice,tradeAmounts} from '../client/index.mjs'
async function suite(){
  const {vm,set}=await setup(),token=tokens[0],other=addr(),deadline=1000n
  const block={header:{timestamp:100n,number:100n,gasLimit:50000000n}}
  const audit={metrics,gas:{},proofs:[],rejected:{},recovery:[],checks:[]}
  await set(curve,c.LocalCurve.code)
  await set(token,c.LocalCoin.code)
  await set(user,'0x',amount*20n)
  await set(other,'0x',amount*20n)
  const bal=async x=>(await vm.stateManager.getAccount(address(x)))?.balance??0n
  const eq=assert.equal
  async function call(to,data,value=0n,from=user,reject){
    await vm.evm.journal.cleanup()
    vm.stateManager.originalStorageCache.clear()
    for(const a of [to,from])vm.evm.journal.addAlwaysWarmAddress(a)
    const {execResult:r}=await vm.evm.runCall({to:address(to),caller:address(from),block,data:hexToBytes(data),value,gasLimit:40000000n})
    const raw=toHex(r.returnValue)
    if(r.exceptionError){
      let reason
      try{reason=decodeErrorResult({abi:c.SeloraPool.abi,data:raw}).errorName}catch{reason=raw.slice(0,10)}
      if(!reject)throw Error('调用失败 '+data.slice(0,10)+' '+reason+' '+r.exceptionError.error)
      eq(reason,reject[1],reject[0])
      audit.rejected[reject[0]]=reason
      return
    }
    if(reject)throw Error('未拒绝 '+reject[0])
    const events=r.logs.filter(([a])=>toHex(a)===pool).map(([,t,d])=>decodeEventLog({abi:c.SeloraPool.abi,topics:t.map(x=>toHex(x)),data:toHex(d)}))
    return {events,raw,gas:gas(r.executionGasUsed,data,r.gasRefund)}
  }
  const view=async(a,k,f,...p)=>dec(k,f,(await call(a,enc(k,f,...p))).raw)
  const get=(f,...p)=>view(pool,'SeloraPool',f,...p)
  const tokensOf=x=>view(token,'LocalCoin','balanceOf',x)
  const configure=async(mode=0,q=OKB)=>{
    await call(curve,enc('LocalCurve','setup',token,q,mode))
    await call(token,enc('LocalCoin','setup',mode,pool))
  }
  const trial=async fn=>{
    await vm.stateManager.checkpoint()
    try{return await fn()}finally{await vm.stateManager.revert()}
  }
  const reject=(name,reason,data,value=0n,from=user)=>call(pool,data,value,from,[name,reason])
  const flip=(hex,i=0)=>hex.slice(0,2+2*i)+(Number('0x'+hex.slice(2+2*i,4+2*i))^1).toString(16).padStart(2,'0')+hex.slice(4+2*i)
  const seed=await generateSeed(),stranger=await generateSeed()
  assert(validateMnemonic(seed,wordlist))
  assert(validateMnemonic('abandon '.repeat(23)+'art',wordlist))
  await recover('abandon '.repeat(23)+'art',[])
  await assert.rejects(recover('abandon '.repeat(24).trim(),[]),/校验和/)
  const d=await prepareDeposit(seed,amount),events=[]
  await configure()
  const manage=(name,...args)=>call(pool,enc('SeloraPool',name,...args),0n,guardian)
  const max=(1n<<96n)-1n,unlimited=(1n<<256n)-1n
  const poolCall=(name,...args)=>enc('SeloraPool',name,...args)
  const fill=logs=>logs.find(e=>e.eventName==='Fill').args
  const quote=o=>get('quote',o.tokenIn,o.tokenOut,o.amountIn,o.relayFee)
  const bill=(f,q)=>{
    const {swapIn,gross,fee,net}=tradeAmounts(f.tokenIn,f.amountIn,f.gross,bps,f.relay)
    assert.deepEqual(q,[swapIn,gross,fee,net])
    assert.deepEqual([f.swapIn,f.gross,f.fee,f.net],q)
    const price=fillPrice(f)
    assert(price>0n)
    return {...f,price}
  }
  const graduate=async()=>{
    await configure(3)
    const a=await view(curve,'LocalCurve','r'),b=await view(curve,'LocalCurve','v')
    await call(token,enc('LocalCoin','mint',curve,a))
    await set(wrapped,c.LocalWrapped.code)
    const lp=addr()
    await set(lp,'0x',b)
    await call(wrapped,enc('LocalWrapped','deposit'),b,lp)
    await call(wrapped,enc('LocalWrapped','transfer',curve,b),0n,lp)
  }
  const executeAsContract=async data=>{
    await vm.stateManager.putCode(address(user),hexToBytes(c.RejectOKB.code))
    return call(user,enc('RejectOKB','submit',pool,data),0n,other)
  }
  if(!isMainThread){
    await trial(async()=>{
      for(const [f,...args] of [['setAddressCap',1n],['setMinDeposit',1n],['setTotalCap',1n],['setDepositsPaused',true],['transferGuardian',other],['renounceGuardian']])
        await reject('非 guardian '+f,'NotGuardian',poolCall(f,...args))
      await reject('禁止转交零地址','InvalidGuardian',poolCall('transferGuardian',OKB),0n,guardian)
      await manage('transferGuardian',other)
      eq((await get('guardian')).toLowerCase(),other)
      await reject('旧 guardian 失权','NotGuardian',poolCall('setTotalCap',0n),0n,guardian)
      await call(pool,poolCall('renounceGuardian'),0n,other)
      eq(await get('guardian'),OKB)
      await reject('放弃后无法恢复','NotGuardian',poolCall('transferGuardian',other),0n,other)
    })
    await trial(async()=>{
      await manage('setTotalCap',unlimited)
      await manage('setAddressCap',unlimited)
      await set(other,'0x',3n*max)
      await reject('超过 96 位','InvalidAmount',depData(d),max+1n,other)
      await reject('零存款','InvalidAmount',depData(d),0n,other)
      await assert.rejects(prepareDeposit(seed,max+1n),/越界/)
      const large=await prepareDeposit(seed,max)
      const receipt=await call(pool,depData(large),max,other)
      const x=await make(seed,receipt.events,{...exitOrder(OKB,max,deadline,other),relayFee:0n},audit.proofs)
      await call(pool,encode(x),0n,other)
      eq(await bal(recipient),max)
      eq(await get('deposited'),0n)
      eq(await get('deposits',other),max)
      audit.checks.push('uint96 最大值存入、恢复、证明和零费自提')
    })
    await trial(async()=>{
      const dust=await prepareDeposit(seed,399n)
      const receipt=await call(pool,depData(dust),399n)
      const o={...priceOrder(OKB,token,399n,deadline,OKB),relayFee:1n}
      const q=await quote(o)
      eq(q[2],0n)
      const x=await make(seed,receipt.events,{...o,minOut:q[3]})
      const startBalance=await bal(other)
      const logs=(await call(pool,encode(x),0n,other)).events
      eq(await bal(other),startBalance+1n)
      bill(fill(logs),q)
      eq(await get('credit',OKB,treasury),0n)
      eq(logs.some(e=>e.eventName==='Credit'),false)
      await reject('报价全部扣光','Minimum',poolCall('quote',OKB,token,400n,399n))
      assert.throws(()=>tradeAmounts(OKB,400n,1n,bps,399n),/正/)
      assert.throws(()=>tradeAmounts(token,399n,400n,bps,399n),/正/)
      audit.checks.push('399 wei 协议费为零，minOut 等于净额，开放执行人可由他人提交并收到 1 wei')
    })
    await trial(async()=>{
      const zero='0x'+'00'.repeat(32)
      const fake='0x'+'11'.repeat(84)
      const fresh=await call(pool,depData({partial:zero,memo:'0x'}),1n,other)
      const more=await call(pool,depData({partial:zero,memo:'0x'}),1n,other)
      const forged=await call(pool,depData({partial:zero,memo:fake}),1n,other)
      const mixed=[...fresh.events,...more.events,...forged.events]
      const copied=[]
      for(const copy of [{partial:d.partial,memo:'0x'},{partial:zero,memo:d.memo},{...d,value:1n},d]){
        const logs=(await call(pool,depData(copy),copy.value??amount/10n,other)).events
        copied.push(...logs)
      }
      const own=(await call(pool,depData(d),amount)).events
      const combined=[...mixed,...copied,...own],state=await recover(seed,combined)
      eq(state.notes.length,2)
      eq(state.balances[OKB],2n*amount)
      eq(state.notes[1].index,7)
      eq((await recover(stranger,combined)).notes.length,0)
      eq(merkle(state.trees[0]).root,await get('root'))
      audit.checks.push('抢先复制 partial、memo、错额和完整存款，原件可恢复，完整同额副本另记一份')
      const times=[]
      for(const [kind,e] of [['空',fresh.events[0]],['伪造84字节',forged.events[0]],['匹配副本',own[0]]]){
        for(const count of [100,1000]){
          const sample=Array.from({length:count},(_,index)=>({...e,args:{...e.args,index}}))
          const t=performance.now(),state=await recover(seed,sample)
          const ms=performance.now()-t
          eq(state.notes.length,kind==='匹配副本'?count:0)
          const begin=performance.now()
          merkle(state.trees[0])
          times.push({kind,count,recoverMs:+ms.toFixed(2),treeMs:+(performance.now()-begin).toFixed(2)})
        }
      }
      audit.junk={wei:1,first:fresh.gas,second:more.gas,forged:forged.gas,times}
    })
    await checkFolds(vm,audit)
  return audit
  }
  async function step(name,data,value=0n){
    const r=await call(pool,data,value)
    audit.gas[name]=r.gas
    events.push(...r.events)
    console.log(name,r.gas.total,'gas')
    return r.events
  }
  async function checkState(name,okb,tok){
    const state=await recover(seed,structuredClone(events))
    eq(state.balances[OKB]??0n,okb)
    eq(state.balances[token]??0n,tok)
    eq((await recover(stranger,events)).notes.length,0)
    eq(await get('root'),merkle(state.trees[0]).root)
    eq(await get('count'),BigInt(state.trees[0].length))
    eq(await bal(pool),okb+await get('credit',OKB,treasury))
    eq(await tokensOf(pool),tok+await get('credit',token,treasury))
    audit.recovery.push({name,notes:state.notes.length,leaves:state.trees[0].length,rootMatches:true,assetsMatch:true})
  }
  await trial(async()=>{
    const raw=await wrongOwner(d.partial,priceOrder(OKB,token,amount,deadline,user),['0x','0x','0x'])
    await call(pool,raw.deposit,amount)
    await reject('重做有效证明挪用别人的 partial','BadPartial',raw.trade)
    eq(await bal(pool),amount)
    eq(await get('count'),1n)
  })
  await trial(async()=>{
    // Valid binding even when the client would reject the amount before proving.
    const raw=await wrongOwner(null,{...priceOrder(OKB,token,400n,deadline,user),relayFee:399n},['0x','0x','0x'])
    await call(pool,raw.deposit,400n)
    await reject('买入全额等于协议费加代发费','Minimum',raw.trade)
    eq(await bal(pool),400n)
    eq(await get('count'),1n)
  })
  await step('deposit',depData(d),d.value)
  await trial(async()=>{
    const old=await get('root')
    await vm.stateManager.putStorage(address(pool),hexToBytes(toHex(BigInt(layout.count),{size:32})),hexToBytes('0x100000'))
    await call(pool,depData(d),amount)
    eq(await get('treeId'),1)
    eq(await get('count'),1n)
    eq(await get('root'),old)
    for(const i of [0,1])eq(await get('inTree',i,old),true)
    const copy=structuredClone(events[0])
    copy.args.tree=1
    const state=await recover(seed,[...events,copy])
    assert(state.notes[0].nullifier!==state.notes[1].nullifier)
    audit.checks.push('模拟满树切换，同位置同叶跨树不冲突')
  })
  await checkState('deposit',amount,0n)
  const price=await get('price',token)
  const order={...priceOrder(OKB,token,amount,deadline,user),triggerKind:1,triggerPrice:price*2n}
  const buy=await make(seed,events,order,audit.proofs)
  const change=(x,k,v)=>encode({...x,order:{...x.order,[k]:v}})
  const wrong=(name,reason,data)=>reject(name,reason,data)
  for(const [k,v,why] of [
    ['tokenIn',other,'InvalidRoute'],['amountIn',amount-1n,'Statement'],['tokenOut',other,'NotVect'],
    ['minOut',2n],['deadline',deadline+1n],['triggerKind',0],['triggerPrice',price+1n],
    ['executor',OKB],['relayFee',1n],['partialOut',(await prepareDeposit(stranger,1n)).partial]
  ])await wrong('order.'+k,why??'ExternalData',change(buy,k,v))
  for(let j=0;j<3;j++)await wrong('memo.'+j,'ExternalData',encode({...buy,memos:buy.memos.map((m,i)=>j===i?flip(m):m)}))
  await wrong('过期','Expired',change(buy,'deadline',99n))
  await reject('执行人不符','Executor',encode(buy),0n,other)
  await wrong('上限没到','Trigger',change(buy,'triggerPrice',price-1n))
  await wrong('非法触发类型','Trigger',change(buy,'triggerKind',3))
  const pv=(x,i)=>encode({...x,publicInputs:flip(x.publicInputs,i*8)})
  await wrong('未知根','UnknownRoot',pv(buy,16))
  await wrong('错误树号','UnknownRoot',pv(buy,40))
  await wrong('费率调低','Fee',pv(buy,7))
  await wrong('成交归属替换','InvalidProof',pv(buy,36))
  await wrong('假找零','InvalidProof',pv(buy,28))
  await wrong('篡改证明','InvalidProof',encode({...buy,proof:flip(buy.proof)}))
  await wrong('截断证明','InvalidProof',encode({...buy,proof:buy.proof.slice(0,-2)}))
  await wrong('尾随字节','InvalidProof',encode({...buy,proof:buy.proof+'00'}))
  await wrong('同笔双花','AlreadySpent',encode({...buy,publicInputs:buy.publicInputs.slice(0,386)+buy.publicInputs.slice(322,386)+buy.publicInputs.slice(450)}))
  await reject('单地址超额','Cap',depData(d),amount*2n+1n)
  await trial(async()=>{
    await call(pool,depData(d),amount*2n)
    await reject('总存款超额','Cap',depData(d),amount*2n+1n,other)
  })
  const expensive=await make(seed,events,{...order,minOut:(1n<<96n)-1n})
  await wrong('成交净额太少','Minimum',encode(expensive))
  await trial(async()=>{
    await graduate()
    await wrong('毕业后成交净额太少','Minimum',encode(expensive))
    eq(await get('spent',digest(expensive.publicInputs,20)),false)
    eq(await bal(pool),amount)
    eq(await tokensOf(pool),0n)
  })
  await reject('trade 超过 118000 字节','Statement',encode(buy)+'00'.repeat(118001-(encode(buy).length-2)/2))
  await configure(0,other)
  await wrong('非 OKB 计价','NonNative',encode(buy))
  await configure(6)
  await wrong('伪造交易对','PairMismatch',encode(buy))
  await configure(1)
  await wrong('代币重入','Reentry',encode(buy))
  await configure()
  eq(await get('spent',digest(buy.publicInputs,20)),false)
  await checkState('rollback',amount,0n)
  const own=await recover(seed,events)
  await assert.rejects(prove({seed:stranger,inputs:own.notes,leaves:own.trees[0],pool,chainId:196,feeBps:bps,order}),/不属于/)
  audit.rejected['他人钥匙花存款']='客户端归属检查'
  await trial(async()=>{
    const e2=(await call(pool,depData(d),amount,other)).events
    const pair=events.concat(e2),state=await recover(seed,pair)
    eq(state.notes.length,2)
    assert(state.notes[0].nullifier!==state.notes[1].nullifier)
    const x=await make(seed,pair,exitOrder(OKB,amount,deadline,user),audit.proofs,amount/4n)
    const later=await prepareDeposit(stranger,amount)
    pair.push(...(await call(pool,depData(later),amount,other)).events)
    assert.notEqual(await get('root'),digest(x.publicInputs,16))
    pair.push(...(await call(pool,encode(x))).events)
    const restored=await recover(seed,pair)
    eq(restored.notes.length,2)
    eq(restored.balances[OKB],amount)
    eq((await recover(stranger,pair)).balances[OKB],amount)
    eq(await bal(pool),amount*2n)
    audit.checks.push('相同叶子按位置双输入，旧根可用，两个非零找零')
  })
  await trial(async()=>{
    const logs=(await executeAsContract(encode(buy))).events
    eq(await get('credit',OKB,user),relay)
    eq(await get('credit',token,user),0n)
    eq(fill(logs).net,fill(logs).gross)
    await reject('锁定中的代发费','LockedToken',poolCall('claim',token))
    await executeAsContract(poolCall('claimTo',OKB,recipient))
    eq(await bal(recipient),relay)
    eq(await get('credit',OKB,user),0n)
    audit.checks.push('买入拒收 OKB 时记入代发方，未毕业也可另址领取 OKB')
  })
  await trial(async()=>{
    await graduate()
    const q=await quote(order)
    bill(fill((await call(pool,encode(buy))).events),q)
    eq(await tokensOf(pool),q[3])
    audit.checks.push('曲线买单同一份证明在毕业后改走 V2，按执行时储备成交')
  })
  const qBuy=await quote(order),preBuy=await bal(user)
  const got=fill(await step('buy',encode(buy)))
  audit.buy=bill(got,qBuy)
  eq(got.net,got.gross)
  eq(got.swapIn+got.fee+got.relay,amount)
  eq(got.fee,amount*BigInt(bps)/10000n)
  eq(await bal(user),preBuy+relay)
  eq(await bal(curve),got.swapIn)
  eq(await get('credit',token,treasury),0n)
  eq(await get('credit',token,user),0n)
  await checkState('buy',0n,got.net)
  await wrong('重放','AlreadySpent',encode(buy))
  const tokenExit=await make(seed,events,exitOrder(token,got.net,deadline,user))
  await wrong('未毕业取币','LockedToken',encode(tokenExit))
  await trial(async()=>{
    await configure(4)
    await wrong('transfer 返回 false','TransferFailed',encode(tokenExit))
    await configure(5)
    await wrong('收款少到账','BalanceDelta',encode(tokenExit))
    await configure(3)
    await call(pool,encode(tokenExit))
    eq(await tokensOf(recipient),got.net-relay)
    eq(await tokensOf(user),relay)
    eq(await tokensOf(pool),0n)
    eq(await get('credit',token,treasury),0n)
    audit.checks.push('毕业后取币，用户与执行人按原币分账，代币账本为零')
  })
  await configure()
  const sellOrder={...priceOrder(token,OKB,got.net,deadline,user),triggerKind:2,triggerPrice:await get('price',token)}
  const sell=await make(seed,events,sellOrder,audit.proofs)
  await wrong('下限没到','Trigger',change(sell,'triggerPrice',sellOrder.triggerPrice+1n))
  await configure(2)
  await wrong('approve 返回 false','TransferFailed',encode(sell))
  await configure()
  await trial(async()=>{
    await graduate()
    const q=await quote(sellOrder)
    bill(fill((await call(pool,encode(sell))).events),q)
    eq(await tokensOf(pool),0n)
    eq(await bal(pool),got.fee+q[1]-relay)
    audit.checks.push('曲线卖单同一份证明在毕业后改走 V2，WOKB 解包成功')
  })
  await trial(async()=>{
    await configure(6)
    await wrong('毕业时交易对未就绪','PairMismatch',encode(sell))
    eq(await get('spent',digest(sell.publicInputs,20)),false)
    eq(await tokensOf(pool),got.net)
    eq(await get('root'),digest(sell.publicInputs,16))
  })
  const qSell=await quote(sellOrder)
  await reject('卖出报价全额等于两费','Minimum',poolCall('quote',token,OKB,got.net,qSell[1]-qSell[2]))
  const exhausted=await make(seed,events,{...sellOrder,relayFee:qSell[1]-qSell[2]})
  await wrong('卖出全额等于两费','Minimum',encode(exhausted))
  eq(await tokensOf(pool),got.net)
  eq(await get('spent',digest(sell.publicInputs,20)),false)
  const out=await trial(async()=>{
    await set(treasury,c.RejectOKB.code)
    const r=await executeAsContract(encode(sell))
    eq(await get('credit',OKB,user),relay)
    eq(await get('credit',OKB,treasury),got.fee+qSell[2])
    const x=await make(seed,[...events,...r.events],exitOrder(OKB,qSell[3],deadline,user),audit.proofs)
    await executeAsContract(encode(x))
    eq(await get('credit',OKB,user),relay*2n)
    eq(await bal(recipient),qSell[3]-relay)
    await call(pool,poolCall('claimTo',OKB,other),0n,guardian)
    eq(await get('credit',OKB,user),relay*2n)
    await reject('拒收地址直接领取','TransferFailed',poolCall('claim',OKB),0n,treasury)
    eq(await get('credit',OKB,treasury),got.fee+qSell[2])
    await call(treasury,enc('RejectOKB','submit',pool,poolCall('claimTo',OKB,recipient)),0n,other)
    await executeAsContract(poolCall('claimTo',OKB,recipient))
    eq(await bal(pool),0n)
    eq(await bal(recipient),qSell[1]+got.fee)
    audit.checks.push('两合约拒收 OKB，卖出与取出均成功，guardian 不能领取，原受益人改址领清')
    return x
  })
  // Run the ordinary sell and withdrawal through a complete freeze of new deposits.
  await manage('setAddressCap',0n)
  await manage('setTotalCap',0n)
  await manage('setMinDeposit',2n**256n-1n)
  await manage('setDepositsPaused',true)
  await reject('暂停仅挡存款','Paused',depData(d),1n)
  eq(await get('depositsPaused'),true)
  eq(await get('addressCap'),0n)
  eq(await get('totalCap'),0n)
  const before=await bal(user),back=fill(await step('sell',encode(sell)))
  audit.sell=bill(back,qSell)
  eq(back.net+back.fee+back.relay,back.gross)
  eq(back.fee,back.gross*BigInt(bps)/10000n)
  eq(await bal(user),before+relay)
  eq(await bal(curve),got.swapIn-back.gross)
  eq(await view(token,'LocalCoin','allowance',pool,curve),0n)
  await checkState('sell',back.net,0n)
  // Changing the relay receiver's fallback does not alter the user's note or proof.
  eq(digest(out.publicInputs,16),await get('root'))
  eq(out.order.amount,back.net)
  await wrong('改提现地址','ExternalData',change(out,'recipient',other))
  await wrong('改提现代发费','ExternalData',change(out,'relayFee',1n))
  await wrong('取出金额等于代发费','InvalidAmount',change(out,'relayFee',back.net))
  await wrong('取出金额小于代发费','InvalidAmount',change(out,'relayFee',back.net+1n))
  await wrong('改提现执行人','ExternalData',change(out,'executor',OKB))
  await reject('取出执行人不符','Executor',encode(out),0n,other)
  for(let j=0;j<2;j++)await wrong('取出 memo.'+j,'ExternalData',change(out,'memos',out.order.memos.map((m,i)=>j===i?flip(m):m)))
  const preExit=await bal(user)
  await step('withdraw',encode(out))
  eq(await bal(recipient),back.net-relay)
  eq(await bal(user),preExit+relay)
  await checkState('withdraw',0n,0n)
  eq(await bal(pool),back.fee+got.fee)
  eq(await get('deposited'),back.fee+got.fee)
  eq(await tokensOf(pool),0n)
  await wrong('取出重放','AlreadySpent',encode(out))
  audit.checks.push('最坏 guardian 限额双零且暂停，仍正常卖出和代发取出，仅余 OKB 协议费')
  await manage('setDepositsPaused',false)
  await manage('setMinDeposit',amount+1n)
  await reject('低于最低存入','InvalidAmount',depData(d),amount)
  await manage('setMinDeposit',0n)
  await reject('恢复后零上限仍有效','Cap',depData(d),1n,other)
  await manage('setAddressCap',amount)
  await manage('setTotalCap',amount+back.fee+got.fee)
  await reject('取出不返还地址额度','Cap',depData(d),1n)
  await call(pool,depData(d),amount,other)
  eq(await get('deposited'),await get('totalCap'))
  await reject('待领款占总限额','Cap',depData(d),1n,recipient)
  await call(pool,poolCall('claim',OKB),0n,treasury)
  eq(await get('deposited'),amount)
  eq(await bal(treasury),back.fee+got.fee)
  await call(pool,depData(d),1n,recipient)
  eq(await get('deposited'),amount+1n)
  audit.checks.push('恢复后历史地址限额未释放，取出与领取释放实际总额度，待领 OKB 计入占用')
  audit.checks.push('独立 BIP-39 校验、错误校验和、陌生助记词、逐步清空重扫')
  for(const k of ['buy','sell'])assert(audit.gas[k].bytes<=metrics.maxTrade&&audit.gas[k].total<=30000000)
  return audit
}

if(isMainThread){
  const start=Date.now()
  const edges=new Worker(new URL(import.meta.url),{execArgv:[]})
  const extra=new Promise((resolve,reject)=>{
    edges.once('message',resolve)
    edges.once('error',reject)
    edges.once('exit',code=>{if(code)reject(Error('边界测试退出 '+code))})
  })
  const [audit,other]=await Promise.all([suite(),extra])
  assert(!Object.keys(other.rejected).some(k=>k in audit.rejected))
  Object.assign(audit.rejected,other.rejected)
  audit.checks.push(...other.checks)
  audit.proofs.push(...other.proofs)
  audit.junk=other.junk
  audit.seconds=(Date.now()-start)/1000
  save('离线.json',audit)
  console.log('反例',Object.keys(audit.rejected).length,'通过，耗时',audit.seconds)
}else parentPort.postMessage(await suite())
