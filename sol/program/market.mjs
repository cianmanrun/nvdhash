import {fixture,stats,substitutions} from './testlib.mjs'
import {generateSeed,prepareDeposit,prove,recover,merkle} from '../client/index.mjs'
import {buf,hex,random,rent,makeSession} from './host.mjs'
import assert from 'node:assert/strict'

export const production='target/sbpfv3-solana-solana/release/selora.so'
function notes(tx){
  return tx.events.filter(d=>d[7]===1).map(d=>({type:1,tree:d.readUInt32LE(8),index:Number(d.readBigUInt64LE(12)),
    leaf:'0x'+hex(d.subarray(20,52)),asset:d.readUInt32LE(52),unlockDay:d.readUInt32LE(56),amount:d.readBigUInt64LE(60),
    memo:'0x'+hex(d.subarray(70))}))
}
export async function market(symbol){
  const f=await fixture(true,false,production,symbol)
  try{
    const s=f.snap,seed=await generateSeed(),initial=10000000n
    const dep=await prepareDeposit(seed,1,initial,false)
    const all=notes(await f.deposit(1,initial,dep.part,dep.memo))
    await f.append(1)
    const rows=[]
    let amount=1000000n
    for(const isBuy of [true,false]){
      const assetIn=isBuy?1:2
      const before=f.records.length
      const input=(await recover(seed,all)).find(x=>x.asset===assetIn)
      const relayFee=5000n
      const swapIn=isBuy?amount-amount*25n/10000n-relayFee:amount
      const received=s.quote(isBuy,swapIn,isBuy?undefined:(await f.call({get:s.keys})).accounts)
      const net=isBuy?received:received-received*25n/10000n-relayFee
      const order={assetIn,assetOut:3-assetIn,amountIn:amount,minOut:net,deadline:s.time+3600,venue:s.venue,pool:s.pool,
        triggerKind:isBuy?1:0,triggerPrice:s.price,executor:f.p,relayFee}
      const money=async a=>(await f.read(a)).lamports
      const balance=await money(f.p)
      const x=await prove({seed,programId:f.program,feeBps:25,inputs:[input],leaves:all.map(n=>n.leaf),order})
      const d=await f.begin(x.proof,x.publicInputs)
      const session=makeSession(f.p,d)
      assert.equal(await money(session),rent(6744))
      const tx=f.finishIx(d,x.publicInputs,x.order,x.memos,{route:s.accounts})
      const label=symbol+(isBuy?'Buy':'Sell')
      const standalone=await f.call({ix:[tx],dry:true})
      assert(standalone.ok,standalone.err)
      for(let i=0;i<tx[1].length;i++){
        const fake=structuredClone(tx)
        fake[1][i][0]=hex(random())
        const a=await f.call({ix:[fake],dry:true})
        assert(!a.ok&&a.cu>0,label+' accepted account '+i)
        substitutions.push([label,i,a.err])
      }
      const actual=await f.call({ix:[tx,f.appendIx(3)],trace:true})
      assert(actual.ok&&actual.cu<=1400000&&actual.bytes>0&&actual.bytes<=4096,actual.err)
      assert(actual.invoked.includes(s.keys[11]))
      const fill=actual.events.find(x=>x[7]===3)
      assert.equal(fill.readBigUInt64LE(32),received)
      assert.equal(fill.readBigUInt64LE(56),net)
      assert.equal(await money(s.accounts[10][0]),0n)
      assert.equal(await money(session),0n)
      const paid=balance-(await money(f.p))+relayFee
      all.push(...notes(actual))
      const root=actual.events.find(x=>x[7]===4)
      assert.deepEqual(root.subarray(20),buf(merkle(all.map(n=>n.leaf)).root))
      const used=f.records.slice(before)
      assert.equal(used.length,37)
      stats.push({label,real:true,cu:standalone.cu,accounts:tx[1].length,data:tx[0].length/2,bytes:standalone.bytes})
      rows.push({symbol,slot:s.slot,buy:isBuy,swapIn:String(swapIn),gross:String(received),net:String(net),
        cu:standalone.cu,accounts:tx[1].length,bytes:standalone.bytes,rent:String(paid),priorityExcluded:true,
        combined:{cu:actual.cu,bytes:actual.bytes},transactions:used.length+1,
        combinedTotal:used.reduce((n,x)=>n+x.cu,actual.cu)})
      amount=net
    }
    return rows
  }finally{await f.stop()}
}
