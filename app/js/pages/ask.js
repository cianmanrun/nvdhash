import { S, t, $, $$, esc, coin, her, usd, big, cfg, load, save, dialog, shut, toast } from '../ui.js'
import { A, solBal } from '../acct.js'
import { review, openWallet, funds, why } from '../order.js'
import { alive } from '../her.js'
import { md } from '../md.js'
import { verifiedVM, vmChecks } from '../model/attestation.js'

// 草稿用模拟的，线上才加载真的加密和网关
const lib = cfg.draft ? import('../ai-demo.js').then((m) => ({ ai: m, run: m.run })) : Promise.all([import('../ai/index.js'), import('../agent/index.js')]).then(([ai, g]) => ({ ai, run: g.run }))
// 对话只在内存里：换页还在，刷新就没了
const T = []; const PAY = [.01, .025, .05]; let model = load('selora.model'), busy = null, server = false
// 会话额度按格记，一格多少 lamports 由服务器报价
let unit = 1000; const SOL = (n) => (n * unit / 1e9).toFixed(n * unit < 1e7 ? 5 : 3) + ' SOL'
// 四十多项核对归成六行：有一项不过就是不过，有一项核不了就写核不了
const ROW = { nonce: /nonce/, chip: /^(gateway|model)\.(format|chain|qe|ak|signature|tcb|signer|revocation|profile)$|^report$/, debug: /^(gateway|model)\.debug$/, key: /xwing/, gpu: /^gpu\.(payload|chain|signature|measurements|fwid|driver|vbios|mode)$/, code: /source|compose|deployment|rtmr$|launch/ }
const group = (L) => L.some((c) => c.key.includes('.')) || L[0]?.key === 'report' ? Object.entries(ROW).map(([key, re]) => { const G = L.filter((c) => re.test(c.key)); return { key, ok: !G.length ? null : G.some((c) => c.ok === false) ? false : G.every((c) => c.ok) ? true : null } }) : L
// 服务器视角显示的密文：真的有就用真的，没有就按同样长度取随机字节
const fake = (n) => [...crypto.getRandomValues(new Uint8Array(Math.min(n, 420)))].map((x) => x.toString(16).padStart(2, '0')).join('')
const seal = (x) => { const n = new TextEncoder().encode(x.text || '').length + 1120; if (cfg.draft && (!x.wire || x.wire.n < n)) x.wire = { n, h: fake(n) }; if (!x.wire) return ''; return `<div class="ct" aria-hidden="true"><span>${t('ask.wire', { n: x.wire.n.toLocaleString('en-US') })}</span><code>${x.wire.h}</code></div>` }
const order = (o) => { const m = S.by.get(o.token); if (!m) return ''; const c = o.type === 'market' ? t('review.at') : t('review.when.' + o.op, { v: usd(o.at) }); return `<div class="po"><span class="soft">${t('ask.order')}</span><div class="deal">${t('ticket.' + o.side)} ${coin(m)}<b>${esc(m.symbol)}</b></div><dl><div><dt>${t('ticket.amount')}</dt><dd>${o.amount} ${o.unit === 'sol' ? 'SOL' : o.unit === 'pct' ? '%' : esc(m.symbol)}</dd></div><div><dt>${t('review.cond')}</dt><dd>${c}</dd></div></dl><button class="buy" data-order>${t('review.h')}</button></div>` }
const turn = (x, i) => x.role === 'user' ? `<article class="me" data-i="${i}"><div class="pt">${esc(x.text)}</div>${seal(x)}</article>` : `<article class="ai${x.live ? ' live' : ''}" data-i="${i}"><div class="pt">${x.steps?.length ? `<ul class="st">${x.steps.map((s) => `<li class="${s.state}">${t('ask.steps.' + s.tool)}${s.token ? ` <b>${esc(s.token)}</b>` : ''}</li>`).join('')}</ul>` : ''}<div class="md">${md(x.text)}</div>${x.err ? `<p class="err">${x.err}</p>` : ''}${x.order ? order(x.order) : ''}</div>${seal(x)}</article>`

