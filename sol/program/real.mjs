import assert from 'node:assert/strict'
import {generateSeed, prepareDeposit, recover, prove, meter, leaf, merkle, stages} from '../client/index.mjs'
import {bytes, hex} from '../client/codec.mjs'
import {entry,tokenData,rent,token} from './host.mjs'

const magic = Buffer.from('53454c4f524101','hex')
const hash = (d,i) => hex(d.subarray(i,i+32))
const u64 = (d,i) => d.readBigUInt64LE(i)
function events(rows, type) {
  return rows.filter(b => {
    assert.ok(b.subarray(0,7).equals(magic))
    return b[7] === type
  }).map(b => b.subarray(8))
}
function one(tx, type) {
  assert.ok(tx.ok)
  const rows = events(tx.events,type)
  assert.equal(rows.length,1)
  return rows[0]
}
function note(d) {
  assert.equal(d.length,62+d.readUInt16LE(60))
  return {type:1,tree:d.readUInt32LE(),index:Number(u64(d,4)),leaf:hash(d,12),
    asset:d.readUInt32LE(44),unlockDay:d.readUInt32LE(48),amount:u64(d,52),memo:hex(d.subarray(62))}
}
function payout(tx,asset,to,amount) {
  assert.ok(events(tx.events,8).some(d =>
    d.length === 44 && d.readUInt32LE() === asset && hash(d,4) === hex(to) && u64(d,36) === amount))
}

