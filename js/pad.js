import { cfg, S } from './ui.js'
// 首页选好的文件带到发行页，只留在内存里
export const pick = { file: null, info: null }
export const COST = 0.0184
export const periods = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 }
async function json(url, missing) {
  try {
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
    if (r.status === 404) missing?.()
    if (r.ok) return await r.json()
  } catch {}
  return null
}
const mintOK = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) || cfg.draft && /^d[1-9]\d?$/.test(s)
let token=null, version=-1, sequence=-1
export function official() {
  if (cfg.draft) return null
  return token || {mint:cfg.ca||'',name:'Paramis',symbol:'PARAMIS',venue:'pump.fun'}
}
export function setCA(ca) {
  if(cfg.draft || (ca && !mintOK(ca)) || (cfg.ca || '')===(ca || '')) return
  cfg.ca=ca || null
  token=null
  document.dispatchEvent(new Event('official'))
}
function applyOfficial(data) {
  if(cfg.draft || !data)return
  const m=data.official
  if (m && m.name !== 'Paramis') return
  if(cfg.liveCA) {
    const rev=data.revision, seq=data.sequence
    if(!Number.isSafeInteger(rev) || !Number.isSafeInteger(seq) || rev<version || (rev===version && seq<=sequence)) return
    if(data.ca!==null && (!mintOK(data.ca) || data.ca!==m?.mint)) return
    if(data.ca===null){
      version=rev;sequence=seq;setCA(null);return
    }
  }
  if(m?.kind!=='official' || !mintOK(m.mint) || m.mint!==data.ca || !['pump.fun','PumpSwap'].includes(m.venue)) return
  if(cfg.liveCA){version=data.revision;sequence=data.sequence}
  cfg.ca=m.mint
  token={...m,name:'Paramis',symbol:'PARAMIS'}
  document.dispatchEvent(new Event('official'))
}
export function watchOfficial(legacy){
  if(cfg.draft)return
  const base=(cfg.lab||'')+'/lab-api/official'
  let source, fallback, legacyStarted=false, epoch=0
  const refresh=async()=>{
    if(document.hidden || !navigator.onLine)return
    const data=await json(base)
    applyOfficial(data)
    if(cfg.pages && version<0 && !legacyStarted && legacy){
      legacyStarted=true
      legacy(mint=>{if(version<0)setCA(mint)})
    }
    return data
  }
  function stop(){
    epoch++
    source?.close()
    source=null
    clearInterval(fallback)
  }
  async function listen(){
    stop()
    const turn=epoch
    if(document.hidden||!navigator.onLine)return
    if(cfg.pages){
      await refresh()
      if(turn!==epoch)return
      if(version<0){fallback=setInterval(listen,30000);return}
    }else refresh()
    if(window.EventSource) {
      source=new EventSource(base+'/live')
      source.addEventListener('official',event=>{
        try { applyOfficial(JSON.parse(event.data)) } catch { refresh() }
      })
    }
    fallback=setInterval(()=>{if(source?.readyState!==1)refresh()},1800)
  }
  document.addEventListener('visibilitychange',listen)
  window.addEventListener('pageshow',e=>{if(e.persisted)listen()})
  window.addEventListener('pagehide',stop)
  window.addEventListener('online',listen)
  window.addEventListener('offline',stop)
  listen()
}
function modelItem(m) {
  if (!m || !mintOK(m.mint)) return null
  if (+m.solUsd > 0) S.sol = +m.solUsd
  const image = cfg.draft ? /^img\/[\w/-]+\.(?:webp|png|jpg)$/.test(m.image) : m.image === '/api/image/' + m.mint
  return 'image' in m ? { ...m, image: image ? (cfg.pages?cfg.lab:'')+m.image : null } : m
}
export async function models(fallback = []) {
  const initial = token
  const d = await json(cfg.pages ? cfg.lab+'/lab-api/catalog' : cfg.draft ? 'data/models.json' : '/api/models')
  if (initial === token) applyOfficial(d)
  if (d?.solUsd) S.sol = +d.solUsd
  return d?.items?.map(modelItem).filter(Boolean) || fallback
}
export const machines = async (launch=false) => cfg.pages ? [] : (await json(cfg.draft ? 'data/machines.json' : launch ? '/api/machines?purpose=launch' : '/api/machines'))?.items || []
export async function model(mint, missing) {
  if (cfg.pages) { missing?.(); return null }
  if (!mintOK(mint)) return null
  if (cfg.draft) {
    const m = (await models()).find((m) => m.mint === mint)
    const params = new URLSearchParams(location.search)
    if (m && params.get('ledger') === 'empty') {
      m.budget = { lamports: '0', incomeLamports: '0', spentLamports: '0' }
      m.ledger = []
    }
    if (m && params.get('state') === 'migrate') return (await import('../data/migrate.js')).preview(m, params.get('mode') || 'pending')
    return m
  }
  return modelItem(await json('/api/model/' + mint, missing))
}
export const trades = async (mint) => (await json(cfg.draft ? `data/trades-${mint}.json` : '/api/trades/' + mint))?.items
export const holders = (mint) => json(cfg.draft ? `data/holders-${mint}.json` : '/api/holders/' + mint)
export async function ledger(mint, after = 0, draft) {
  if (!mintOK(mint) || !Number.isSafeInteger(after) || after < 0) return null
  if (cfg.draft) {
    const m = draft?.mint === mint ? draft : await model(mint)
    return m && { mint, budget: m.budget, items: (m.ledger || []).filter(r => r.id > after), next: null }
  }
  const page = await json('/api/ledger/' + mint + (after ? '?after=' + after : ''))
  if (page?.mint !== mint || !Array.isArray(page.items)) return null
  let last = after
  for (const item of page.items) {
    if (!Number.isSafeInteger(item?.id) || item.id <= last || (item.mint && item.mint !== mint)) return null
    if (typeof item.kind !== 'string' || typeof item.lamports !== 'string' || !/^-?\d{1,20}$/.test(item.lamports)) return null
    last = item.id
  }
  if (page.next != null && (last === after || page.next !== last)) return null
  return page
}
export async function candles(mint, tf) {
  if (!cfg.draft) return json(`/api/candles/${mint}?tf=${tf}`)
  // 草稿只保存了四档，另外两档按服务器的 UTC 时间桶合并。
  const base = ({ '15m': '5m', '4h': '1h' })[tf] || tf
  const d = await json(`data/candles-${mint}-${base}.json`)
  if (!d || base === tf) return d
  const items = [], step = periods[tf]
  for (const [s, o, h, l, c, v] of d.items) {
    const time = Math.floor(s / step) * step, last = items.at(-1)
    if (last?.[0] !== time) items.push([time, o, h, l, c, v])
    else { last[2] = Math.max(h, last[2]); last[3] = Math.min(l, last[3]); last[4] = c; last[5] += v }
  }
  return { ...d, tf, items }
}

export function live(mint, onItems, reset) {
  if (cfg.pages && !mint && reset) {
    let busy=false
    const refresh=async()=>{
      if(document.hidden || busy || !navigator.onLine) return
      busy=true
      try{await reset()}finally{busy=false}
    }
    const timer=setInterval(refresh,15000)
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('online',refresh)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('online',refresh)}
  }
  if (cfg.draft || cfg.pages) return () => {}
  const source = new EventSource('/api/live' + (mint ? '?a=' + mint : ''))
  // 打开连接后补上读快照期间的空档，重连也需要补读。
  source.onopen = reset
  source.addEventListener('reset', reset)
  source.addEventListener('official', (event) => {
    try { applyOfficial(JSON.parse(event.data)) } catch { reset() }
  })
  source.addEventListener('markets', (event) => {
    let data
    try { data = JSON.parse(event.data) } catch { return reset() }
    if (!Array.isArray(data)) return reset()
    const items = data.filter((m) => m && (!mint || (m.mint || m.address) === mint))
    if (items.some((m) => m.reset && !m.removed)) return reset()
    if (items.length) onItems(items.map((m) => modelItem({ ...m, mint: m.mint || m.address })).filter(Boolean))
  })
  return () => source.close()
}
