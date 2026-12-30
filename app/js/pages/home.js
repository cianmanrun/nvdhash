import { S, t, $, $$, esc, her, views, pv, link, setView, marketValue, move } from '../ui.js'
import { alive } from '../her.js'

let played = false
// 漂在吉祥物身边的是创作者常拿来改的开源模型家族，用各家的官方标。[横, 竖, 大小, 远近]
const LABS = [['qwen', 'Qwen'], ['deepseek', 'DeepSeek'], ['mistral', 'Mistral'], ['huggingface', 'SmolLM'], ['granite', 'Granite'], ['phi', 'Phi'], ['olmo', 'OLMo']]
const SPOT = [[.205, .545, 5.2, 1.5], [.315, .43, 3.1, .7], [.085, .47, 3.5, .9], [.70, .435, 3.8, .9], [.835, .49, 5.4, 1.6], [.935, .40, 2.9, .6], [.355, .735, 2.7, 2.1]]
function float(r) {
  const box = $('.cover', r), her = $('.cover .her', r), mast = $('.mast', r), C = $$('.drift a', r)
  return (t, m) => {
    if (!box.isConnected) return; const y = S.calm ? 0 : Math.min(1, scrollY / innerHeight)
    her.style.transform = `translate3d(${m[0] * -7}px, ${Math.sin(t * .62) * 7 - y * 46}px, 0) rotate(${Math.sin(t * .41) * .45 + m[0] * .35}deg)`
    mast.style.transform = `translate3d(calc(-50% + ${m[0] * 13}px), ${m[1] * 6 + y * 90}px, 0)`
    C.forEach((e, i) => { const z = SPOT[i][3] * (innerWidth <= 860 ? .32 : 1), k = i * 1.7; e.style.transform = `translate3d(${Math.sin(t * .33 + k) * 13 * z - m[0] * 22 * z}px, ${Math.cos(t * .41 + k * 1.3) * 15 * z - m[1] * 15 * z - y * 130 * z}px, 0) rotate(${Math.sin(t * .27 + k) * 9}deg)` })
  }
}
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
    const name = `<a class="ord" ${target}><img class="coin" src="img/icon.png?v=paramis2" alt=""><b>$PARAMIS</b><span class="nm official-tag">Official token</span></a>`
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
<section class="cover">
  <div class="mast" aria-hidden="true">PARAMIS</div>
  <div class="drift">${LABS.map(([k, n], i) => `<a class="d${i}" tabindex="0"><img class="coin" src="img/labs/${k}.png" alt="${n}"><span>${n} · ${t(P + 'labs')}</span></a>`).join('')}</div>${her()}
  <div class="left"><h1>${t(P + 'h')}</h1><p>${t(P + 'p')}</p><small data-availability role="status"></small></div>
  <div class="right cta">${link('/launch', t(P + 'cta.launch'), 'buy')}${link('/market', t(P + 'cta.trade'), 'ghost')}</div>
