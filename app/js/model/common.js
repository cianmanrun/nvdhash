import { t, esc, toast } from '../ui.js'

export function migrationPending({ curve: c }) {
  return !c.graduated && (c.migrationPending === true || +c.progress >= 1 ||
    (c.progress == null && +c.graduationSol > 0 && +c.raisedSol >= +c.graduationSol))
}

export const meter = (pct) => `<span class="prog" style="--p:${Math.min(100, Math.max(0, +pct || 0))}%"></span>`
export const copyButton = (s, label = t('lobby.copyCa')) => `<button type="button" class="mint-copy" data-copy="${esc(s)}" aria-label="${esc(label)}" title="${esc(label)}"><i></i></button>`

// ui.copyText 的兼容分支不检查 execCommand 的返回值。这里只在剪贴板写入成功后提示。
export function copyClick(e) {
  const b = e.target.closest('.mint-copy')
  if (!b) return
  e.stopPropagation()
  const value = b.dataset.copy, ok = () => toast(t('lobby.copied'))
  const fallback = () => {
    const a = Object.assign(document.createElement('textarea'), { value })
    a.style.position = 'fixed'
    document.body.append(a)
    try { a.select(); if (document.execCommand('copy')) ok() } catch {} finally { a.remove(); b.focus({ preventScroll: true }) }
  }
  if (navigator.clipboard) navigator.clipboard.writeText(value).then(ok, fallback)
  else fallback()
}
