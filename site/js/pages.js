// 发币、接入、签名记录、文档四页，以及核对页和记录页共用的那张"验证"纸。
import * as api from './api.js'
import { t, lang, esc, num, usd, short, ago, when, stamp, local, pic, moon, facts, board, wait, go, copy, problem, isAddress, ENDPOINT, ORIGIN } from './ui.js'
import { receiptRow, receiptHead, missing } from './views.js'
import { DOCS } from './docs-content.js'

// ------------------------------------------------------------------ 验证：浏览器直接问 X Layer
export function verifier(slot, id, { again, record } = {}) {
  const c = t.receipts
  let state = '', result
  const draw = () => {
    const r = record?.receipt, busy = state === 'busy'
    slot.innerHTML = board(`<h2 class="board__title">${c.sheet}</h2><p class="board__lead">${c.lead}</p>
      ${facts([[c.receipt, `<a class="addr" ${go('/receipts/' + id)}>${esc(id)}</a>`], [c.fields.block, r ? num(r.block) : wait('80px')], [c.fields.digest, record ? `<code>${short(record.digest)}</code>` : wait('110px')]])}
      ${state === 'done' ? `<div class="proof ${result.ok ? 'is-ok' : 'is-bad'}" role="status">${moon(result.ok ? 1 : 0)}<b>${result.ok ? c.valid : c.invalid}</b>${result.altered ? `<p>${c.altered}</p>` : ''}
        ${facts([result.value != null && [c.returned, result.value], [c.time, `${num(result.ms)} ms`]])}</div>` : state === 'failed' ? `<p class="problem" role="alert">${c.failed}</p>` : ''}
      <button class="btn-main" type="button" data-verify ${busy ? 'disabled' : ''}>${busy ? c.verifying : c.verify}</button>
      <div class="board__more"><button class="link" type="button" data-alter ${busy ? 'disabled' : ''}>${c.tamper}</button>${again ? `<button class="link" type="button" data-again>${t.check.again}</button>` : ''}</div>`)
    slot.querySelector('[data-verify]').onclick = () => run(false)
    slot.querySelector('[data-alter]').onclick = () => run(true)
    if (again) slot.querySelector('[data-again]').onclick = again
  }
  async function run(altered) {
    state = 'busy'
    draw()
    try {
      record ||= await api.receipt(id)
      result = await api.verify(record, altered)
      state = 'done'
    } catch { state = 'failed' }
    if (slot.isConnected) draw()
  }
  draw()
  if (!record) api.receipt(id).then((r) => { record = r; if (slot.isConnected && !state) draw() }).catch(() => {})
}

