import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import fs from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { feePolicy } from '../launch/config.mjs'
import { atomic, json } from './store.mjs'
import { provider } from './providers.mjs'
export { registry } from './registry.mjs'

const sol = n => String(Number(n)/1e9)
const hash = h => String(h).replace(/^0x/i,'').toLowerCase()
export function fleet({ db, env, config, now, usd, machines, signal, deps }) {
  const aliases=env.MINTS_FILE || join(env.DATA_DIR,'mints.json')
  const service = deps.provider ?? provider({...env,MINTS_FILE:aliases},{config,signal,fetch:deps.fetch})
  const { sizes, first, gpuMinHours=24 } = config.machine, dedicated = config.machine.dedicated || (sizes.h200?'h200':first)
  const minHours = ['h100','h200'].includes(dedicated) ? gpuMinHours : 0
  const enabled=config.fee.compute?.enabled===true, minimum=enabled ? config.fee.compute.minLamports ?? 0 : 0
  const subsidized=!enabled && !feePolicy(config.fee).legacy
  if (!Number.isSafeInteger(minimum) || minimum<0) throw new RangeError('The minimum compute balance must be a nonnegative integer in lamports.')
  const floor=BigInt(minimum)
  const required = rate => rate && rate>floor ? rate : floor
  const affordable = (available,rate) => !!rate && available>=required(rate)
  const local = (env.MACHINE_PROVIDER || config.machine.provider) === 'local'
  const live = () => local || /^(1|true)$/i.test(env.MACHINES_LIVE || '')
  const price = (size,fx) => {
    const amount=Math.ceil(sizes[size]*1e9/fx)
    return amount>0 && Number.isSafeInteger(amount) ? BigInt(amount) : null
  }
  // 独立充值已定根才落账。索引中的未定根收入可展示，但不得支付机时。
  const balances = db.prepare(`SELECT coalesce(sum(lamports),0) balance,
    coalesce(sum(CASE WHEN records.tx IS NOT NULL AND final IS NOT 1 THEN 0 ELSE lamports END),0) available,
    coalesce(-sum(CASE WHEN kind='hour' THEN lamports ELSE 0 END),0) spent
    FROM ledger LEFT JOIN records USING(tx) WHERE mint=?`)
  balances.setReadBigInts(true)
  db.exec(`CREATE TABLE IF NOT EXISTS leases(mint TEXT PRIMARY KEY,start INTEGER,rate INTEGER,details TEXT);
    CREATE TABLE IF NOT EXISTS fleet(target TEXT PRIMARY KEY,name TEXT,id TEXT,status TEXT,address TEXT,composeHash TEXT,publicKey TEXT);
    CREATE TABLE IF NOT EXISTS usage(mint TEXT PRIMARY KEY,calls INTEGER,at INTEGER,commitment TEXT);`)
  if (!db.prepare('PRAGMA table_info(usage)').all().some(r=>r.name==='commitment')) db.exec('ALTER TABLE usage ADD COLUMN commitment TEXT')
  const list = () => db.prepare('SELECT * FROM fleet').all()
  const lease = db.prepare('SELECT * FROM leases WHERE mint=?')
  const version=db.prepare('SELECT commitment FROM versions WHERE mint=? ORDER BY rowid DESC LIMIT 1')
  const usage=db.prepare('SELECT calls FROM usage WHERE mint=? AND commitment=? AND at>? AND at<=?')
  function status(mint,commitment=version.get(mint)?.commitment) {
    const assigned = lease.get(mint), details = assigned ? JSON.parse(assigned.details) : null
    const { balance,available,spent } = balances.get(mint), rate = assigned?.rate || Number(price(first,usd()))
    const suspended = enabled && !affordable(available,BigInt(rate))
    const active = !suspended && (!details?.commitment || details.commitment===commitment)
    const machine = active && machines().find(m => m.publicKey === details?.machine)
    const calls = deps.calls24h?.(mint) ?? (commitment && usage.get(mint,commitment,now()-120000,now())?.calls) ?? null
    return { machines:machine?[machine.publicKey]:[], endpoint:machine ? machine.address+'/v1/chat/completions' : null,
      calls24h:calls, budget:{ sol:sol(balance),lamports:String(balance),spentSol:sol(spent),spentLamports:String(spent),
        incomeLamports:String(balance+spent),advanceLamports:String(balance<0n ? -balance : 0n),
        hours:rate ? Math.max(0,Number(enabled?available:balance)/rate) : null, hourlyLamports:rate ? String(rate) : null,
        mode:active ? details?.mode ?? null : null,
        ...(enabled ? {availableLamports:String(available),requiredLamports:rate?String(required(BigInt(rate))):null,suspended} : {}) } }
  }
  function ledger(mint,after=0,limit=200) {
    const rows = db.prepare('SELECT * FROM ledger WHERE mint=? AND id>? ORDER BY id LIMIT ?')
    rows.setReadBigInts(true)
    const items = rows.all(mint,after,limit+1).map(r=>({ ...r,id:Number(r.id),at:Number(r.at),lamports:String(r.lamports),sol:sol(r.lamports),details:JSON.parse(r.details) }))
    const more = items.length>limit
    if (more) items.pop()
    return { mint,budget:status(mint).budget,items,next:more?items.at(-1).id:null }
  }
  const debit=db.prepare(`INSERT INTO ledger(mint,at,kind,lamports,ref,details) SELECT ?,?,'hour',?,?,?
    WHERE NOT EXISTS (SELECT 1 FROM ledger WHERE mint=? AND kind='hour' AND ref=?)`)
  function charge(r,start,end,cost) {
    const ref='hour:'+end
    if (cost<=0n) return 0n
    const details=json({...JSON.parse(r.details),start,end,seconds:end-start})
    return debit.run(r.mint,end,-cost,ref,details,r.mint,ref).changes ? cost : 0n
  }
  function bill(at) {
    // 在同一事务里结清整小时并推进起点。重启沿用该小时锁定的单价与汇率。
    const renewed = new Set()
    atomic(db, () => {
      for (const r of db.prepare('SELECT * FROM leases WHERE start+3600<=?').all(at)) {
        const until = r.start + Math.floor((at-r.start)/3600)*3600
        const funds=balances.get(r.mint)
        let balance = enabled ? funds.available : funds.balance
        // 垫付期间仍记全额支出。负余额就是平台垫款，后续收入抵扣，不能虚构充值或链上付款。
        for (let end=r.start+3600; end<=until && r.rate>0 && (subsidized || balance>0n); end+=3600) {
          if (enabled && !affordable(balance,BigInt(r.rate))) break
          const cost = !subsidized && balance < BigInt(r.rate) ? balance : BigInt(r.rate)
          balance -= charge(r,end-3600,end,cost)
        }
        if (enabled && !affordable(balance,BigInt(r.rate))) db.prepare('DELETE FROM leases WHERE mint=?').run(r.mint)
        else db.prepare('UPDATE leases SET start=? WHERE mint=?').run(until,r.mint)
        renewed.add(r.mint)
      }
    })
    return renewed
  }

  function save(target,vm) {
    db.prepare('INSERT OR REPLACE INTO fleet VALUES(?,?,?,?,?,?,?)').run(target,vm.name,vm.id ?? null,vm.status,vm.address ?? null,vm.composeHash ?? null,vm.publicKey ?? null)
  }
  async function ensure(target,size) {
    if (!live()) return
    const row = db.prepare('SELECT * FROM fleet WHERE target=?').get(target)
    if (row && row.status !== 'stopped') {
      try {
        const vm = await service.get(row.id || row.name)
        if (vm.name === row.name && (!row.id || vm.id === row.id)) save(target,vm)
      } catch (e) {
        if (local && e.code === 'MACHINE_NOT_FOUND') save(target,{...row,status:'stopped'})
        else throw e
      }
      return
    }
    const name = 'selora-' + randomUUID()
    // 远端提交可能已成功。先写意图，崩溃或超时后按唯一名称核对，禁止重发创建。
    save(target,{ name,status:'pending' })
    try { save(target,await service.create({ name,size,mint:target || null })) }
    catch (e) { if (local) save(target,{name,status:'stopped'}); throw e }
  }
  async function inspect(machine) {
    if (deps.status) return deps.status(machine)
    const res = await (deps.fetch ?? fetch)(machine.address+'/status',{ redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(3000)]) })
    if (!res.ok) { await res.body?.cancel(); return null }
    const status = await res.json()
    if (!Array.isArray(status.models)) {
      const catalog = await (deps.fetch ?? fetch)(machine.address+'/v1/models',{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(3000)])})
      if (!catalog.ok) { await catalog.body?.cancel(); return null }
      status.models=(await catalog.json()).data
    }
    return status
  }
  let published, onChange, previous=new Map()
  const modelsQuery=db.prepare(`SELECT models.mint,v.commitment,json_extract(v.card,'$.machine') signer FROM models
    LEFT JOIN versions v ON v.rowid=(SELECT rowid FROM versions WHERE mint=models.mint ORDER BY rowid DESC LIMIT 1)
    ORDER BY models.mint`)
  async function publish(models) {
    const mapping=json(Object.fromEntries(models.map(m=>[m.mint,m.commitment])))
    if (published!==mapping) {
      await fs.writeFile(aliases+'.tmp',mapping)
      // Windows 上读者短暂占用目标文件时只重试原子替换，不能先清空或移除现有映射。
      for (let delay=8;;delay*=2) {
        try { await fs.rename(aliases+'.tmp',aliases); break }
        catch (err) {
          if (delay>512 || !['EPERM','EBUSY','EACCES'].includes(err.code)) throw err
          await wait(delay)
        }
      }
      published=mapping
    }
  }
  const share = (full,count,index) => full && full/BigInt(count)+(BigInt(index)<full%BigInt(count)?1n:0n)
  // 分摊人数变小时重新验算每份价格，避免靠已下线的模型摊低费用。
  function allocate(group,fx) {
    let candidates=group
    const incumbent = enabled && group.filter(a=>a.same && a.locked && affordable(a.available,BigInt(a.last.rate)))
    while (candidates.length) {
      const next=candidates.filter((a,i)=>{
        a.count=candidates.length
        a.keep=a.same && a.old.share===a.count
        a.amount=a.keep && a.locked ? BigInt(a.last.rate) : share(price(a.size,fx),a.count,i)
        a.accepted=!enabled || affordable(a.available-(a.keep?0n:a.partial),a.amount)
        return a.accepted
      })
      if (next.length===candidates.length) return
      // 新成员加入后若重算费用会让已付得起本小时的原成员掉线，等原时段结束再扩容。
      if (incumbent.length && incumbent.length<candidates.length &&
          incumbent.every(a=>a.old.share===incumbent.length) && incumbent.some(a=>!a.accepted)) {
        for (const a of candidates) a.accepted=false
        candidates=incumbent
      } else candidates=next
    }
  }
  function assign(models,choices,renewed,at,fx) {
    const groups=new Map(), active=[]
    db.exec('DELETE FROM leases WHERE mint NOT IN (SELECT mint FROM models)')
    const vmKeys = new Set(machines().filter(p=>p.platform==='tdx-vm').map(p=>p.publicKey))
    const assignments=models.map(({mint,commitment,signer})=>{
      // 不凭另一台机器自报的目录把模型切入或切出 VM。dstack 间沿用原有分配规则。
      const ready = m => (!(vmKeys.has(signer) || vmKeys.has(m.publicKey)) || m.publicKey===signer) && m.s.models?.some?.(item=>{
        const id=item?.commitment ?? item?.id ?? item?.mint ?? item
        return id===commitment || id===mint
      })
      const own=choices.get(mint)?.find(ready), machine=own || choices.get('')?.find(ready)
      const last=lease.get(mint), old=last && JSON.parse(last.details), {available}=balances.get(mint)
      const size=own?dedicated:first, mode=own?'dedicated':'shared'
      const same=last && machine && old.machine===machine.publicKey && old.mode===mode && old.size===size &&
        old.commitment===commitment
      const locked=last?.rate && (!renewed.has(mint) || old.minimumUntil>at)
      const partial=(enabled || subsidized) && last && at>last.start ? BigInt(last.rate)*BigInt(at-last.start)/3600n : 0n
      const a={mint,commitment,machine,last,old,available,size,mode,same,locked,partial}
      if (machine) {
        if (!groups.has(machine)) groups.set(machine,[])
        groups.get(machine).push(a)
        const stats=machine.s.calls24h, calls=stats?.[commitment] ?? stats?.[mint]
        if (Number.isSafeInteger(calls) && calls>=0) db.prepare('INSERT OR REPLACE INTO usage(mint,calls,at,commitment) VALUES(?,?,?,?)').run(mint,calls,now(),commitment)
      }
      return a
    })
    for (const group of groups.values()) allocate(group,fx)
    for (const a of assignments) {
      const {mint,commitment,machine,last,old,available,size,mode,locked,partial,count,amount,keep,accepted}=a
      // 换机、变更合住人数或下线时，结清旧费率下不足一小时的部分。
      if (partial && (!accepted || !keep)) charge(last,last.start,at,subsidized || partial<available?partial:available)
      if (!accepted) { db.prepare('DELETE FROM leases WHERE mint=?').run(mint); continue }
      active.push(a)
      if (keep && locked) continue
      const details={ machine:machine.publicKey,id:machine.id,commitment,
        mode,size,usd:sizes[size],solUsd:fx,share:count,hourlyLamports:amount?.toString() ?? null }
      if (mode==='dedicated') details.minimumUntil=keep?old.minimumUntil:at+minHours*3600
      db.prepare('INSERT OR REPLACE INTO leases VALUES(?,?,?,?)').run(mint,keep && last.rate?last.start:at,amount ?? 0n,json(details))
    }
    return active
  }
  async function run(manage) {
    if (signal.aborted) return
    const at = Math.floor(now()/1000), fx = usd(), rate = price(dedicated,fx)
    const renewed=bill(at), models=modelsQuery.all()
    await publish(enabled?models.filter(m=>status(m.mint,m.commitment).endpoint):models)
    const eligible = new Set(), retained = new Set()
    for (const {mint} of models) {
      const {balance,available} = balances.get(mint)
      const current=lease.get(mint), terms=current && JSON.parse(current.details)
      const reserved=terms?.mode==='dedicated' && terms.minimumUntil>at
      const funds=local && !enabled ? balance : available
      // 已有专机可由平台垫付。新租机仍需原来的余额门槛和显式授权。
      if (subsidized) retained.add(mint)
      if (reserved || (rate && funds >= required(BigInt(Math.max(24,minHours))*rate))) eligible.add(mint)
    }
    const pins = machines(), failed=[]
    if (manage && live()) {
      for (const target of ['',...eligible]) {
        if (!target && !models.length && !local) continue
        if (!target && enabled && !models.some(m=>affordable(balances.get(m.mint).available,price(first,fx)))) continue
        const pinned = pins.some(m => (m.mint || '') === target)
        if (pinned && !(local && (env.SELORA_SIM_SOCKET || env.LOCAL_MACHINE_ENTRY)) && !list().some(r=>r.target===target)) continue
        try { await ensure(target,target?dedicated:first) } catch { failed.push(target) }
      }
      for (const r of list()) if (r.target && !eligible.has(r.target) && !retained.has(r.target) && r.status!=='stopped') {
        try {
          const vm = r.id ? r : await service.get(r.name)
          if (vm.name !== r.name) continue
          if (vm.status==='shutting_down') save(r.target,await service.get(vm.id))
          else save(r.target,await service.stop(vm.id))
        } catch { failed.push(r.target) }
      }
    }
    const running = list()
    const candidates = await Promise.all(pins.map(async p => {
      const vm = running.find(r=>r.address===p.address)
      if (vm && (vm.status!=='running' || (vm.publicKey && vm.publicKey!==p.publicKey) || ((!local || vm.composeHash) && hash(vm.composeHash)!==p.composeHash))) return
      const target = vm?.target ?? p.mint ?? ''
      if (target && !eligible.has(target) && !retained.has(target)) return
      const s = await inspect(p).catch(()=>null)
      if (!s || (s.machine ?? s.publicKey)!==p.publicKey || (s.composeHash && hash(s.composeHash)!==p.composeHash)) return
      return [target,{ ...p,id:vm?.id ?? null,s }]
    }))
    if (signal.aborted) return
    const choices=new Map(), current=modelsQuery.all()
    for (const [target,machine] of candidates.filter(Boolean)) {
      if (!choices.has(target)) choices.set(target,[])
      choices.get(target).push(machine)
    }
    const active=atomic(db,()=>assign(current,choices,renewed,at,fx))
    await publish(enabled?active:current)
    if (onChange) {
      const next=new Map(current.map(m=>[m.mint,json(status(m.mint,m.commitment))]))
      const changed=[...next.keys()].filter(m=>next.get(m)!==previous.get(m))
      previous=next
      if (changed.length) onChange(changed)
    }
    if (failed.length) throw Error('Machine provider unavailable')
  }
  let pending=Promise.resolve()
  function schedule(manage) {
    const job=pending.then(()=>run(manage))
    pending=job.catch(()=>{})
    return job
  }
  return { tick:()=>schedule(true), refresh:()=>schedule(false),ledger,status,list,
    onChange:fn=>{onChange=fn},async close(){await pending; await service.close?.()} }
}
