import {createHash,createPublicKey,randomBytes,verify} from 'node:crypto'
import {createRequire} from 'node:module'
import {Fault,isMint} from '../../server/common.mjs'
import {unbase58} from '../../app/pool/wire.mjs'
import {transaction,unpack,MEMO} from '../launch/common.mjs'
import {BUDGET} from '../launch/priority.mjs'
import {paid} from '../launch/payment.mjs'
import {atomic,json} from './store.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const wallet=s=>isMint(s) && unbase58(s).length===32
const hash=s=>createHash('sha256').update(s).digest('hex')
const valid=n=>Number.isSafeInteger(n) && n>0
const bad=()=>new Fault('INVALID_PAYMENT','The payment does not match the specified model, amount and recipient.',422)
const denied=()=>new Fault('UNAUTHORIZED','The payment or access credential could not be authenticated.',403)
const disabled=()=>new Fault('DISABLED','This payment method is disabled.',409)
const check=(pub,bytes,sig)=>{
  if(!wallet(pub) || sig.length!==64) throw denied()
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(unbase58(pub)).toString('base64url')}})
  if(!verify(null,bytes,key,sig)) throw denied()
}
function signed(pub,text,sig) {
  if(typeof sig!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(sig)) throw denied()
  const raw=Buffer.from(sig,'base64')
  if(raw.toString('base64')!==sig) throw denied()
  check(pub,Buffer.from(text),raw)
}
function split(n,rule) {
  const {computePct,creatorPct,platformPct,buybackPct}=rule
  const ratios=[computePct,creatorPct,platformPct,buybackPct]
  if(!ratios.every(p=>Number.isInteger(p) && p>=0) || ratios.reduce((a,b)=>a+b)!==100 || !valid(rule.lamportsPerCall))
    throw RangeError('API revenue shares must total 100% and the unit price must be a positive integer.')
  const weights=ratios.map(p=>BigInt(n)*BigInt(p)), portions=weights.map(w=>w/100n)
  const tail=Number(BigInt(n)-portions.reduce((a,b)=>a+b))
  for(const i of [0,1,2,3].sort((a,b)=>Number(weights[b]%100n-weights[a]%100n)).slice(0,tail)) portions[i]++
  const [compute,creator,platform,buyback]=portions
  return {computeLamports:String(compute),creatorLamports:String(creator),buybackLamports:String(buyback),
    platformRevenueLamports:String(platform)}
}

