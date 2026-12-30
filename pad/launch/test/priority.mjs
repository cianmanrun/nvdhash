import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {getBase58Decoder,getBase58Encoder,getCompiledTransactionMessageDecoder} from '@solana/kit'
import {createLaunch} from '../index.mjs'
import {readBudget,units,medianPrice,unitPrice,launchPrice} from '../priority.mjs'
import {creator,platform,trader,keeper,certify,machines,details} from './util.mjs'
import {start} from './vm.mjs'
import defaults from '../../config.json' with {type:'json'}

const rows=(...fees)=>fees.map((prioritizationFee,slot)=>({slot,prioritizationFee}))
assert.equal(medianPrice(rows(null,-1,NaN,0,1n,Infinity)),1000)
assert.equal(medianPrice(rows(7000n,11001)),9001)
assert.equal(medianPrice(rows(1n<<63n)),100000)
assert.equal(medianPrice(rows(0,200000)),100000)
assert.equal(medianPrice(rows(...Array(45).fill(0),...Array(30).fill(20000)).reverse()),20000)
assert.equal(medianPrice([...rows(9000,7000,5000),...Array(10).fill({slot:3,prioritizationFee:12345})]),8000)
assert.equal(await unitPrice({getRecentPrioritizationFees(){throw Error('RPC')}}),1000)
const priceFor=list=>launchPrice({getRecentPrioritizationFees:()=>({send:()=>list})})
assert.equal(await launchPrice(),20000)
assert.equal(await priceFor(rows(...Array(30).fill(0))),20000)
assert.equal(await priceFor(rows(5000,80000,42000,20000)),42000)
assert.equal(await priceFor(rows(...Array(20).fill(90000),...Array(30).fill(0)).reverse()),20000)
assert.equal(await priceFor(rows(1000000)),100000)
assert.equal(await launchPrice({getRecentPrioritizationFees(){throw Error('RPC')}}),20000)

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const vm=await start()
let samples=[]
const rpc=(name,args)=>name==='getRecentPrioritizationFees'?samples:vm.rpc(name,args)
const settings=structuredClone(defaults)
settings.platformWallet=platform.address
const client=createLaunch({settings,rpc,machines})
const records=[]
async function submit(label,kind,tx,user,price) {
  const msg=getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  assert.deepEqual(readBudget(msg),{limit:units[kind],price})
  for(const mutate of [
    ([a,b])=>b.data.fill(255,1),list=>list.push(list[1]),list=>list.reverse(),
    ([a])=>a.data.fill(0,1),([a])=>a.accountIndices=[0]
  ]) {
    const copy=structuredClone(msg)
    mutate(copy.instructions)
    assert.throws(()=>readBudget(copy),RangeError)
  }
  const {bytes,cu,fee,debit,x}=await vm.send(label,tx,user)
  const signatures=msg.header.numSignerAccounts
  assert.equal(fee,signatures*5000+Math.ceil(units[kind]*price/1e6))
  assert.ok(bytes<=1232 && cu<units[kind])
  records.push({label,bytes,cu,limit:units[kind],price,fee,debit})
  return {x,debit}
}
async function launch(label,params,size,name,symbol,initialBuySol,price) {
  settings.fee.prepay.fileBytes=size
  const card=await certify(params,label)
  const input={...details,card,name,symbol,initialBuySol,uri:'https://seloradark.com/m/'+'a'.repeat(19)}
  const est=await client.estimate(params,{initialBuySol})
  const r=await client.prepare(input)
  assert.equal(est.networkLamports,r.networkLamports)
  const a=await submit(label+' config','setup',r.transactions[0],creator,price)
  const b=await submit(label+' pool',initialBuySol?'initial':'launch',r.transactions[1],creator,price)
  assert.equal(a.debit+b.debit,est.totalLamports)
  const proof=await client.verify(r.mint)
  assert.ok(proof.ok)
  assert.deepEqual(proof.card,card)
  assert.equal(proof.name,name)
  assert.equal(proof.symbol,symbol)
  assert.deepEqual(client.events(b.x)[0].card,card)
  if(initialBuySol) {
    const altered=structuredClone(b.x)
    const ix=altered.transaction.message.instructions[3]
    const bytes=getBase58Encoder().encode(ix.data)
    assert.equal(Buffer.from(bytes).subarray(0,3).toString(),'s2:')
    bytes[bytes.length-1]=50
    ix.data=getBase58Decoder().decode(bytes)
    assert.equal((await client.verify(r.mint,rpc,{transaction:altered})).checks.prepayment,false)
  }
  return r
}
try {
  await vm.fund([creator,trader,keeper,platform])
  const small=['small','134515008',105000000,'SmolLM2 135M','TEST']
  await launch(...small,0,20000)
  await launch('pilot buy',...small.slice(1),'0.001',20000)
  samples=rows(42001,10001,0,50000)
  const price=10001
  const {name,symbol,params}=settings.genesis
  const {mint,pool,config}=await launch('genesis',params,986045568,name,symbol,1,42001)
  samples=rows(12000,10001,0)
  const context={mint,pool,config}
  async function swap(label,side,amount) {
    const {quote,transactions}=await client[side]({...context,owner:trader.address,amount})
    await submit(label,'swap',transactions[0],trader,price)
    return quote.amountOut
  }
  const first=await swap('DBC buy','buy',2_000_000_000n)
  await swap('DBC sell','sell',first/2n)
  await swap('DBC final','buy',100_000_000_000n)
  samples=rows(12000,10001,0,40000,75000)
  const move=await client.migrate(mint,{...context,payer:keeper.address})
  await submit('migration','migration',move.transactions[0],keeper,40000)
  samples=rows(12000,10001,0)
  await vm.tick()
  const out=await swap('DAMM buy','buy',2_000_000_000n)
  await swap('DAMM sell','sell',out/2n)
  for(const [method,user] of [['claimPlatform',platform],['claimCreator',creator]]) {
    const r=await client[method](mint,{...context,positions:move.positions})
    await submit(method,'claim',r.transactions[0],user,price)
  }
  const v=await client.versionMemo(await certify(params,'version'),mint)
  await submit('version','version',v.transactions[0],creator,price)
  samples=rows(9999999999)
  await launch('max','18446744073709',986045568,'模'.repeat(10)+'XX','币'.repeat(3)+'X',1,100000)
  await launch('small cap',...small.slice(1),0,100000)
  await launch('pilot cap',...small.slice(1),'0.001',100000)
  console.table(records)
} finally { vm.close() }
