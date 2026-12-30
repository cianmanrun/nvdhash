import { createPublicKey, randomBytes, verify } from 'node:crypto'
import { createRequire } from 'node:module'
import { unbase58 } from '../../app/pool/wire.mjs'
import { Fault } from '../../server/common.mjs'
import { platformFees, claimPlatform } from '../launch/fees.mjs'

const load=createRequire(new URL('../launch/package.json',import.meta.url))
const denied=()=>new Fault('UNAUTHORIZED','The platform wallet signature is required.',403)
const amounts=r=>({curve:r.dbc.quote,pool:r.damm.quote,graduation:r.migration.quote,total:r.quote})
function sum(rows,keys) {
  return Object.fromEntries(keys.map(k=>[k,rows.reduce((n,r)=>n+r[k],0n)]))
}

export function platformConsole({db,config,rpc,origin,now,desk}) {
  const platform=config.platformWallet, challenges=new Map()
  const hidden=new Set(config.hidden)
  const flag=mint=>hidden.has(mint) && {hidden:true}
  const label=({mint,name,symbol})=>({mint,name,symbol,...flag(mint)})
  function challenge() {
    if(!platform) throw denied()
    const nonce=randomBytes(24).toString('hex'), expires=now()+900000
    const message=['Selora /admin',new URL(origin).origin,platform,nonce,expires].join('\n')
    for(const [key,item] of challenges) if(item.expires<=now()) challenges.delete(key)
    if(challenges.size>=512) challenges.delete(challenges.keys().next().value)
    challenges.set(nonce,{expires,message})
    return {nonce,expires,message}
  }
  function authorize(header) {
    const match=/^Selora ([0-9a-f]{48})\.([A-Za-z0-9+/]{86}==)$/.exec(header)
    const c=match && challenges.get(match[1])
    if(!platform || !c || c.expires<=now()) throw denied()
    const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(unbase58(platform)).toString('base64url')}})
    if(!verify(null,Buffer.from(c.message),key,Buffer.from(match[2],'base64'))) throw denied()
  }

  const migration=db.prepare("SELECT data FROM events WHERE mint=? AND kind='migration' ORDER BY slot DESC,id DESC LIMIT 1")
  async function fees(model,build=false) {
    const {mint,dbc:pool,config:address}=model
    const event=migration.get(mint)
    const result=await (build?claimPlatform:platformFees)(mint,{rpc,settings:config,pool,config:address,
      positions:event && JSON.parse(event.data).positions})
    if(!platform || result.owner!==platform) throw denied()
    return result
  }
  async function revenue(after) {
    const rows=db.prepare('SELECT * FROM models WHERE mint>? ORDER BY mint LIMIT 9').all(after)
    const items=[],errors=[]
    // 有一只池的 RPC 失败时仍保留其他币，合计只包括可核实的行。
    for(const model of rows.slice(0,8)) {
      try {
        const r=await fees(model)
        if(r.quote) items.push({...label(model),...amounts(r)})
      } catch { errors.push(label(model)) }
    }
    return {items,errors,next:rows.length>8?rows[7].mint:null,totals:sum(items,['curve','pool','graduation','total'])}
  }
  async function claim(mint) {
    const result=await fees(desk.exists(mint),true)
    const [tx]=result.transactions
    const transactions=tx?[load('@solana/kit').getBase64EncodedWireTransaction(tx)]:[]
    if(tx) {
      const {value}=await rpc('simulateTransaction',[transactions[0],{commitment:'confirmed',encoding:'base64',
        sigVerify:false,replaceRecentBlockhash:false}])
      if(value?.err!==null) throw new Fault('FAILED','Platform fee withdrawal simulation failed.',422)
    }
    return {mint,payer:platform,dbc:result.pool,...amounts(result),transactions,
      ...(tx && {blockhash:tx.lifetimeConstraint.blockhash,lastValidBlockHeight:Number(tx.lifetimeConstraint.lastValidBlockHeight)})}
  }

  // 冲正与重放沿用原 ref。净额按来源归类，历史交易补贴和充值仍进入总收入。
  const accounts=db.prepare(`WITH entries AS (
    SELECT mint,ref,coalesce(max(CASE WHEN kind!='reversal' THEN kind END),'reversal') category,sum(lamports) amount
    FROM ledger GROUP BY mint,coalesce(ref,id)
  )
  SELECT m.mint,m.name,m.symbol,coalesce(sum(amount),0) balance,
    coalesce(sum(amount) FILTER(WHERE category='prepay'),0) prepay,
    coalesce(sum(amount) FILTER(WHERE category='migration'),0) graduation,
    coalesce(-sum(amount) FILTER(WHERE category='hour'),0) spent
  FROM models m LEFT JOIN entries USING(mint) GROUP BY m.mint ORDER BY m.createdAt DESC,m.mint`)
  accounts.setReadBigInts(true)
  function ledger() {
    const items=accounts.all().map(r=>({...r,...flag(r.mint),income:r.balance+r.spent,advance:r.balance<0n?-r.balance:0n}))
    return {items,totals:sum(items,['prepay','graduation','income','spent','balance','advance'])}
  }
  return {challenge,authorize,revenue,claim,ledger}
}