// ------------------------------------------------------------------ 发币
export function launchView(state) {
  const c = t.launch, v = (state.launch ||= { name: '', symbol: '', buy: '', creator: '', about: '', site: '' })
  const field = (id, label, hint, attrs = '', cls = '') => `<label class="field ${cls}"><span>${label}</span><span class="field__box"><input id="${id}" name="${id}" autocomplete="off" spellcheck="false" value="${esc(v[id])}" ${attrs}></span><small class="hint">${hint}</small></label>`
  return {
    title: c.h,
    html: `<section class="page split"><div class="split__main">
      <div class="title title--plain"><div><h1>${c.h}</h1><p>${c.p}</p></div></div>
      <form class="form" id="form" novalidate>
        ${field('name', c.name, c.nameHint, 'maxlength="32" placeholder="Moon Harbor"')}${field('symbol', c.symbol, c.symbolHint, 'maxlength="16" placeholder="HARBOR"')}
        ${field('buy', c.buy, c.buyHint, 'inputmode="decimal" placeholder="1"')}${field('site', c.site, c.siteHint, 'type="url" maxlength="200" placeholder="https://"')}
        ${field('creator', c.creator, c.creatorHint, 'maxlength="42" placeholder="0x"', 'field--wide')}
        <label class="field field--wide"><span>${c.about}</span><span class="field__box field__box--area"><textarea id="about" name="about" maxlength="200" rows="2">${esc(v.about)}</textarea></span><small class="hint">${c.aboutHint}</small></label>
        <p class="form__say" id="say" role="alert"></p>
      </form>
      <ul class="steps steps--plain">${c.notes.map(([b, s]) => `<li><b>${b}</b><span>${s}</span></li>`).join('')}</ul></div>
      <aside class="split__side" id="side"></aside></section>`,
    mount(root) {
      const side = root.querySelector('#side'), say = root.querySelector('#say'), form = root.querySelector('#form')
      let found = state.found, busy = false, ctrl
      const key = () => v.name.trim().toLowerCase() + '\n' + v.symbol.trim().toLowerCase()
      const values = () => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]))
      function draw() {
        const r = found?.key === key() ? found.data : null
        const top = r?.exact[0], first = r?.exact.slice().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0]
        const row = (x, k) => `<a class="picked picked--small" ${go('/check/' + x.address)}>${pic(x, 36)}<span><b>${esc(x.symbol || x.name)}</b><small>${k} ${short(x.address)}</small></span><span class="num"><b>${usd(x.marketCapUsd)}</b><small>${ago(x.createdAt)}</small></span></a>`
        side.innerHTML = board(`<h2 class="board__title">${c.sheet}</h2>
          ${r ? `<p class="board__lead">${r.clear ? c.clear : c.taken(num(r.exact.length))}</p>
            ${facts([[c.facts.exact, num(r.exact.length)], [c.facts.similar, num(r.similar.length)], [c.receipt, `<a class="addr" ${go('/receipts/' + r.receipt.id)}>${r.receipt.id}</a>`]])}
            ${top ? row(top, c.facts.top) : ''}${first && first !== top ? row(first, c.facts.first) : ''}
            <p class="request"><small>${c.request}</small>${esc(c.text(values()))}</p>` : `<p class="board__lead">${c.empty}</p>`}
          <button class="btn-main" type="button" data-go-on ${busy ? 'disabled' : ''}>${busy ? c.running : r ? c.copy : c.run}</button>`)
        side.querySelector('[data-go-on]').onclick = () => (r ? take() : search())
      }
      function valid(all) {
        const x = values(), bad = !x.name ? ['name', c.errors.need] : !x.symbol ? ['symbol', c.errors.need]
          : all && x.buy && !(/^\d+(\.\d+)?$/.test(x.buy)) ? ['buy', c.errors.buy] : all && x.creator && !isAddress(x.creator) ? ['creator', c.errors.creator]
          : all && x.site && !/^https:\/\/[^\s"<>]+\.[^\s"<>]+$/.test(x.site) ? ['site', c.errors.site] : null
        say.textContent = bad ? bad[1] : ''
        if (bad) form.elements[bad[0]].focus()
        return !bad
      }
      const take = () => { if (valid(true)) copy(c.text(values()), c.requestCopied) }
      async function search() {
        if (!valid(false)) return
        ctrl?.abort()
        ctrl = new AbortController()
        busy = true
        draw()
        const k = key()
        try { found = state.found = { key: k, data: await api.names(v.name.trim(), v.symbol.trim(), ctrl.signal) } } catch (e) { if (e.name !== 'AbortError') say.textContent = e.code === 429 ? t.common.limit : t.common.offline }
        busy = false
        if (side.isConnected) draw()
      }
      form.addEventListener('input', (e) => { const was = key(); v[e.target.name] = e.target.value; say.textContent = ''; if (busy && was !== key()) { ctrl.abort(); busy = false } draw() })
      form.addEventListener('submit', (e) => { e.preventDefault(); search() })
      form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); search() } })
      draw()
      return { close: () => ctrl?.abort() }
    },
  }
}

// ------------------------------------------------------------------ 接入
const CLIENTS = [['claude', 'claude'], ['code', 'claude'], ['chatgpt', 'chatgpt'], ['cursor', 'cursor']]
export function connectView(state) {
  const c = t.connect
  const body = (id) => {
    const text = id === 'code' ? `claude mcp add --transport http selora ${ENDPOINT}` : id === 'cursor' ? JSON.stringify({ mcpServers: { selora: { url: ENDPOINT } } }, null, 2) : ENDPOINT
    return `<ol class="guide">${c.steps[id].map(([b, s]) => `<li><b>${b}</b><span>${esc(s)}</span></li>`).join('')}</ol>
      <div class="code"><pre><code>${esc(text)}</code></pre><button class="btn-quiet" type="button" data-copy="${esc(text)}">${id === 'code' ? c.copyCommand : id === 'cursor' ? c.copyConfig : c.main}</button></div>`
  }
  return {
    title: c.h,
    html: `<section class="page split"><div class="split__main">
      <div class="title"><img class="pic" src="assets/avatar-176.png" width="88" height="88" alt=""><div><h1>${c.h}</h1><p>${c.p}</p></div></div>
      <div class="field"><span>${c.client}</span><div class="pair" role="radiogroup" aria-label="${c.client}">${CLIENTS.map(([id, logo]) => `<button type="button" role="radio" data-client="${id}" aria-checked="${id === (state.client ||= 'claude')}"><img src="assets/clients/${logo}.svg" alt="" width="22" height="22">${c.tabs[id]}</button>`).join('')}</div></div>
      <div id="steps">${body(state.client)}</div>
      <section class="flow"><h2>${c.ask}</h2><ul class="asks">${c.asks.map((s) => `<li><span>${esc(s)}</span><button class="cp" type="button" data-copy="${esc(s)}" title="${t.home.copy}" aria-label="${t.home.copy}"></button></li>`).join('')}</ul></section></div>
      <aside class="split__side">${board(`<h2 class="board__title">${c.sheet}</h2><p class="board__url"><code>${esc(ENDPOINT)}</code></p>${facts(Object.values(c.facts))}<button class="btn-main" type="button" data-copy="${esc(ENDPOINT)}">${c.main}</button>`)}</aside></section>`,
    mount(root) {
      root.addEventListener('click', onClick)
      function onClick(e) {
        const b = e.target.closest('[data-client]'), k = e.target.closest('[data-copy]')
        if (b) {
          state.client = b.dataset.client
          root.querySelectorAll('[data-client]').forEach((x) => x.setAttribute('aria-checked', String(x === b)))
          root.querySelector('#steps').innerHTML = body(state.client)
        }
        if (k) copy(k.dataset.copy)
      }
      return { close: () => root.removeEventListener('click', onClick) }
    },
  }
}