export default async function () {
  const { ai } = await lib, I = await ai.info().catch(() => null), L = (S.markets || []).filter((x) => x.hero >= 0).sort((a, b) => a.hero - b.hero), a = L[0] || S.markets?.[0], b = L[2] || S.markets?.[1]
  if (I) unit = I.unitLamports; if (I && !I.models.some((m) => m.id === model)) model = (I.models.find((m) => /deepseek/i.test(m.id)) || I.models[0]).id
  const eg = a && b ? t('ask.eg').map((s) => s.replace('{a}', a.symbol).replace('{b}', b.symbol).replace('{l}', big(Number((a.marketCapUsd * .8).toPrecision(2))))) : []
  const html = `<div class="ask${T.length ? ' on' : ''}"><section class="talk"><header><h1>${t('ask.h')}</h1><p>${t('ask.p')}</p></header>
  <div class="log" role="log" aria-live="polite">${T.map(turn).join('')}</div>
  <form autocomplete="off"><ul class="eg">${eg.map((s) => `<li><button type="button" data-eg>${esc(s)}</button></li>`).join('')}</ul><div class="box"><textarea name="q" rows="1" maxlength="4000" placeholder="${t('ask.ph')}" aria-label="${t('ask.ph')}"></textarea><button class="buy" data-send>${t('ask.send')}</button></div>
  <div class="opt2"><label><span>${t('ask.model')}</span><select name="m">${(I?.models || []).map((m) => `<option value="${esc(m.id)}"${m.id === model ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label><span class="soft" data-rate></span></div></form></section>
  <aside><div class="sw" role="group"><button data-side="0" aria-pressed="${!server}">${t('view.owner')}</button><button data-side="1" aria-pressed="${server}">${t('ask.server')}</button></div><div class="stage">${her()}</div><div class="rail"><dl data-credit></dl><details class="hw"><summary><span>${t('ask.hw.h')}</span><b data-hw>${t('ask.hw.run')}</b></summary><ul data-checks></ul><p class="soft">${t('ask.hw.p')}</p></details></div></aside></div>`

  function mount(r) {
    const box = $('.ask', r), log = $('.log', r), f = $('form', r), q = f.elements.q, calm = alive($('.stage .her', r), [(t, m) => { const e = $('.stage .her', r); if (e) e.style.transform = `translate3d(${m[0] * -6}px, ${Math.sin(t * .62) * 5}px, 0)` }]); let dead = false
    const grow = () => { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, innerHeight * .3) + 'px' }, low = () => innerHeight + scrollY > document.body.scrollHeight - 260
    const side = (v) => { server = v; box.classList.toggle('srv', v); $$('[data-side]', r).forEach((x) => x.setAttribute('aria-pressed', !!+x.dataset.side === v)); S.priv = v; document.body.classList.toggle('private', v) }
    const paint = (i) => { const w = document.createElement('div'), stay = low(); w.innerHTML = turn(T[i], i); const o = $(`[data-i="${i}"]`, log); o ? o.replaceWith(w.firstChild) : log.append(w.firstChild); box.classList.add('on'); if (stay) scrollTo(0, document.body.scrollHeight) }
    const rate = () => { const m = I?.models.find((x) => x.id === model); $('[data-rate]', r).textContent = m ? t('ask.rate', { a: m.input, b: m.output }) : '' }
    const credit = () => { const s = ai.session; $('[data-credit]', r).innerHTML = `<div><dt>${t(s.kind === 'free' ? 'ask.free' : 'ask.credit')}</dt><dd>${s.kind ? SOL(s.credit) : t('ask.none')}</dd></div>${s.kind ? `<div><dt>${t('ask.spent')}</dt><dd>${SOL(s.spent)}</dd></div>` : ''}<div class="acts"><button type="button" class="ghost" data-open>${t(s.kind === 'meter' ? 'ask.add' : 'ask.open')}</button>${s.kind === 'meter' ? `<button type="button" class="tx" data-close2>${t('ask.close')}</button>` : ''}</div>` }
    let revision = 0
    async function attest() {
      const id = ++revision, e = $('[data-hw]', r), checks = $('[data-checks]', r), note = $('.hw p', r)
      e.textContent = t('ask.hw.wait')
      e.className = checks.textContent = note.textContent = ''
      const hw = await ai.verify(model).catch(() => ({ ok: false, checks: [] }))
      if (dead || id !== revision) return
      const vm = hw.platform === 'tdx-vm', ok = hw.ok && (!vm || verifiedVM(hw))
      const rows = vm ? (ok ? vmChecks : []) : group(hw.checks)
      e.textContent = t(ok ? 'ask.hw.ok' : 'ask.hw.bad')
      e.className = ok ? 'up' : 'dn'
      checks.innerHTML = rows.map((c) => `<li><span>${t('ask.hw.k.' + c.key)}</span><b class="${c.ok ? 'up' : c.ok === false ? 'dn' : 'soft'}">${t(c.ok ? 'ask.hw.y' : c.ok === false ? 'ask.hw.n' : 'ask.hw.na')}</b></li>`).join('')
      note.textContent = t(vm ? 'ask.hw.vmNote' : 'ask.hw.p')
    }
    function start() {
      if (!A.on) return openWallet()
      const free = I?.freeAvailable, d = dialog(`<form class="dl" method="dialog"><header><h2>${t('ask.pay.h')}</h2><button type="button" class="x" data-close aria-label="${t('review.close')}"></button></header><p class="soft">${t('ask.pay.p')}</p><div class="pick3" role="group">${PAY.map((x, i) => `<button type="button" data-n="${x}" aria-pressed="${i === 1}">${x} SOL</button>`).join('')}</div><dl><div><dt>${t('ticket.avail')}</dt><dd>${solBal().toFixed(3)} SOL</dd></div></dl><p class="err" role="alert"></p><button class="buy" data-ok>${t('ask.open')}</button>${free ? `<button type="button" class="ghost" data-free>${t('ask.claim')}</button><p class="soft">${t('ask.claimP')}</p>` : ''}</form>`); let n = PAY[1]
      const go = async (b, fn) => { d.dataset.busy = 1; $$('button', d).forEach((x) => x.disabled = true); b.classList.add('wait'); try { await fn(); delete d.dataset.busy; shut(d); q.focus() } catch (e) { delete d.dataset.busy; $('.err', d).textContent = why(e); $$('button', d).forEach((x) => x.disabled = false); b.classList.remove('wait') } }
      d.onclick = (e) => { const b = e.target.closest('[data-n]'); if (b) { n = +b.dataset.n; $$('[data-n]', d).forEach((x) => x.setAttribute('aria-pressed', x === b)) } }
      $('form', d).onsubmit = (e) => { e.preventDefault(); if (n > solBal()) return $('.err', d).textContent = t('err.BALANCE'); go($('[data-ok]', d), () => ai.open(Math.round(n * 1e9 / unit) * unit)) }; if (free) $('[data-free]', d).onclick = (e) => go(e.target, () => ai.claim())
    }
    async function send() {
      if (busy) return busy.abort(); const text = q.value.trim(); if (!text) return q.focus(); if (!ai.session.kind || ai.session.credit <= 0) return start()
      const { run } = await lib, x = { role: 'assistant', text: '', steps: [], live: true }, i = T.push({ role: 'user', text }, x) - 1; q.value = ''; grow(); paint(i - 1); paint(i); scrollTo(0, document.body.scrollHeight)
      const u = T[i - 1], wire = ({ detail: d }) => { const o = d.dir === 'up' ? u : x; o.wire = { n: (o.wire?.n || 0) + d.n, h: ((o.wire?.h || '') + d.hex).slice(0, 1200) } }; addEventListener('ai-wire', wire)
      const c = busy = new AbortController(), b = $('[data-send]', r); b.textContent = t('ask.stop'); let tick = 0; const soon = () => tick ||= requestAnimationFrame(() => { tick = 0; dead || paint(i) })
      try { const R = await run({ messages: T.slice(0, i).map((m) => ({ role: m.role, content: m.text })), model, signal: c.signal, onText: (s) => { x.text += s; soon() }, onStep: (e) => { const s = { tool: e.tool || e.name, token: e.token || S.by.get(e.args?.mint)?.symbol || e.args?.query || '', state: e.state || 'done' }, o = x.steps.find((y) => y.tool === s.tool && y.token === s.token); o ? Object.assign(o, s) : x.steps.push(s); soon() }, onOrder: (o) => { x.order = o; soon() } }); x.text = R.text || x.text } catch (e) { if (e.code !== 'ABORTED') x.err = t('ask.err.' + e.code) || t('ask.err.other') }
      removeEventListener('ai-wire', wire); x.live = false; busy = null; if (!dead) { b.textContent = t('ask.send'); paint(i) }
    }
    f.onsubmit = (e) => { e.preventDefault(); send() }; q.oninput = grow; q.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send() } }
    f.elements.m.onchange = (e) => { model = e.target.value; save('selora.model', model); rate(); attest() }
    box.onclick = (e) => { const g = (s) => e.target.closest(s); let b; if (b = g('[data-side]')) side(!!+b.dataset.side); else if (b = g('[data-eg]')) { q.value = b.textContent; grow(); send() } else if (g('[data-open]')) start(); else if (b = g('[data-close2]')) { b.classList.add('wait'); ai.close().then(() => toast(t('ask.closed'))).catch((x) => toast(why(x))) } else if (b = g('[data-order]')) { const o = T[g('article').dataset.i].order, m = S.by.get(o.token); if (!A.on) return openWallet(); if (o.side === 'buy' && solBal() <= 0) return funds('dep'); review(o, m) } }
    addEventListener('ai', credit); document.addEventListener('account', credit); credit(); rate(); attest(); side(server); grow(); if (T.length) scrollTo(0, document.body.scrollHeight)
    return () => { dead = true; calm(); busy?.abort(); side(false); server = false; removeEventListener('ai', credit); document.removeEventListener('account', credit) }
  }
  return { html, mount, title: t('title.ask') }
}
