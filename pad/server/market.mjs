import { coalesce, Fault } from '../../server/common.mjs'
import { atomic } from './store.mjs'

const frames = new Map(Object.entries({ '1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400 }))
const number = n => n != null && Number.isFinite(+n) ? String(+Number(n).toPrecision(12)) : null
export const missing = () => new Fault('NOT_FOUND','The requested model was not found.',404)

export function market({ db, now, usd, fleet, chain, say, online, config, issue }) {
  const once = coalesce(200), row = db.prepare('SELECT * FROM models WHERE mint=?')
  const priceRow=db.prepare('SELECT * FROM prices WHERE mint=?')
  const setPrice=db.prepare('INSERT OR REPLACE INTO prices VALUES(?,?,?,?,?,?)')
  const markets=db.prepare('SELECT * FROM models')
  // 屏蔽只影响公开目录和推送，池价、索引和按地址访问仍覆盖全部模型。
  const hidden=new Set(config.hidden), excluded=JSON.stringify([...hidden])
  const visible="FROM models WHERE mint NOT IN (SELECT value FROM json_each(?) WHERE type='text')"
  const catalog=db.prepare('SELECT mint '+visible+' ORDER BY createdAt DESC,mint')
  const total=db.prepare('SELECT count(*) n '+visible)
  const count=()=>total.get(excluded).n
  const launch=db.prepare("SELECT data FROM events WHERE mint=? AND tx=? AND kind='launch'")
  const migration=db.prepare("SELECT tx,data FROM events WHERE mint=? AND kind='migration' ORDER BY slot DESC,id DESC LIMIT 1")
  const complete=db.prepare("SELECT 1 FROM events WHERE mint=? AND kind='graduation' AND json_extract(data,'$.pool')=? LIMIT 1")
  const delta=new Map()
  const exists = mint => row.get(mint) ?? (()=>{throw missing()})()
  const seconds = () => Math.floor(now()/1000)
  let last = 0, snapshotAt = null
  // 整分钟复用投影，只查 24 小时窗口起点所在的残缺分钟。
  const volume=db.prepare(`SELECT sum(sol) sol,sum(dollar) usd,sum(missing) missing FROM (
    SELECT s.v sol,coalesce(d.v,0)+s.missingV*$fx dollar,s.missingV missing
      FROM sol_minutes s LEFT JOIN minutes d USING(mint,time) WHERE s.mint=$mint AND s.time>=$start
    UNION ALL SELECT sol,sol*coalesce(usd,$fx),usd IS NULL FROM trades
      WHERE mint=$mint AND time>=$start AND time<$start+(60-$start%60)%60)`)
  const stale=(p,pool)=>!p || p.pool!==pool || now()-p.at>(online()?12000:60000)
  const percent = (mint,sol,fx,t) => {
    if (!sol) return null
    const r = db.prepare('SELECT sol,amount,usd FROM trades WHERE mint=? AND time<=? ORDER BY time DESC,slot DESC,id DESC LIMIT 1').get(mint,t) ??
      db.prepare('SELECT sol,amount,usd FROM trades WHERE mint=? ORDER BY time,slot,id LIMIT 1').get(mint)
    return r ? number((sol/(r.sol/r.amount)*(fx && r.usd ? fx/r.usd : 1)-1)*100) : null
  }
  function one(mint) {
    const r = exists(mint), { name,symbol,params,creator,createdAt,about,pool } = r
    const versions = db.prepare('SELECT commitment,at,tx,card FROM versions WHERE mint=? ORDER BY rowid').all(mint)
    const card = JSON.parse(versions.at(-1).card)
    const metadata=issue.pending(mint), local=metadata && metadata.uri===r.uri
    // 旧索引只有 verify.ok 为真才写入首发事件，回滚后该事件和模型会一起消失。
    const birth=launch.get(mint,versions[0].tx)
    const verified=!!birth && JSON.parse(birth.data).verified!==false
    const migrated=r.graduated ? migration.get(mint) : null
    const positions=migrated ? JSON.parse(migrated.data).positions || [] : []
    const snapshot = priceRow.get(mint)
    const p = snapshot?.pool===pool ? snapshot : null
    const fx = usd(), price = fx && p ? fx*p.sol : null, graduated = !!r.graduated
    const graduationSol=String(config.curve.graduationSol)
    const migrationPending=!graduated && (p?.pool===r.dbc && p.progress>=1 || !!complete.get(mint,r.dbc))
    const raisedSol=graduated || migrationPending ? graduationSol : p?.progress==null ? null : String(Math.round(p.progress*Number(graduationSol)*1e9)/1e9)
    const v=volume.get({fx,mint,start:seconds()-86400})
    return { mint,address:mint,name,symbol,params,creator,about,createdAt:new Date(createdAt*1000).toISOString(),image:local?'/api/image/'+mint:null,
      ...(hidden.has(mint) && {hidden:true}),
      dbc:r.dbc,config:r.config,positions,links:local ? metadata.links || {} : {},machine:card.machine,solUsd:number(fx),
      verified,supply:verified?params:null,decimals:config.decimals,mintAuthority:null,freezeAuthority:null,
      card,commitment:card.commitment,versions:versions.map(({commitment,at,tx})=>({commitment,at,tx})),
      priceSol:number(p?.sol),marketCapSol:p ? number(p.sol*params) : null,volume24hSol:number(v.sol || 0),liquiditySol:number(p?.liquidity),
      priceUsd:number(price),marketCapUsd:price && number(price*params),volume24hUsd:fx && number(v.usd || 0),
      volume24hUsdEstimated:!!(fx && v.missing),
      change1h:percent(mint,p?.sol,fx,seconds()-3600),change24h:percent(mint,p?.sol,fx,seconds()-86400),
      liquidityUsd:p && fx ? number(p.liquidity*fx) : null,stale:stale(p,pool),
      graduated,venue:graduated?'DAMM v2':'Meteora DBC',pair:pool,hero:-1,
      curve:{pool,graduated,migrationPending,migrationTx:migrated?.tx,raisedSol,graduationSol,progress:graduated||migrationPending?1:p?.progress??null},
      ...fleet.status(mint,card.commitment) }
  }
  function list() {
    const items = catalog.all(excluded).map(r=>one(r.mint))
    return { updatedAt:snapshotAt, solUsd:number(usd()),items }
  }
  function candles(mint,tf) {
    const {pool}=exists(mint)
    if (!frames.has(tf)) throw new Fault('INVALID_INPUT','The interval is invalid.')
    const step=frames.get(tf), fx=usd()
    const source=fx ? `SELECT s.time,coalesce(d.o,s.o*$fx) o,coalesce(d.c,s.c*$fx) c,
      max(coalesce(d.h,0),s.missingH*$fx) h,
      min(coalesce(d.l,s.missingL*$fx),coalesce(s.missingL*$fx,d.l)) l,
      coalesce(d.v,0)+s.missingV*$fx v,s.missingV missing
      FROM sol_minutes s LEFT JOIN minutes d USING(mint,time) WHERE s.mint=$mint` :
      'SELECT time,o,h,l,c,v,0 missing FROM sol_minutes WHERE mint=$mint'
    const rows=db.prepare(`WITH bars AS MATERIALIZED (${source}),
      grouped AS (SELECT time-time%$step t,min(time) first,max(time) last,max(h) h,min(l) l,sum(v) v,max(missing) missing
        FROM bars GROUP BY t ORDER BY t DESC LIMIT 1000)
      SELECT g.t,a.o,g.h,g.l,b.c,g.v,g.missing FROM grouped g JOIN bars a ON a.time=g.first
      JOIN bars b ON b.time=g.last ORDER BY g.t`).all({mint,step,...(fx && {fx})})
    const estimatedTimes=rows.filter(r=>r.missing>0).map(r=>r.t)
    return { address:mint,tf,currency:fx?'USD':'SOL',estimatedTimes,
      stale:stale(priceRow.get(mint),pool),items:rows.map(r=>[r.t,r.o,r.h,r.l,r.c,r.v]) }
  }
  function trades(mint,limit) {
    exists(mint)
    const rows = db.prepare('SELECT time,side,sol,amount,usd,trader,tx FROM trades WHERE mint=? ORDER BY time DESC,slot DESC,id DESC LIMIT ?').all(mint,limit)
    return { items:rows.map(({usd,...r})=>({ ...r,priceSol:number(r.sol/r.amount),priceUsd:usd && number(r.sol*usd/r.amount) })) }
  }
  async function quote(mint,side,amount) {
    const model = exists(mint)
    if (!['buy','sell'].includes(side) || !/^\d{1,20}(\.\d{1,9})?$/.test(amount) || !(+amount>0))
      throw new Fault('INVALID_INPUT','The trade side or input amount is invalid.')
    return once([mint,model.pool,side,amount].join(':'),async()=>{
      const q = await chain.quote(model,side,amount,true)
      if (model.pool!==exists(mint).pool) throw new Fault('QUOTE','The trading pool has changed. Request a new quote.',409)
      return { address:mint,side,amountIn:amount,...q }
    },1000)
  }
  function notify(mints,{tx,rollback,sampled}={}) {
    if (!online()) { delta.clear(); return }
    // 先推送成交，再随下一次池价快照推送一次同币种增量。
    const traded=new Set()
    if (tx) for (const r of db.prepare('SELECT mint,sum(sol) FILTER(WHERE time>=?) v FROM trades WHERE tx=? GROUP BY mint').all(seconds()-60,tx)) {
      if (hidden.has(r.mint)) continue
      traded.add(r.mint)
      if (r.v>0) delta.set(r.mint,(delta.get(r.mint) || 0)+r.v)
    }
    const updates = [...mints].filter(a=>!hidden.has(a)).map(a=>{
      if (rollback) delta.delete(a)
      const model=row.get(a)?one(a):{address:a,mint:a,removed:true}
      if (traded.has(a)) model.traded=true
      if (rollback) model.reset=true
      if (sampled && model.priceSol && delta.has(a)) {
        model.addSol=delta.get(a); delta.delete(a)
        if (model.solUsd) model.add=model.addSol*model.solUsd
      }
      return model
    })
    if (updates.length) say('markets',updates)
  }
  async function refresh(force=false,mint) {
    if (!force && last && now()-last < (online()?3000:21000)) return
    if(!mint) last = now()
    const rows = mint ? [row.get(mint)].filter(Boolean) : markets.all()
    if (!rows.length) return
    const snapshots = await chain.snapshots(rows)
    const changed = new Set(), fx = usd()
    atomic(db,()=>{
      for (const p of snapshots) {
        if (row.get(p.mint)?.pool!==p.pool || !(p.priceSol>0) || !Number.isFinite(p.priceSol)) continue
        const prev = priceRow.get(p.mint)
        setPrice.run(p.mint,p.pool,p.priceSol,p.liquiditySol,p.progress,now())
        if (!prev || prev.pool!==p.pool || prev.sol!==p.priceSol || prev.liquidity!==p.liquiditySol || prev.progress!==p.progress || fx!==lastFx || delta.has(p.mint)) changed.add(p.mint)
      }
    })
    if (snapshots.length) snapshotAt = new Date(now()).toISOString()
    if(!mint) lastFx = fx
    notify(changed,{sampled:true})
  }
  let lastFx
  fleet.onChange?.(notify)
  return { one,list,count,candles,trades,quote,refresh,notify,exists }
}