// ------------------------------------------------------------------ 签名记录：列表和单条
export function receiptsView(state) {
  const c = t.receipts
  return {
    title: c.h,
    html: `<section class="page solo">
      <div class="title title--plain"><div><h1>${c.h}</h1><p>${c.p}</p></div></div>
      <div class="bar bar--filter"><label class="choice"><span>${c.filter}</span><select id="tool"><option value="">${c.any}</option></select></label></div>
      <div class="list list--receipts">${receiptHead()}<div id="rows">${receiptWait()}</div></div>
      <div class="more"><button class="btn-quiet" type="button" id="more" hidden>${c.more}</button></div></section>`,
    mount(root) {
      const box = root.querySelector('#rows'), more = root.querySelector('#more'), pick = root.querySelector('#tool')
      let next = null, turn = 0
      async function load(first) {
        const mine = ++turn
        more.disabled = true
        try {
          const d = await api.receipts(first ? null : next, state.tool)
          if (mine !== turn || !root.isConnected) return
          next = d.next
          const html = d.items.map(receiptRow).join('')
          if (first) box.innerHTML = html || `<p class="list__empty">${t.latest.empty}</p>`; else box.insertAdjacentHTML('beforeend', html)
          more.hidden = !next
        } catch (e) { if (mine === turn) { if (first) box.innerHTML = problem(e); else more.insertAdjacentHTML('beforebegin', problem(e)) } }
        more.disabled = false
      }
      api.tools().then((items) => { pick.insertAdjacentHTML('beforeend', items.map((x) => `<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('')); pick.value = state.tool || '' }).catch(() => {})
      pick.onchange = () => { state.tool = pick.value; box.innerHTML = receiptWait(); load(true) }
      more.onclick = () => load(false)
      load(true)
      return {
        live(type, d) {
          if (type !== 'receipt' || !d.digest || (state.tool && d.tool !== state.tool) || box.querySelector(`[data-id="${CSS.escape(d.id)}"]`) || !box.querySelector('.row[data-id]')) return
          box.insertAdjacentHTML('afterbegin', receiptRow(d))
          box.firstElementChild.classList.add('is-new')
        },
      }
    },
  }
}
const receiptWait = () => Array.from({ length: 10 }, () => `<div class="row"><span>${wait('90px')}</span><span>${wait('130px')}</span><span class="num">${wait('90px')}</span><span class="num">${wait('70px')}</span><span class="num">${wait('110px')}</span></div>`).join('')

export function receiptView(state, id) {
  const c = t.receipts, f = c.fields
  if (!/^r_\d{6,}$/.test(id)) return missing(c.missing)
  const d = api.peek(api.urls.receipt(id)), r = d?.receipt
  const code = (x) => `<code class="hash">${esc(x)}</code>`
  const zero = r && /^0x0+$/.test(r.prev), before = r && !zero ? 'r_' + String(+id.slice(2) - 1).padStart(6, '0') : null
  const long = (name, x) => `<details class="long"><summary><b>${name}</b><span>${c.bytes(num((x.length - 2) / 2))}</span></summary><code>${esc(x)}</code></details>`
  return {
    title: c.title(id),
    html: `<section class="page split"><div class="split__main">
      <div class="title title--plain"><div><h1>${esc(id)}</h1><p>${r ? c.sub(`<code>${esc(r.tool)}</code>`) : wait('260px')}</p></div></div>
      ${facts([[f.tool, r ? `<code>${esc(r.tool)}</code>` : wait()], [f.block, r ? num(r.block) : wait()], [f.time, r ? ago(r.time) : wait()]], true)}
      <dl class="record">${[['time', r && `${esc(r.time)}`], ['input', r && code(r.input)], ['output', r && code(r.output)], ['prev', r && (before ? `<a class="addr" ${go('/receipts/' + before)}>${before}</a>${code(r.prev)}` : code(r.prev))], ['digest', d && code(d.digest)]].map(([k, v]) => `<div><dt>${f[k]}</dt><dd>${v || wait('90%')}</dd></div>`).join('')}</dl>
      ${d ? long(f.signature, d.signature) + long(f.key, d.publicKey) : ''}</div>
      <aside class="split__side" id="side"></aside></section>`,
    mount(root, again) {
      verifier(root.querySelector('#side'), id, { record: d })
      if (!d) api.receipt(id).then(again, (e) => { root.innerHTML = e.code === 404 ? missing(c.missing).html : `<section class="page empty">${problem(e)}</section>` })
    },
  }
}

// ------------------------------------------------------------------ 文档
const fill = (s) => esc(String(s ?? '').replaceAll('SITE_ORIGIN', ORIGIN))
const cell = (s) => (/^0x[\da-f]{40,}$/i.test(s) ? `<code>${s}</code>` : fill(s))
function toolBlock(items) {
  const c = t.tools
  if (!items) return `<div class="wait-block">${wait('100%')}${wait('100%')}${wait('80%')}</div>`
  return items.map((x) => {
    const { properties = {}, required = [] } = x.input || {}, params = Object.entries(properties), eg = local(x.example)
    return `<section class="tool" id="tool-${esc(x.name)}"><h3>${esc(local(x.title))} <code>${esc(x.name)}</code></h3><p>${esc(local(x.summary))}</p>
      ${params.length ? `<div class="table"><table><thead><tr>${c.params.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${params.map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td>${esc(v.type || v.anyOf?.map((a) => a.type).join(' | ') || '')}</td><td>${required.includes(k) ? c.yes : c.no}</td><td>${esc(local(v.description) || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${typeof eg === 'string' && eg ? `<p class="eg"><small>${c.example}</small>${esc(eg)}</p>` : ''}</section>`
  }).join('')
}
function block(b) {
  if (b.type === 'code') return `<div class="code"><pre><code>${fill(b.text)}</code></pre><button class="btn-quiet" type="button" data-code>${t.home.copy}</button></div>`
  if (b.type === 'list') return `<ul class="points">${b.items.map((x) => `<li>${fill(x)}</li>`).join('')}</ul>`
  if (b.type === 'facts') return facts(b.items.map((x) => [x.label, x.n]), true)
  if (b.type === 'table') return `<div class="table"><table><thead><tr>${b.head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((x) => `<td>${cell(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  if (b.type === 'tools') return `<div id="tool-list">${toolBlock(api.peek(api.urls.tools)?.tools)}</div>`
  return `<p>${fill(b.text)}</p>`
}
export function docsView(state, id) {
  const list = DOCS[lang].sections
  if (id && !list.some((s) => s.id === id)) return null
  return {
    title: t.docs.h,
    html: `<section class="page split split--docs"><div class="split__main docs">
      <div class="title title--plain"><div><h1>${t.docs.h}</h1><p>${t.docs.p}</p></div></div>
      ${list.map((s) => `<section class="flow" data-section="${s.id}"><h2>${s.h}</h2>${s.blocks.map(block).join('')}</section>`).join('')}</div>
      <aside class="split__side"><nav class="toc" aria-label="${t.docs.h}">${list.map((s) => `<a ${go('/docs/' + s.id)} data-to="${s.id}">${s.h}</a>`).join('')}</nav></aside></section>`,
    mount(root) {
      const parts = [...root.querySelectorAll('[data-section]')], links = [...root.querySelectorAll('[data-to]')]
      api.tools().then((x) => { const n = root.querySelector('#tool-list'); if (n && !n.querySelector('.tool')) n.innerHTML = toolBlock(x) }).catch((e) => { const n = root.querySelector('#tool-list'); if (n && !n.querySelector('.tool')) n.innerHTML = problem(e) })
      root.addEventListener('click', onClick)
      function onClick(e) { const b = e.target.closest('[data-code]'); if (b) copy(b.parentNode.querySelector('code').textContent) }
      let raf = 0
      const mark = () => {
        raf = 0
        const end = innerHeight + scrollY > document.documentElement.scrollHeight - 4
        const at = end ? parts.length - 1 : Math.max(0, parts.findLastIndex((s) => s.getBoundingClientRect().top < 140))
        links.forEach((a, i) => a.toggleAttribute('aria-current', i === at))
      }
      const onScroll = () => { raf ||= requestAnimationFrame(mark) }
      addEventListener('scroll', onScroll, { passive: true })
      mark()
      return { close: () => { removeEventListener('scroll', onScroll); root.removeEventListener('click', onClick) }, scrollTo: (s) => parts.find((x) => x.dataset.section === s) }
    },
  }
}