export async function real(f) {
  const start = performance.now(), seed = await generateSeed(), relayFee = 5000n
  const spent = new Set(), leaves = [], proofs = []
  let now = f.snap.time, sol = 100_000_000n, token = 0n, notes = []
  // 只从已提交的自我 CPI 事件重建树、余额和作废标记。
  async function sync() {
    const ns = events(f.events,1).map(note)
    const used = events(f.events,2).map(d => ({type:2,nf:[hash(d,0),hash(d,32)]}))
    assert.deepEqual(used.flatMap(e => e.nf),[...spent])
    const n = ns.length-leaves.length
    for (const a of ns.slice(leaves.length)) {
      assert.equal(a.tree,0)
      assert.equal(a.index,leaves.length)
      leaves.push(a.leaf)
    }
    if (n) {
      const d = one(await f.append(n),4)
      assert.deepEqual([d.readUInt32LE(),Number(u64(d,4)),hash(d,12)],[0,leaves.length,merkle(leaves).root])
    }
    notes = await recover(seed,[...ns,...used])
    const total = [0n,0n,0n]
    for (const x of notes) {
      assert.ok(!spent.has(x.nf))
      assert.equal(leaves[x.index],x.leaf)
      total[x.asset] += x.amount
    }
    assert.deepEqual(total,[0n,sol,token])
  }
  async function deposit(asset,amount,unlock=0) {
    const {part,memo} = await prepareDeposit(seed,asset,amount,!!unlock)
    const d = note(one(await f.deposit(asset,amount,part,memo,unlock?1:0),1))
    assert.deepEqual([d.asset,d.unlockDay,d.amount,d.leaf,d.memo],[asset,unlock,amount,leaf(part,asset,amount,unlock),memo])
    await sync()
  }
  async function prepare(name,inputs,order,change0) {
    const t = performance.now(), seen = []
    const x = await prove({seed,programId:f.program,feeBps:25,inputs,leaves,change0,
      order:{...order,executor:f.p,relayFee}},s => seen.push(s))
    assert.deepEqual(seen,stages)
    const pv = bytes(x.publicInputs,328)
    assert.equal(hash(pv,128),merkle(leaves).root)
    const nfs = [hash(pv,160),hash(pv,192)]
    assert.notEqual(...nfs)
    assert.deepEqual(nfs.slice(0,inputs.length),inputs.map(n => n.nf))
    proofs.push({name,ms:Math.round(performance.now()-t),bytes:(x.proof.length-2)/2})
    return {...x,pv,nfs}
  }
  async function submit(x,unlockAt) {
    const id = await f.begin(x.proof,x.publicInputs)
    const finish = fail => f.finish(id,x.publicInputs,x.order,x.memos,fail,{route:f.snap.accounts})
    if (unlockAt) {
      const before = f.events.length
      assert.equal((await finish(true)).ok,false)
      assert.equal(f.events.length,before)
      await f.time(unlockAt)
    }
    const tx = await finish(false)
    const d = one(tx,2)
    payout(tx,x.order.asset??1,f.p,relayFee)
    assert.deepEqual([hash(d,0),hash(d,32)],x.nfs)
    for (const nf of x.nfs) {
      assert.ok(!spent.has(nf))
      spent.add(nf)
    }
    const changes = events(tx.events,1).map(note)
    assert.equal(changes.length,x.order.assetIn?3:2)
    const data = new DataView(x.pv.buffer,x.pv.byteOffset,x.pv.byteLength)
    assert.deepEqual(changes.slice(0,2).map(n => [n.leaf,n.asset,n.unlockDay,n.amount,n.memo]),
      [0,1].map(i => [hash(x.pv,224+32*i),data.getUint32(0,true),data.getUint32(24,true),0n,x.memos[i]]))
    return tx
  }
  async function trade(buy,amountIn) {
    const [assetIn,assetOut] = buy ? [1,2] : [2,1]
    const swapIn = buy ? amountIn-amountIn*25n/10000n-relayFee : amountIn
    const gross = f.snap.quote(buy,swapIn,(await f.call({get:f.snap.keys})).accounts)
    const fee = (buy ? amountIn : gross)*25n/10000n
    const net = buy ? gross : gross-fee-relayFee
    const order = {assetIn,assetOut,amountIn,minOut:net,deadline:now+600,venue:f.snap.venue,pool:f.pool,
      triggerKind:0,triggerPrice:0n}
    const x = await prepare(buy?'buy':'sell',[notes.find(n => n.asset===assetIn)],order,buy?30_000_000n:0n)
    const tx = await submit(x), d = one(tx,3)
    payout(tx,1,f.treasury,fee)
    assert.deepEqual([d.readUInt32LE(),d.readUInt32LE(4),...[8,16,24,32,40,48].map(i => u64(d,i))],
      [assetIn,assetOut,amountIn,swapIn,gross,fee,relayFee,net])
    const out = note(events(tx.events,1)[2])
    assert.deepEqual([out.leaf,out.amount,out.memo],[leaf(x.order.partialOut,assetOut,net),net,x.memos[2]])
    sol += buy ? -amountIn : net
    token += buy ? net : -amountIn
    await sync()
  }

  await deposit(1,sol)
  await trade(true,40_000_000n)
  await trade(false,token)
  const amount = 32_000_000n
  const exit = await prepare('exit',notes.slice(0,2),{asset:1,amount,recipient:f.recipient,deadline:now+600},14_000_000n)
  payout(await submit(exit),1,f.recipient,amount-relayFee)
  sol -= amount
  await sync()

  // 两个独立输入共用已知根。第二笔在第一笔更新根之后提交。
  const units = 4096, unitLamports = 250n, cost = BigInt(units)*unitLamports+relayFee
  for (const ks of [[0,2049],[units,null]]) {
    const inputs = notes.filter(n => n.asset===1 && n.amount>=cost)
    const batch = await Promise.all(ks.map(async (k,i) => {
      const m = meter(units)
      const x = await prepare(k===null?'expiry':'meter-'+k,[inputs[i]],{amount:cost,root:m.root,
        units,unitLamports,payee:f.payee,expiresAt:now+60})
      return {m,x,k}
    }))
    for (const {m,x,k} of batch) {
      const d = one(await submit(x),5)
      assert.deepEqual([hash(d,0),d.readUInt16LE(32),u64(d,34),hash(d,42),Number(d.readBigInt64LE(74))],
        [m.root,units,unitLamports,hex(f.payee),now+60])
      sol -= cost
      await sync()
      const count = k??0, paid = BigInt(count)*unitLamports, refund = cost-relayFee-paid
      if (k===null) {
        now += 61
        await f.time(now)
      }
      const tx = await f.close(m.root,count,m.reveal(count),k===null), e = one(tx,6)
      assert.deepEqual([hash(e,0),e.readUInt16LE(32),u64(e,34),u64(e,42)],[m.root,count,paid,refund])
      if (paid) payout(tx,1,f.payee,paid)
      const out = events(tx.events,1).map(note)
      assert.deepEqual(out.map(n => [n.leaf,n.amount,n.memo]),
        refund ? [[leaf(x.order.partialRefund,1,refund),refund,x.memos[2]]] : [])
      sol += refund
      await sync()
    }
  }

  const unlock = Math.ceil((Math.floor(now/86400)+30)/7)*7
  token = 1_000_000n
  await seedWallet(f,token)
  await deposit(2,token,unlock)
  const locked = notes.find(n => n.asset===2)
  assert.equal(locked.unlockDay,unlock)
  await f.time(unlock*86400-1)
  const x = await prepare('unlock',[locked],{asset:2,amount:token,recipient:f.recipient,deadline:unlock*86400+60})
  payout(await submit(x,unlock*86400),2,f.recipient,token-relayFee)
  token = 0n
  await sync()
  assert.deepEqual([proofs.length,leaves.length,spent.size],[8,23,16])
  assert.equal((await f.read(f.vault)).lamports,sol+rent(0))
  assert.equal((await f.read(f.vata)).data.readBigUInt64LE(64),0n)
  return {proofs,ms:Math.round(performance.now()-start),leaves:leaves.length,nfs:spent.size,sol:String(sol)}
}

async function seedWallet(f,n){
  assert.deepEqual(f.snap.token,token)
  await f.set(entry(f.ata,token,rent(165),tokenData(f.mint,f.p,n)),
    entry(f.dst,token,rent(165),tokenData(f.mint,f.recipient,0n)))
}
