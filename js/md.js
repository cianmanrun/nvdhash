import { esc } from './ui.js'
// 只认模型会用到的几样：段落、列表、表格、加粗、行内代码。其余一律当普通文字，链接不渲染（模型给的网址不可信）
const inline = (s) => esc(s).replace(/&#42;&#42;(.+?)&#42;&#42;|\*\*(.+?)\*\*/g, (_, a, b) => `<b>${a || b}</b>`).replace(/`([^`]+)`/g, '<code>$1</code>')
const row = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim())
export function md(src) {
  const out = [], L = String(src).split('\n'); let i = 0
  while (i < L.length) {
    const l = L[i]
    if (!l.trim()) { i++; continue }
    if (/^\s*\|.*\|/.test(l) && /^\s*\|?[\s:|-]+\|?\s*$/.test(L[i + 1] || '')) { const h = row(l), B = []; i += 2; while (/^\s*\|/.test(L[i] || '')) B.push(row(L[i++])); out.push(`<div class="tw"><table><thead><tr>${h.map((x) => `<th>${inline(x)}</th>`).join('')}</tr></thead><tbody>${B.map((r) => `<tr>${h.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) { const o = /^\s*\d/.test(l), I = []; while (/^\s*([-*]|\d+\.)\s+/.test(L[i] || '')) I.push(L[i++].replace(/^\s*([-*]|\d+\.)\s+/, '')); out.push(`<${o ? 'ol' : 'ul'}>${I.map((x) => `<li>${inline(x)}</li>`).join('')}</${o ? 'ol' : 'ul'}>`); continue }
    const P = []; while (i < L.length && L[i].trim() && !/^\s*([-*]|\d+\.)\s+/.test(L[i]) && !/^\s*\|.*\|/.test(L[i])) P.push(L[i++].replace(/^#+\s*/, '')); if (!P.length) P.push(L[i++]); out.push(`<p>${inline(P.join(' '))}</p>`)
  }
  return out.join('')
}