export function payments({db,config,rpc,desk,host,now}) {
  const {fee,platformWallet:recipient}=config, api=fee.api
  if(api?.enabled) split(0,api)
  db.exec(`CREATE TABLE IF NOT EXISTS payment_quotes(id TEXT PRIMARY KEY,created INTEGER,body TEXT);
    CREATE TABLE IF NOT EXISTS payments(tx TEXT PRIMARY KEY,mint TEXT,payer TEXT,receipt TEXT,credential TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS quota_uses(tx TEXT REFERENCES payments,request TEXT,machine TEXT,at INTEGER,PRIMARY KEY(tx,request));`)
  for(const table of ['payments','quota_uses']) for(const op of ['UPDATE','DELETE'])
    db.exec(`CREATE TRIGGER IF NOT EXISTS immutable_${table}_${op} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT,'append only'); END;`)
  const count=tx=>db.prepare('SELECT count(*) n FROM quota_uses WHERE tx=?').get(tx).n
  function settled(mint) {
    const row=desk.exists(mint)
    if (!db.prepare("SELECT 1 FROM events JOIN records USING(tx) WHERE kind='launch' AND mint=? AND final=1").get(mint))
      throw new Fault('PENDING','The model launch has not reached finalized status.',409)
    return row
  }
  function enabled(kind) {
    if(!recipient || !(kind==='api'?api?.enabled:kind==='topup' && fee.compute?.enabled)) throw disabled()
  }
  async function prepare({mint,payer,kind,quantity,lamports}) {
    enabled(kind)
    if(!wallet(mint) || !wallet(payer) || payer===recipient) throw bad()
    const {creator}=settled(mint)
    let amount,allocation
    if(kind==='api') {
      if(!valid(quantity) || lamports!=null) throw bad()
      amount=quantity*api.lamportsPerCall
      if (!valid(amount)) throw bad()
      allocation=split(amount,api)
    } else {
      if(quantity!=null || typeof lamports!=='string' || !/^[1-9]\d{0,15}$/.test(lamports) || !valid(+lamports)) throw bad()
      amount=+lamports
      allocation={computeLamports:lamports}
    }
    const kit=load('@solana/kit'), {getTransferSolInstruction}=load('@solana-program/system')
    const id=randomBytes(16).toString('hex')
    const memo=['selora',kind,mint,quantity??amount,id].join(':')
    const block=(await rpc('getLatestBlockhash',[{commitment:'confirmed'}])).value
    const raw=await transaction(payer,[
      getTransferSolInstruction({source:kit.createNoopSigner(payer),destination:recipient,amount:BigInt(amount)}),
      {programAddress:MEMO,data:Buffer.from(memo)}
    ],rpc,block,'payment')
    // 锁定报价与待签消息，防止改价后补签过期订单或将公开签名认领到另一个钱包。
    const terms={mint,kind,payer,recipient,creator,memo,lamports:String(amount),quantity,...allocation}
    db.prepare('INSERT INTO payment_quotes VALUES(?,?,?)').run(id,now(),json({...terms,message:Buffer.from(raw.messageBytes).toString('base64')}))
    return {...terms,...block,transactions:[kit.getBase64EncodedWireTransaction(raw)]}
  }
  function grant(receipt,proof) {
    if(receipt.kind==='topup') return {}
    const message=['Selora API access v1',receipt.mint,receipt.tx].join('\n')
    signed(receipt.payer,message,proof)
    return {token:hash('Selora API token v1\n'+message+'\n'+proof)}
  }
  async function confirm({mint,tx,proof}) {
    if(!wallet(mint) || typeof tx!=='string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(tx) || unbase58(tx).length!==64) throw bad()
    const model=settled(mint)
    const saved=()=>db.prepare('SELECT * FROM payments WHERE tx=?').get(tx)
    let row=saved()
    if(!row) {
      const x=await rpc('getTransaction',[tx,{encoding:'json',maxSupportedTransactionVersion:1,commitment:'finalized'}])
      if(!x) throw new Fault('PENDING','The payment has not reached finalized status.',409)
      const t=unpack(x)
      if(t?.signature!==tx || !Number.isSafeInteger(x.blockTime) || !Number.isSafeInteger(x.slot)) throw bad()
      const ix=t.outer.filter(i=>i.program!==BUDGET)
      const memo=Buffer.from(ix[1]?.data??[]).toString()
      let terms
      if(memo==='selora:topup:'+mint) {
        enabled('topup')
        const raw=Buffer.from(ix[0]?.data??[])
        if(raw.length!==12) throw bad()
        const lamports=String(raw.readBigUInt64LE(4))
        terms={mint,kind:'topup',memo,payer:t.signers[0],recipient,lamports,computeLamports:lamports}
      } else {
        const q=db.prepare('SELECT body FROM payment_quotes WHERE id=?').get(memo.split(':').at(-1))
        if(!q) throw bad()
        const {message,...rest}=JSON.parse(q.body)
        check(rest.payer,Buffer.from(message,'base64'),unbase58(tx))
        terms=rest
      }
      if(terms.mint!==mint || terms.recipient!==recipient || (terms.creator && terms.creator!==model.creator) ||
          !paid(x,terms.payer,recipient,Number(terms.lamports),terms.memo,true)) throw bad()
      const receipt={...terms,tx,slot:x.slot,at:x.blockTime}
      const {token}=grant(receipt,proof)
      atomic(db,()=>{
        const fresh=db.prepare('INSERT OR IGNORE INTO payments VALUES(?,?,?,?,?)')
          .run(tx,mint,terms.payer,json(receipt),token?hash(token):null)
        if(fresh.changes) db.prepare('INSERT INTO ledger(mint,at,kind,lamports,tx,ref,details) VALUES(?,?,?,?,?,?,?)')
          .run(mint,receipt.at,terms.kind,BigInt(terms.computeLamports),tx,'payment:'+tx,json(receipt))
      })
      row=saved()
      if(!row) throw bad()
      if(fee.compute?.enabled) await host.refresh().catch(()=>{})
      desk.notify(new Set([mint]))
    }
    if(row.mint!==mint) throw bad()
    const receipt=JSON.parse(row.receipt), {token}=grant(receipt,proof)
    if(!token) return receipt
    if(hash(token)!==row.credential) throw denied()
    return {...receipt,token,remaining:receipt.quantity-count(tx)}
  }

  function quota({mint,requestId,machine,at,signature},auth,consume) {
    enabled('api')
    const token=/^Bearer ([a-f0-9]{64})$/.exec(auth)?.[1]
    if(!token || !wallet(mint)) throw denied()
    const credential=hash(token)
    const row=db.prepare('SELECT tx,receipt FROM payments WHERE credential=? AND mint=?').get(credential,mint)
    if(!row) throw denied()
    const {tx}=row,{quantity}=JSON.parse(row.receipt)
    if(!consume) return {mint,quantity,remaining:quantity-count(tx)}
    if(typeof requestId!=='string' || !/^[a-zA-Z0-9_-]{16,96}$/.test(requestId) ||
      !Number.isSafeInteger(at) || Math.abs(Math.floor(now()/1000)-at)>60) throw denied()
    signed(machine,['Selora API debit v1',mint,credential,requestId,at].join('\n'),signature)
    return atomic(db,()=>{
      const remaining=quantity-count(tx)
      const prior=db.prepare('SELECT machine FROM quota_uses WHERE tx=? AND request=?').get(tx,requestId)
      if(prior?.machine===machine) return {mint,requestId,remaining,duplicate:true}
      if(prior || !host.status(mint).machines.includes(machine)) throw denied()
      if(remaining<=0) throw new Fault('NO_QUOTA','The model quota has been exhausted.',409)
      db.prepare('INSERT INTO quota_uses VALUES(?,?,?,?)').run(tx,requestId,machine,Math.floor(now()/1000))
      return {mint,requestId,remaining:remaining-1,duplicate:false}
    })
  }
  return {prepare,confirm,quota}
}
