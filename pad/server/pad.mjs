import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { Fault, coalesce, isMint } from '../../server/common.mjs'
import { clientIp, limiter } from '../../server/limit.mjs'
import defaults from '../config.json' with { type:'json' }
import { database, json } from './store.mjs'
import { reader } from './rpc.mjs'
import { launchChain } from './chain.mjs'
import { issuance } from './issuance.mjs'
import { fleet, registry } from './fleet.mjs'
import { market, missing } from './market.mjs'
import { indexer } from './indexer.mjs'
import { wallet } from './wallet.mjs'
import { recovery } from './recovery.mjs'
import { payments } from './payments.mjs'
import { migrationQueue } from './keeper.mjs'
import { rebroadcast } from './rebroadcast.mjs'
import { platformConsole } from './admin.mjs'
import { liveOfficial } from './official-live.mjs'
import { officialToken } from './official.mjs'

function send(res,value,status=200) {
  const buf = Buffer.from(json(value))
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':buf.length,'Cache-Control':'no-store'})
  res.end(buf)
}
export function error(res,e) {
  if (res.headersSent) return res.destroy()
  const f = e instanceof Fault ? e : new Fault('UNAVAILABLE','The request could not be completed.',502)
  send(res,{error:{code:f.code,message:f.message}},f.status)
}
function address(s) {
  if (!isMint(s)) throw new Fault('INVALID_INPUT','The address is invalid.')
  return s
}
function integer(s, fallback, max, min=1) {
  if (s===null) return fallback
  if (!/^\d+$/.test(s) || !Number.isSafeInteger(+s) || +s<min || +s>max) throw new Fault('INVALID_INPUT','The pagination parameters are invalid.')
  return +s
}
async function body(req,max) {
  const big = () => new Fault('TOO_LARGE','The request body exceeds the size limit.',413)
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new Fault('CONTENT_TYPE','The request must contain JSON.',415)
  if (+req.headers['content-length']>max) throw big()
  let n=0
  const chunks=[]
  for await (const chunk of req) {
    n+=chunk.length
    if (n>max) throw big()
    chunks.push(chunk)
  }
  try {
    const value=JSON.parse(Buffer.concat(chunks).toString())
    if (value && typeof value==='object' && !Array.isArray(value)) return value
  } catch {}
  throw new Fault('INVALID_INPUT','The request must contain a JSON object.')
}