</section>
<section class="settle" data-in><header><h2>${t(P + 'steps.h')}</h2><p>${t(P + 'steps.p')}</p></header><ol>${t(P + 'steps.list').map(([a, p, v], i) => `<li style="--i:${i}"><b>${v}</b><h3>${a}</h3><p>${p}</p></li>`).join('')}</ol></section>
<section class="spec" data-in><div><h2>${t(P + 'rule.h')}</h2>${t(P + 'rule.p').map((x) => `<p>${x}</p>`).join('')}</div>
  <div class="tb"><table class="dt"><thead><tr>${t(P + 'rule.cols').map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${t(P + 'rule.rows').map((r) => `<tr>${r.map((x, i) => i ? `<td>${x}</td>` : `<th>${x}</th>`).join('')}</tr>`).join('')}</tbody></table><p class="note">${t(P + 'rule.note')}</p></div></section>
<section class="record">${her("record-frog")}<div class="in" data-in><h2>${t(P + 'record.h')}</h2><p>${t(P + 'record.p')}</p>${views()}
  <table><thead><tr>${t(P + 'record.cols').map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${t(P + 'record.rows').map(([k, a, c]) => `<tr><th>${k}</th><td>${pv(esc(a))}</td><td>${esc(c)}</td></tr>`).join('')}</tbody></table>
  <p class="note">${t(P + 'record.note')}</p></div></section>
<section class="spec" data-in><div><h2>${t(P + 'cert.h')}</h2>${t(P + 'cert.p').map((x) => `<p>${x}</p>`).join('')}</div>
  <div><h3>${t(P + 'cert.a')}</h3>${code('{"v":1,"commitment":"<merkle root, 32 bytes>","params":"1711376384","owner":"<creator wallet>","machine":"<machine key>","at":<unix time>}')}<h3>${t(P + 'cert.b')}</h3>${code('s2:<base64(commitment, machine, signature, params_u48le, at_u32le)>[:<prepaid GB>]')}
  <details class="memo-history"><summary>Legacy memo format</summary>${code('selora:1:<commitment>:<params>:<machine>:<signature>:<at>')}</details>
  <h3>${t('launch.cls.cpu.t')}</h3>
  <ol class="chain">${t(P + 'cert.chain').map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ol>
  <h3>${t('launch.cls.gpu.t')}</h3><p class="note">${t('launch.cls.gpu.d')}</p></div></section>
<section class="crypto" data-in><div class="lamp">
  <svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs><filter id="frog-ink" color-interpolation-filters="sRGB">
    <feColorMatrix type="saturate" values="0"/>
    <feGaussianBlur stdDeviation="0.72"/>
    <feConvolveMatrix order="3" kernelMatrix="-1 -1 -1 -1 8 -1 -1 -1 -1" divisor="1" bias="0" preserveAlpha="true"/>
    <feColorMatrix type="matrix" values="0 0 0 0 .08  0 0 0 0 .08  0 0 0 0 .15  3.4 0 0 0 0"/>
  </filter></defs></svg>
  ${her('etch')}${her('lit')}
  </div><div><h2>${t(P + 'test.h')}</h2><p>${t(P + 'test.p')}</p><dl>${t(P + 'test.rows').map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${link('/docs/evaluation', t(P + 'test.more'), 'tx')}</div></section>
<section class="end" data-in><h2>${t(P + 'end.h')}</h2>${link('/docs', t(P + 'end.go'), 'buy')}</section>`

  function mount(r) {
    const note = $('[data-availability]', r)
    if (note) import('../service.js').then(async ({service})=>{
      try {
        const response = await service('readiness')
        if (!response.ok) throw Error()
        const status = await response.json()
        if (!status.ready) note.textContent='Sealed launches are offline'
      } catch { note.textContent='Launch service status unavailable' }
    })
    $$('.drift a', r).forEach((e, i) => { const [x, y, d] = SPOT[i]; e.style.cssText = `left:${x * 100}%;top:${y * 100}%;--d:${d}` })
    const calm = alive($('.cover .her', r), [float(r)])
    // 线稿被光照到的地方才有颜色
    const lamp = $('.lamp', r); lamp.onpointermove = (e) => { const b = lamp.getBoundingClientRect(); lamp.style.setProperty('--x', e.clientX - b.left + 'px'); lamp.style.setProperty('--y', e.clientY - b.top + 'px') }
    // 只在第一次打开时演示一遍面罩：落下就是权重封存
    const T = []; if (!played && !S.calm && !S.priv && !/still/.test(location.search)) { T.push(setTimeout(() => setView(true), 1800), setTimeout(() => setView(false), 4300)); r.addEventListener('pointerdown', () => T.forEach(clearTimeout), { once: true, capture: true }) } played = true
    return () => { calm(); T.forEach(clearTimeout) }
  }
  return { html, mount, title: t('title.home') }
}
