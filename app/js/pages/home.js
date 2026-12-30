import { cfg, S, t, esc, views, pv, link, marketValue, move } from '../ui.js'
import { mountOcean } from '../../sea/tour.js'

const LABS = [['qwen', 'Qwen'], ['deepseek', 'DeepSeek'], ['mistral', 'Mistral'], ['huggingface', 'SmolLM'], ['granite', 'Granite'], ['phi', 'Phi'], ['olmo', 'OLMo']]
export const count = (n) => /^\d+$/.test(n) ? BigInt(n).toLocaleString('en-US') : '—'
export const bytes = (n) => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(1) + ' MB'
export const board = (L, n = 12, pinned = null) => {
  if (!L.length && !pinned) return `<p class="empty">${t('pad.board.empty')}</p>`
  const cols = [...t('pad.board.cols'), t('trade.age')]
  const row = (m) => {
    const icon = m.image ? `<img class="coin" src="${esc(m.image)}" alt="">` : '<span class="coin"></span>'
    const name = link('/model/' + encodeURIComponent(m.mint), `${icon}<b>$${esc(m.symbol)}</b><span class="nm">${esc(m.name)}</span>`, 'ord')
    const p = Math.max(0, Math.min(100, Math.round(m.curve?.progress * 100)))
    const curve = m.curve?.graduated ? t('pad.board.grad') : m.curve?.progress == null ? '—' : `<span class="prog" style="--p:${p}%"></span>${p}%`
    const created = Date.parse(m.createdAt)
    const date = Number.isFinite(created) ? `<time title="${esc(m.createdAt)}">${new Date(created).toLocaleDateString(S.lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</time>` : '—'
    const cells = [name, count(m.params), marketValue(m.marketCapUsd, m.marketCapSol), move(m.change24h),
      marketValue(m.volume24hUsd, m.volume24hSol, m.volume24hUsdEstimated), curve, esc(m.machines?.length ?? m.machines ?? 0), date]
    return `<tr data-mint="${esc(m.mint)}">${cells.map((v, i) => `<td class="b${i}" data-label="${esc(cols[i])}">${v}</td>`).join('')}</tr>`
  }
  let first = ''
  if (pinned) {
    const m = pinned, missing = m.mint ? '—' : 'TBA'
    const target = m.mint ? `href="https://pump.fun/coin/${encodeURIComponent(m.mint)}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'
    const name = `<a class="ord" ${target}><img class="coin" src="img/icon.png?v=prod9" alt=""><b>$TENSUM</b><span class="nm official-tag">Official token</span></a>`
    const cells = [name,'N/A',m.marketCapUsd == null && m.marketCapSol == null ? missing : marketValue(m.marketCapUsd,m.marketCapSol),
      m.change24h==null ? missing : move(m.change24h),m.volume24hUsd==null ? missing : marketValue(m.volume24hUsd,null),esc(m.venue),'N/A',missing]
    first = `<tr data-official data-mint="${esc(m.mint||'')}">${cells.map((v,i)=>`<td class="b${i}" data-label="${esc(cols[i])}">${v}</td>`).join('')}</tr>`
  }
  return `<table class="bd"><thead><tr>${cols.map((c, i) => `<th class="b${i}">${c}</th>`).join('')}</tr></thead><tbody>${first}${L.slice(0, n).map(row).join('')}</tbody></table>`
}

// 首页是技术介绍：发行和交易各有自己的页面
export default async function () {
  const P = 'pad.', code = (s) => `<pre class="code">${esc(s)}</pre>`
  const html = `
<div class="voyage">
<div class="ocean" aria-hidden="true"><canvas></canvas></div>
<div class="voyage-rail"></div>
<section class="landing">
  <div class="sea-sr" aria-hidden="true">TENSUM</div>
  <div class="fleet">${LABS.map(([k, n], i) => `<div class="cargo" tabindex="0" style="--i:${i}">
    <div class="block"><i><img src="img/labs/${k}.png" alt="${n}"></i><i></i><i></i><i></i><i></i><i></i></div>
    <span>${n} · ${t(P + 'labs')}</span></div>`).join('')}</div>
  <h1 class="sea-sr" data-l="fixed">${t(P + 'h')}</h1>
  <div class="caption"><p>${t(P + 'p')}</p><small data-availability>Checking sealed launches…</small>
  <div>${link('/launch', t(P + 'cta.launch'), 'buy')}${cfg.pages || !cfg.platform ? link('/lab','Try AI Lab','ghost') : link('/market', t(P + 'cta.trade'), 'ghost')}</div></div>
</section>
<section class="chapter steps"><header><h2>${t(P + 'steps.h')}</h2><p>${t(P + 'steps.p')}</p></header><ol>${t(P + 'steps.list').map(([a, p, v], i) => `<li style="--i:${i}"><b>${v}</b><h3>${a}</h3><p>${p}</p></li>`).join('')}</ol></section>
<section class="chapter rules"><div><h2>${t(P + 'rule.h')}</h2>${t(P + 'rule.p').map((x) => `<p>${x}</p>`).join('')}</div>
  <div class="tb"><table class="dt"><thead><tr>${t(P + 'rule.cols').map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${t(P + 'rule.rows').map((r) => `<tr>${r.map((x, i) => i ? `<td>${x}</td>` : `<th>${x}</th>`).join('')}</tr>`).join('')}</tbody></table><p class="note">${t(P + 'rule.note')}</p></div></section>
<section class="chapter ledger"><div><h2>${t(P + 'record.h')}</h2><p>${t(P + 'record.p')}</p>${views()}
  <table><thead><tr>${t(P + 'record.cols').map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${t(P + 'record.rows').map(([k, a, c]) => `<tr><th>${k}</th><td>${pv(esc(a))}</td><td>${esc(c)}</td></tr>`).join('')}</tbody></table>
  <p class="note">${t(P + 'record.note')}</p></div></section>
<section class="chapter proof"><div><h2>${t(P + 'cert.h')}</h2>${t(P + 'cert.p').map((x) => `<p>${x}</p>`).join('')}</div>
  <div><h3>${t(P + 'cert.a')}</h3>${code('{"v":1,"commitment":"<merkle root, 32 bytes>","params":"1711376384","owner":"<creator wallet>","machine":"<machine key>","at":<unix time>}')}<h3>${t(P + 'cert.b')}</h3>${code('s2:<base64(commitment, machine, signature, params_u48le, at_u32le)>[:<prepaid GB>]')}
  <details class="memo-history"><summary>Legacy memo format</summary>${code('selora:1:<commitment>:<params>:<machine>:<signature>:<at>')}</details>
  <h3>${t('launch.cls.cpu.t')}</h3>
  <ol class="chain">${t(P + 'cert.chain').map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ol>
  <h3>${t('launch.cls.gpu.t')}</h3><p class="note">${t('launch.cls.gpu.d')}</p></div></section>
<section class="chapter tests"><div><h2>${t(P + 'test.h')}</h2><p>${t(P + 'test.p')}</p><dl>${t(P + 'test.rows').map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${link('/lab', 'Run Qwen and verify a reply', 'buy')} ${link('/docs/evaluation', t(P + 'test.more'), 'tx')}</div></section>
<section class="harbour"><h2>${t(P + 'end.h')}</h2>${link('/docs', t(P + 'end.go'), 'buy')}</section></div>`

  return { html, mount(root){
    const note=root.querySelector('[data-availability]')
    if(note) import('../service.js').then(async ({service})=>{
      try{
        const r=await service('readiness')
        if(!r.ok) throw Error()
        const status=await r.json()
        note.textContent=status.ready?'Sealed service available':'Sealed launches are offline'
      }catch{note.textContent='Launch service status unavailable'}
    })
    return mountOcean(root)
  }, title: t('title.home') }
}
