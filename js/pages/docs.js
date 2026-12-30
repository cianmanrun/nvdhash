import { cfg, S, t, $$, link } from '../ui.js'
import { docs } from '../docs-content.js?v=paramis1'
const block = (b) => typeof b === 'string' ? `<p>${b}</p>` : b.l ? `<ol>${b.l.map((x) => `<li>${x}</li>`).join('')}</ol>` : `<div class="tb"><table class="dt"><thead><tr>${b.h.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${b.r.map((r) => `<tr>${r.map((x, i) => i ? `<td>${x}</td>` : `<th>${x}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`
export default async function (slug) {
  const L = docs[S.lang], i = Math.max(0, L.findIndex((x) => x[0] === slug)), [, h, B] = L[i], nx = L[i + 1]
  const html = `<div class="docs"><nav aria-label="${t('nav.docs')}">${L.map(([k, s], j) => link('/docs/' + k, s, j === i ? 'on' : '')).join('')}</nav><article><h1>${h}</h1>${(cfg.pages || !cfg.platform) ? '<p class="service-note">AI Lab runs a public model. Sealed launches use a separate service. Check availability on the Launch page before preparing a wallet.</p>' : ''}${B.map(block).join('')}${nx ? `<p class="nx">${link('/docs/' + nx[0], nx[1])}</p>` : ''}</article></div>`
  return { html, title: `${h} · Paramis` }
}
