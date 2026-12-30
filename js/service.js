import { cfg, link } from './ui.js'
export const service = (path, options={}) => fetch((cfg.lab || '')+'/lab-api/'+path, {cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000),...options})
export function describe(el, machines) {
  if (!el) return
  if (machines?.length || (!cfg.pages && !machines && cfg.platform)) { el.hidden=true;return }
  el.innerHTML = (machines ? 'Check a GGUF file locally and export its parameter count. Sealed launches require a verified node.' :
    'No model coins are listed here yet. Sealed launches are offline.') + ' ' + link('/lab','Try the hosted AI Lab')
}
export function exportJSON(name,data) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=url;a.download=name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),10000)
}