export function pad(env={},deps={}) {
  const dir = resolve(env.DATA_DIR || 'pad/server/data'), now = deps.now || Date.now
  if (!deps.offline) mkdirSync(dir,{recursive:true})
  const config = { ...defaults,...deps.config,fee:{...defaults.fee,...deps.config?.fee} }
  const compute=config.fee.compute
  if(compute?.enabled && (!Number.isSafeInteger(compute.minLamports) || compute.minLamports<0))
    throw RangeError('The minimum compute balance must be a nonnegative integer.')
  if (env.PLATFORM_WALLET) config.platformWallet=address(env.PLATFORM_WALLET)
  const pins = registry(deps.machines ?? JSON.parse(env.MACHINES_JSON || '[]'),env.PUBLIC_ORIGIN || undefined), machines=()=>pins
  const origin = env.PUBLIC_ORIGIN || 'http://127.0.0.1:'+(env.PORT || 41250)
  const refPool=env.SOL_USD_POOL && address(env.SOL_USD_POOL)
  let fx=null, fxAt=0
  const ac = new AbortController(), signal=ac.signal, db = database(deps.offline ? null : dir)
  const rpc = reader(env,{ ...deps,signal }), usd = at => {
    // 补扫旧成交时不能把今天的现价记成当时的汇率。
    const fresh=now()-fxAt<90000 && (at==null || Math.abs(at*1000-fxAt)<90000)
    const value = Number(deps.solUsd ? deps.solUsd(at) : refPool ? (fresh ? fx : null) : env.SOL_USD)
    return value>0 && Number.isFinite(value) ? value : null
  }
  const feed = new Set(), officialFeed = new Set(), online=()=>feed.size>0
  const event = (name,data) => 'event: '+name+'\ndata: '+json(data)+'\n\n'
  function say(name,data) {
    const text = event(name,data)
    if(name==='official') for (const r of officialFeed) if(!r.write(text) && r.writableLength>65536) r.destroy()
    for (const r of feed) if (!r.write(text) && r.writableLength>1024*1024) r.destroy()
  }
  const options={config,ca:env.CA,rpc,usd,now,signal,say,fetch:deps.fetch}
  const official=env.OFFICIAL_VERIFY_KEY && !env.CA ? liveOfficial(options,db,env.OFFICIAL_VERIFY_KEY) : officialToken(options)
  const chain = { ...launchChain({config,rpc,machines,db,connected:!!(env.RPC_URL || deps.rpc)}),...deps.chain }
  async function exchange() {
    // 报价冲突立即停用。仅传输故障允许沿用尚未过期的上次有效值。
    const price=await chain.reference(refPool,now)
    if (!(price>0 && Number.isFinite(price))) {
      fx=null
      throw new Fault('REFERENCE_UNAVAILABLE','The SOL reference price is unavailable.',503)
    }
    fx=price;fxAt=now()
  }
  const recover=recovery({db,dir,chain,rpc,config,machines,now})
  const issue = issuance({db,dir,origin,chain:{...chain,prepare:deps.chain?.prepare??recover.prepare},machines,now,
    prepayRecipient:config.fee.prepay?.enabled ? config.platformWallet : null})
  const host = fleet({db,env:{...env,DATA_DIR:dir},config,now,usd,machines,signal,deps})
  const desk = market({ db,now,usd,fleet:host,chain,say,online,config,issue })
  host.onChange(desk.notify)
  const pay=payments({db,config,rpc,desk,host,now})
  const queue=rebroadcast({rpc,signal})
  const tx=wallet({db,desk,rpc,config,now,signal,queue})
  const index = indexer({db,rpc,config,chain,issue,machines,now,usd,signal,notify:desk.notify})
  const keeper=migrationQueue({db,config,rpc,now,index,desk,queue,signal,payer:env.MIGRATION_PAYER||config.platformWallet,
    file:!deps.offline && env.MIGRATION_PAYER_FILE,signer:deps.migrationSigner})
  const admin=platformConsole({db,config,rpc,origin,now,desk})
  const relayed=new Set()
  async function receipt(mint,signature,blockhash,until) {
    const {status,err}=await tx.status(signature,true)
    const confirmed=['confirmed','finalized'].includes(status)
    if(confirmed && !err && relayed.has(signature)) await index.ingest(signature)
    const row=db.prepare('SELECT sum(lamports) credit FROM ledger WHERE mint=? AND tx=? AND EXISTS (SELECT 1 FROM records WHERE tx=?)')
    row.setReadBigInts(true)
    const credit=confirmed && !err?row.get(mint,signature,signature).credit:null
    const migration=!!db.prepare("SELECT 1 FROM events WHERE mint=? AND tx=? AND kind='migration'").get(mint,signature)
    let expired=false
    if(!status && blockhash && until) {
      const final={commitment:'finalized'}
      expired=Number(await rpc('getBlockHeight',[final]))>until &&
        (await rpc('isBlockhashValid',[address(blockhash),final])).value===false &&
        await rpc('getTransaction',[signature,{...final,encoding:'json',maxSupportedTransactionVersion:1}])===null
    }
    return {status,err,credit,migration,expired}
  }
  const limit = limiter(now), once = coalesce(), timers=[], pending=new Set(), errors={}
  const follow = () => [...new Set([...feed].map(r=>r.pick).filter(Boolean))]
  function schedule(name,job,ms) {
    let busy=false
    function run() {
      if (busy || signal.aborted) return
      busy=true
      const p=Promise.resolve().then(job).then(()=>{
        if (errors[name]) console.error('job',name,'recovered')
        delete errors[name]
      },e=>{
        const code=e instanceof Fault?e.code:'UNAVAILABLE'
        // 只在状态变化时记一行，持续失败不刷屏。
        if (errors[name]?.code!==code) console.error('job',name,'failing',code,e instanceof Fault?'':String(e?.message??'').slice(0,160))
        errors[name] = { at:now(),code }
      }).finally(()=>{ busy=false; pending.delete(p) })
      pending.add(p)
    }
    run()
    timers.push(setInterval(run,ms).unref())
  }
  if (deps.timers!==false) {
    if (!deps.offline && (env.RPC_URL || deps.rpc)) {
      if (refPool && !deps.solUsd) schedule('reference',exchange,30000)
      schedule('scan',()=>index.tick(follow()),500)
      if (official) {
        let beat=0
        schedule('official',()=>official.update ? official.tick() : official.snapshot() && ++beat%3 ? undefined : official.tick(),3000)
      }
      schedule('prices',()=>desk.refresh(),1000)
      schedule('migration',keeper.tick,keeper.automatic?3200:10000)
    }
    if (!deps.offline) schedule('machines',host.tick,30000)
    timers.push(setInterval(()=>{ for(const r of [...feed,...officialFeed]) r.write(': \n\n') },25000).unref())
  }
  deps.ready?.({db,index,host,desk,issue,rpc,follow,chain,exchange,recover,pay,keeper,official})
  async function creator(wallet) {
    const rows = db.prepare('SELECT * FROM models WHERE creator=? ORDER BY createdAt DESC').all(wallet)
    const items=[]
    for (const row of rows) {
      const fees = await once('fee:'+row.mint+':'+row.pool,()=>chain.creatorFees(row.mint,row),15000).catch(()=>null)
      items.push({ ...desk.one(row.mint),creatorFees:fees })
    }
    return { wallet,items }
  }
  async function handle(req,res,path,q) {
    const post = /^\/api\/(launch|version)\/(prepare|confirm)$/.exec(path)
    const payment=/^\/api\/(payments\/(prepare|confirm)|quota\/(verify|consume))$/.exec(path)
    const write=payment || path==='/api/official/update' || path==='/api/send' || path==='/api/trade-rpc' || path==='/api/launch/resume' ||
      path==='/api/migrations/prepare' || path==='/api/admin/claim'
    if (post || write ? req.method!=='POST' : !['GET','HEAD'].includes(req.method)) throw new Fault('METHOD','This method is not supported.',405)
    const limited=write || path==='/api/admin/challenge' || path==='/api/receipt'
    const retry = limit(clientIp(req,/^(1|true)$/i.test(env.TRUST_PROXY || '')),limited?path:post ? post[2]==='prepare'?'launch':'confirm':'read')
    if (retry) { res.setHeader('Retry-After',retry); throw new Fault('RATE_LIMIT','The request limit has been reached.',429) }
    if (path==='/api/official/update') {
      if(!official?.update) throw missing()
      const updated=official.update(await body(req,512))
      send(res,updated)
      if(official.active) {
        const job=Promise.resolve(official.tick()).catch(()=>{}).finally(()=>pending.delete(job))
        pending.add(job)
      }
      return
    }
    if(path==='/api/official/live') {
      if(officialFeed.size>=2000) throw new Fault('BUSY','The feed is at capacity.',503)
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'})
      if(req.method==='HEAD') return res.end()
      officialFeed.add(res)
      res.on('close',()=>officialFeed.delete(res))
      res.write(event('official',official?.snapshot()??{ca:null}))
      return
    }
    if (payment) {
      const data=await body(req,2048)
      if(payment[2]==='prepare') return send(res,tx.remember(await pay.prepare(data)))
      if(payment[2]==='confirm') return send(res,await pay.confirm(data))
      return send(res,pay.quota(data,req.headers.authorization,payment[3]==='consume'))
    }
    if(path==='/api/migrations') {
      const queue=await once('migrations',keeper.list)
      for(const item of queue.items) tx.remember(item)
      return send(res,queue)
    }
    if(path==='/api/migrations/pending') return send(res,await once('pending',keeper.pending))
    if(path==='/api/migrations/prepare') {
      const {mint,payer}=await body(req,512)
      return send(res,tx.remember(await keeper.prepare({mint:address(mint),payer:address(payer)})))
    }
    if(path==='/api/admin/challenge') return send(res,admin.challenge())
    if(path.startsWith('/api/admin/')) {
      admin.authorize(req.headers.authorization)
      if(path==='/api/admin/migrations') return send(res,await once('admin-migrations',keeper.report))
      if(path==='/api/admin/ledger') return send(res,admin.ledger())
      if(path==='/api/admin/revenue') {
        const after=q.has('after')?address(q.get('after')):''
        return send(res,await once('revenue:'+after,()=>admin.revenue(after)))
      }
      if(path==='/api/admin/claim') return send(res,tx.remember(await admin.claim(address((await body(req,512)).mint))))
      throw missing()
    }
    if(path==='/api/receipt') {
      const mint=address(q.get('mint'))
      desk.exists(mint)
      return send(res,await receipt(mint,q.get('tx'),q.get('blockhash'),integer(q.get('until'),0,Number.MAX_SAFE_INTEGER)))
    }
    if (path==='/api/send') {
      const result=await tx.send(await body(req,2048))
      if(relayed.size>=2048) relayed.delete(relayed.values().next().value)
      relayed.add(result.signature)
      return send(res,result)
    }
    if (path==='/api/trade-rpc') return send(res,{result:await tx.read(await body(req,2048))})
    if (path==='/api/launch/resume') return send(res,tx.remember(await recover.resume(await body(req,2048))))
    if (path.startsWith('/api/launch/pending/')) return send(res,await recover.list(address(path.slice('/api/launch/pending/'.length))))
    if (post) {
      const version = post[1]==='version', prepare = post[2]==='prepare'
      const data = await body(req,prepare && !version ? 12*1024*1024 : 8192)
      if (prepare) return send(res,tx.remember(await issue.prepare(data,version)))
      const result=await index.confirm(data,version)
      tx.stop(result.tx)
      return send(res,{ ...result,model:desk.one(result.mint) })
    }
    if (path==='/api/launch/estimate') {
      const params=q.get('params'), buy=q.get('initialBuySol') ?? undefined, creator=q.get('creator') ?? undefined
      const bytes=q.has('fileBytes')?integer(q.get('fileBytes'),0,Number.MAX_SAFE_INTEGER):undefined
      const commitment=q.get('commitment')??undefined
      return send(res,await once('estimate:'+json([params,buy,creator,bytes,commitment]),()=>issue.estimate(params,buy,creator,bytes,commitment)))
    }
    if (path.startsWith('/m/') || path.startsWith('/api/image/')) {
      const file=await issue.asset(path)
      if (!file) throw new Fault('NOT_FOUND','The requested file was not found.',404)
      // 链上 URI 和公开封面允许钱包跨源读取。其余 API 不开放跨源访问。
      res.writeHead(200,{'Content-Type':file.type,'Content-Length':file.data.length,'Cache-Control':'public, max-age=86400',
        'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin'})
      return res.end(file.data)
    }
    const [, ,what,a,...rest] = path.split('/')
    if (rest.length || !!a!==['model','market','candles','trades','ledger','creator','holders','balance','status'].includes(what)) throw missing()
    if (what==='holders') return send(res,await tx.holders(a))
    if (what==='balance') return send(res,await tx.balance(a,q.get('mint')))
    if (what==='status') {
      const state=await tx.status(a,false,{blockhash:q.get('blockhash'),lastValidBlockHeight:q.get('lastValidBlockHeight')})
      if(state.status==='expired' || state.err && state.status==='finalized') issue.releaseUnsuccessful(a)
      return send(res,state)
    }
    if (what==='official') return send(res,official?.snapshot() ?? {ca:null})
    if (what==='models'||what==='markets') return send(res,{...desk.list(),...official?.snapshot()})
    if (what==='model'||what==='market') return send(res,desk.one(address(a)))
    if (what==='creator') return send(res,await creator(address(a)))
    if (what==='candles') return send(res,desk.candles(address(a),q.get('tf') || '1h'))
    if (what==='trades') return send(res,desk.trades(address(a),integer(q.get('limit'),40,200)))
    if (what==='quote') return send(res,await desk.quote(address(q.get('address') || q.get('mint')),q.get('side'),q.get('amount')))
    if (what==='search') {
      const s = (q.get('q')||'').trim().toLowerCase()
      if (!s || s.length>100) throw new Fault('INVALID_INPUT','The query is invalid.')
      return send(res,{ items:desk.list().items.filter(m=>[m.name,m.symbol,m.mint].some(v=>v.toLowerCase().includes(s))).slice(0,8) })
    }
    if (what==='ledger') {
      address(a)
      if (!db.prepare('SELECT 1 FROM ledger WHERE mint=?').get(a)) desk.exists(a)
      return send(res,host.ledger(a,integer(q.get('after'),0,Number.MAX_SAFE_INTEGER,0),integer(q.get('limit'),200,1000)))
    }
    if (what==='machines') return send(res,{items:pins})
    if (what==='live') {
      if (feed.size>=500) throw new Fault('BUSY','The feed is at capacity.',503)
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'})
      if (req.method==='HEAD') return res.end()
      res.pick=isMint(q.get('a'))?q.get('a'):null
      feed.add(res); res.on('close',()=>feed.delete(res)); res.write(': ok\n\n')
      // 新连接和重连也能拿到当前行情，不依赖下一次价格变动。
      const snapshot=official?.snapshot()
      if (snapshot) res.write(event('official',snapshot))
      return
    }
    throw missing()
  }
  let stopping
  return {
    pins,origins:pins.map(m=>m.address),
    get ca() { return official?.snapshot()?.ca ?? null },
    async route(req,res,url=new URL(req.url,'http://localhost')) {
      if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/m/')) return false
      res.setHeader('X-Content-Type-Options','nosniff')
      if (signal.aborted) { error(res,new Fault('UNAVAILABLE','The service is shutting down.',503)); return true }
      const p=handle(req,res,url.pathname,url.searchParams).catch(e=>{
        error(res,e)
        // 发行和广播接口失败时留一行，便于定位用户报告的问题。不记地址和请求内容。
        if (/^\/api\/((launch|version)\/|send$)/.test(url.pathname) && e?.code!=='PENDING')
          console.error('api',req.method,url.pathname,e instanceof Fault?e.status+' '+e.code:'502 '+String(e?.message??'').slice(0,160))
      })
      pending.add(p)
      try { await p } finally { pending.delete(p) }
      return true
    },
    info:()=>({ viewers:feed.size,rpc:rpc.info(),models:desk.count(),errors:{...errors},
      platformConfigured:!!config.platformWallet,machinesLive:/^(1|true)$/i.test(env.MACHINES_LIVE || '') }),
    stop() {
      return stopping ??= (async()=>{
        ac.abort(); for(const t of timers) clearInterval(t)
        for(const r of [...feed,...officialFeed]) r.end()
        await Promise.allSettled([...pending])
        try { await host.close() } finally { db.close() }
      })()
    }
  }
}
