import { cfg, link } from './ui.js'
export const service = (path, options={}) => fetch((cfg.lab || '')+'/lab-api/'+path, {cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000),...options})
export async function describe(el, machines, listed=false) {
  if (!el) return
  if (machines?.length || listed) { el.hidden=true;return }
  el.hidden=false
  try{
    const response=await service('readiness')
    if (!response.ok) throw Error()
    const state=await response.json()
    if(state.ready && cfg.pages){
      const a=document.createElement('a')
      a.href=cfg.lab+'/launch'
      a.textContent='Continue to secure launch'
      el.replaceChildren('Sealed service available. ',a)
      return
    }
    if(state.ready && !machines){el.hidden=true;return}
    if(state.ready && machines){el.textContent='Machine list temporarily unavailable. Reload to check again.';return}
  } catch {
    el.textContent='Could not check the launch service. You can still inspect files locally.'
    return
  }
  el.innerHTML = (machines ? 'Issuance is paused. You can save a launch file and return later. No wallet or payment needed.' :
    'No model coins are listed here yet. Sealed launches are offline.') + ' ' + link('/lab','Try the hosted AI Lab')
}
export function exportJSON(name,data) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=url;a.download=name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),10000)
}
