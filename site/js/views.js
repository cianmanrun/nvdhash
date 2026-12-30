// 首页、同名组、合约核对三页。每个页面函数返回 { title, html, mount(root) }：html 是页面，mount 接上按钮。
// 数据没到就先画出页面的骨架，mount 里等到以后重画（again）。
import * as api from './api.js'
import { t, esc, usd, num, pct, amount, ago, when, short, same, local, stamp, pic, moon, cells, facts, board, wait, go, copy, problem, isAddress, ENDPOINT, lang } from './ui.js'

const LOGOS = `<span class="clients">${['claude', 'chatgpt', 'cursor'].map((x) => `<img src="assets/clients/${x}-white.svg" width="20" height="20" alt="${{ claude: 'Claude', chatgpt: 'ChatGPT', cursor: 'Cursor' }[x]}">`).join('')}</span>`
const sheetWait = (rows) => `<div class="coin-head"><i class="wait wait--pic"></i><div style="flex:1">${wait('70%')}${wait('50%')}</div></div>${facts(rows.map((k) => [k, wait('84px')]))}`

// ------------------------------------------------------------------ 首页
const sorted = (items, by) => (by === 'tokens' ? items.slice().sort((a, b) => b.count - a.count) : items)

function groupRow(g) {
  const c = t.groups, one = same(g.first.address, g.top.address)
  const early = Date.parse(g.top.createdAt) - Date.parse(g.first.createdAt)
  return `<a class="row" ${go('/group/' + g.top.address)}>
    <span class="c-meme">${pic(g.top, 40)}<span><b>${esc(g.name)}</b><small>${esc(g.symbol)}</small></span></span>
    <span class="num" data-label="${c.cols[1]}">${num(g.count)}</span>
    <span class="num" data-label="${c.cols[2]}">${usd(g.top.marketCapUsd)}</span>
    <span class="num c-first" data-label="${c.cols[3]}">${one ? `<span>${g.count > 1 ? c.same : ago(g.first.createdAt)}</span>` : `<span>${short(g.first.address)}</span><small>${t.units.before(ago2(early))}</small>`}</span>
    <span class="num" data-label="${c.cols[4]}">${moon(g.leadShare)}${pct(g.leadShare)}</span>
  </a>`
}
const ago2 = (ms) => { const m = ms / 60000, u = t.units; return m < 1 ? u.now : m < 60 ? u.m(Math.floor(m)) : m < 1440 ? u.h(Math.floor(m / 60)) : u.d(Math.floor(m / 1440)) }

export const receiptRow = (r) => `<a class="row" ${go('/receipts/' + r.id)} data-id="${esc(r.id)}">
    <span><b>${esc(r.id)}</b></span><span><code>${esc(r.tool)}</code></span><span class="num" data-label="${t.latest.cols[2]}">${num(r.block)}</span><span class="num" data-label="${t.latest.cols[3]}">${when(r.time)}</span><span class="num" data-label="${t.latest.cols[4]}"><code>${short(r.digest)}</code></span></a>`
export const receiptHead = () => { const c = t.latest.cols; return `<div class="list__head"><span>${c[0]}</span><span>${c[1]}</span><span class="num">${c[2]}</span><span class="num">${c[3]}</span><span class="num">${c[4]}</span></div>` }
const waitRows = (n, cols) => Array.from({ length: n }, () => `<div class="row">${Array.from({ length: cols }, (_, i) => `<span${i > 0 ? ' class="num"' : ''}>${wait(i ? '64px' : '180px')}</span>`).join('')}</div>`).join('')

export function homeView(state) {
  const c = t.home, k = t.groups
  const statusRows = (s) => [[t.status.block, s ? num(s.block) : wait('110px'), 'block'], [t.status.calls, s ? num(s.calls) : wait('60px'), 'calls'], [t.status.receipts, s ? num(s.receipts) : wait('60px'), 'receipts'], [t.status.okb, s ? (s.okbUsd ? '$' + (+s.okbUsd).toFixed(2) : '') : wait('70px'), 'okb']]
  // 首屏的那张纸：同名最多、又有成交的那一组里市值最高的代币
  const lead = (items) => items?.length ? items.slice(0, 10).reduce((a, b) => (b.count > a.count ? b : a)) : null
  const hero = (g) => {
    const f = c.facts
    if (!g) return board(sheetWait([f.mcap, f.launched, f.first, f.volume]) + `<span class="btn-main is-wait">${c.main}</span>`, 'board--hero')
    const x = g.top, one = same(g.first.address, x.address)
    return board(`
      <a class="coin-head" ${go('/group/' + x.address)}>${pic(x, 72)}<div><h2 class="coin-name">${esc(g.name)}</h2><p class="coin-sub">${g.count > 1 ? c.leads(g.count) : c.only}</p></div></a>
      ${facts([[f.mcap, usd(x.marketCapUsd)], [f.launched, when(x.createdAt)], [f.first, one ? c.self : `${short(g.first.address)}<small>${ago(g.first.createdAt)}</small>`], [f.volume, usd(g.volume24hUsd)]])}
      <div class="sold">${cells(g.leadShare, 14)}<span>${c.of(pct(g.leadShare))}</span></div>
      <a class="btn-main" ${go('/check/' + x.address)}>${c.main}</a>`, 'board--hero')
  }
  const rows = () => { const d = api.peek(api.urls.groups); return !d ? waitRows(8, 5) : d.items.length ? sorted(d.items, state.sort).slice(0, state.allGroups ? undefined : 12).map(groupRow).join('') + (!state.allGroups && d.items.length > 12 ? `<button class="list__more" type="button" data-all>${k.all(num(d.items.length))}</button>` : '') : `<p class="list__empty">${k.empty}</p>` }
  const toolRows = (items) => items ? items.map((x) => `<a class="row" ${go('/docs/tools')}><span><b>${esc(local(x.title))}</b><small><code>${esc(x.name)}</code></small></span><span class="c-say">${esc(local(x.summary))}</span><span class="num" data-label="${t.tools.cols[2]}">${num(x.calls)}</span></a>`).join('') : waitRows(6, 3)
  const node = ([b, s], end) => `<div class="node${end ? ' node--end' : ''}"><b>${b}</b><span>${s}</span></div>`

  return {
    title: '',
    html: `<section class="page dawn">
        <div class="dawn__say">
          <h1>${c.h.join('<br>')}</h1>
          <p>${c.p}</p>
          <div class="endpoint"><span class="endpoint__label">${c.endpoint}</span><code>${esc(ENDPOINT)}</code><button type="button" data-endpoint>${c.copy}</button></div>
          <div class="dawn__more">${LOGOS}<button class="link" type="button" data-rules>${c.how}</button></div>
        </div>
        <div class="dawn__now" id="hero">${hero(lead(api.peek(api.urls.groups)?.items))}</div>
      </section>
      <section class="page">
        <div class="bar"><div><h2>${k.h}</h2><p>${k.p}</p></div>
          <div class="pick" role="group" aria-label="${k.sort}"><button type="button" data-sort="volume" aria-pressed="${state.sort !== 'tokens'}">${k.volume}</button><button type="button" data-sort="tokens" aria-pressed="${state.sort === 'tokens'}">${k.tokens}</button></div></div>
        <div class="list list--groups"><div class="list__head"><span>${k.cols[0]}</span>${k.cols.slice(1).map((x) => `<span class="num">${x}</span>`).join('')}</div><div id="rows">${rows()}</div></div>
      </section>
      <section class="page part" id="numbers">${facts(statusRows(api.peek(api.urls.status)), true)}</section>
      <section class="page part">
        <div class="bar"><div><h2>${t.flow.h}</h2><p>${t.flow.p}</p></div></div>
        <div class="money">${t.flow.lanes.map(([h, list]) => `<div class="lane"><p class="lane__title">${h}</p>${list.map((x, i) => node(x, i === list.length - 1)).join('')}</div>`).join('')}</div>
      </section>
      <section class="page part">
        <div class="bar"><div><h2>${t.tools.h}</h2><p>${t.tools.p}</p></div></div>
        <div class="list list--tools"><div class="list__head"><span>${t.tools.cols[0]}</span><span>${t.tools.cols[1]}</span><span class="num">${t.tools.cols[2]}</span></div><div id="tools">${toolRows(api.peek(api.urls.tools)?.tools)}</div></div>
      </section>
      <section class="page part">
        <div class="bar"><div><h2>${t.latest.h}</h2><p>${t.latest.p}</p></div><a class="btn-quiet" ${go('/receipts')}>${t.latest.all}</a></div>
        <div class="list list--receipts">${receiptHead()}<div id="latest">${waitRows(6, 5)}</div></div>
      </section>
      <section class="night"><div class="page night__in">
        <div><h2>${t.end.h.join('<br>')}</h2><p>${t.end.p}</p><div class="night__do"><a class="btn-main" ${go('/connect')}>${t.nav.connect}</a><a class="link" ${go('/docs')}>${t.end.docs}</a></div></div>
        <img src="assets/selora-1080.webp" width="540" height="540" alt="Selora" loading="lazy" decoding="async">
      </div></section>`,
    mount(root) {
      const at = (id) => root.querySelector(id)
      root.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
        state.sort = b.dataset.sort
        root.querySelectorAll('[data-sort]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
        at('#rows').innerHTML = rows()
      }))
      at('#rows').addEventListener('click', (e) => { if (e.target.closest('[data-all]')) { state.allGroups = true; at('#rows').innerHTML = rows() } })
      at('[data-endpoint]').addEventListener('click', () => copy(ENDPOINT, c.endpointCopied))
      const fill = () => { at('#rows').innerHTML = rows(); at('#hero').innerHTML = hero(lead(api.peek(api.urls.groups)?.items)) }
      const load = () => api.groups().then((d) => { if (root.isConnected && at('#hero')) { fill(); if (!d.updatedAt && !d.items.length) setTimeout(load, 3000) } }).catch((e) => { if (at('#rows') && !api.peek(api.urls.groups)) at('#rows').innerHTML = problem(e) })
      load()
      api.status().then((s) => { if (at('#numbers')) at('#numbers').innerHTML = facts(statusRows(s), true) }).catch(() => {})
      api.tools().then((x) => { if (at('#tools')) at('#tools').innerHTML = toolRows(x) }).catch((e) => { if (at('#tools')) at('#tools').innerHTML = problem(e) })
      const list = (items) => { if (at('#latest')) at('#latest').innerHTML = items.length ? items.slice(0, 6).map(receiptRow).join('') : `<p class="list__empty">${t.latest.empty}</p>` }
      api.latest().then((d) => list(d.items)).catch((e) => { if (at('#latest')) at('#latest').innerHTML = problem(e) })
      const tick = setInterval(() => { if (!document.hidden) load() }, 60000)
      return {
        close: () => clearInterval(tick),
        live(type, d) {
          if (type === 'status') for (const [, v, id] of statusRows(d)) { const n = root.querySelector(`[data-live="${id}"]`); if (n && n.textContent !== v) n.textContent = v }
          if (type === 'receipt' && d.digest) {
            const box = at('#latest'), had = box?.querySelector(`[data-id="${CSS.escape(d.id)}"]`)
            if (!box || had) return
            box.querySelector('.list__empty')?.remove()
            box.insertAdjacentHTML('afterbegin', receiptRow(d))
            box.firstElementChild.classList.add('is-new')
            while (box.children.length > 6) box.lastElementChild.remove()
          }
        },
      }
    },
  }
}

// ------------------------------------------------------------------ 同名组
export function groupView(state, id) {
  const c = t.group, g = api.peek(api.urls.group(id))
  if (!isAddress(id)) return missing(c.missing)
  if (!g) {
    // 从首页点进来时，名字、图和几个数已经有了，先用上
    const h = api.peek(api.urls.groups)?.items.find((x) => same(x.top.address, id))
    return {
      title: h?.name || '',
      html: `<section class="page"><div class="group__top"><div>
        <div class="title">${h ? pic(h.top, 88) : '<i class="wait wait--pic wait--big"></i>'}<div><h1>${h ? esc(h.name) : wait('240px')}</h1><p>${h ? (h.count > 1 ? c.say(num(h.count)) : c.one) : wait('300px')}</p></div></div>
        ${facts([[c.facts.mcap, h ? usd(h.marketCapUsd) : wait()], [c.facts.lead, h ? pct(h.leadShare) : wait()], [c.facts.volume, wait()], [c.facts.count, h ? num(h.count) : wait()]], true)}
        <div class="share share--wait"></div></div>
        <aside class="group__side">${board(`<h2 class="board__title">${c.sheet}</h2><p class="board__lead">${c.lead}</p><span class="btn-main is-wait">${c.main}</span>`)}</aside></div>
        <div class="list list--table"><div class="list__head"></div>${waitRows(8, 6)}</div></section>`,
      mount(root, again) { api.group(id).then(again, (e) => { root.innerHTML = e.code === 404 || e.code === 400 ? missing(c.missing).html : `<section class="page empty">${problem(e)}</section>` }) },
    }
  }
  const n = g.items.length, cap = Number(g.marketCapUsd) || 0, part = (x) => (cap ? Number(x.marketCapUsd || 0) / cap : 0)
  const order = g.items.slice().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map((x) => x.address)
  const volume = g.items.reduce((s, x) => s + Number(x.volume24hUsd || 0), 0)
  const top = g.items[0]
  const list = () => (state.tokenSort === 'time' ? order.map((a) => g.items.find((x) => x.address === a)) : g.items)
  let open = state.openAll === id
  const row = (x) => `<label class="row${x.address === state.picked ? ' is-picked' : ''}">
      <span class="c-pick"><input type="radio" name="token" value="${esc(x.address)}" ${x.address === state.picked ? 'checked' : ''} aria-label="${esc(x.symbol)} ${short(x.address)}"></span>
      <span class="c-coin"><span class="c-meme">${pic(x, 36)}<span><b>${esc(x.symbol || x.name)}</b><small>${short(x.address)}</small></span></span><button class="cp" type="button" data-copy="${esc(x.address)}" title="${t.common.copyAddress}" aria-label="${t.common.copyAddress}"></button></span>
      <span class="num" data-label="${c.cols[1]}">${when(x.createdAt).replace(ago(x.createdAt), ago2(Date.now() - Date.parse(x.createdAt)))}</span>
      <span class="num" data-label="${c.cols[2]}">${usd(x.marketCapUsd)}</span>
      <span class="num" data-label="${c.cols[3]}">${usd(x.volume24hUsd)}</span>
      <span class="num" data-label="${c.cols[4]}">${x.graduated ? c.graduated : c.curve}</span>
      <span class="num" data-label="${c.cols[5]}">${order.indexOf(x.address) + 1}</span>
      <span class="num" data-label="${c.cols[6]}">${pct(part(x))}</span></label>`
  const rows = () => (open ? list() : list().slice(0, 15)).map(row).join('') + (!open && n > 15 ? `<button class="list__more" type="button" data-all>${c.all(num(n))}</button>` : '')
  const bar = g.items.filter((x) => part(x) >= .004).slice(0, 40).map((x, i) => `<i class="${i ? '' : 'is-lead'}" style="width:${(part(x) * 100).toFixed(2)}%" title="${esc(x.symbol)} ${short(x.address)} ${pct(part(x))}"></i>`).join('')
  const side = () => {
    const x = g.items.find((y) => y.address === state.picked)
    return `<h2 class="board__title">${c.sheet}</h2><p class="board__lead">${c.lead}</p>
      ${x ? `<div class="coin-head coin-head--small">${pic(x, 44)}<div><b>${esc(x.symbol || x.name)}</b><small>${short(x.address)}</small></div></div>
      ${facts([[c.picked.launched, when(x.createdAt)], [c.picked.first, c.rank(order.indexOf(x.address) + 1, num(g.count))], [c.picked.cap, c.rank(g.items.indexOf(x) + 1, num(g.count))]])}
      <a class="btn-main" ${go('/check/' + x.address)}>${c.main}</a>` : `<p class="board__note">${c.noPick}</p><button class="btn-main" type="button" disabled>${c.main}</button>`}`
  }
  if (!g.items.some((x) => x.address === state.picked)) state.picked = null
  return {
    title: g.name,
    html: `<section class="page">
      <div class="group__top"><div>
        <div class="title">${pic(top, 88)}<div><h1>${esc(g.name)}</h1><p>${g.count > 1 ? c.say(num(g.count)) : c.one}${g.count > n ? ' ' + c.part(n) : ''}</p></div></div>
        ${facts([[c.facts.mcap, usd(g.marketCapUsd)], [c.facts.lead, pct(g.leadShare)], [c.facts.volume, usd(volume)], [c.facts.count, num(g.count)]], true)}
        <div class="share" role="img" aria-label="${c.bar}">${bar}</div>
        ${g.count > 1 ? `<p class="share__say">${c.share(esc(top.symbol || top.name), short(top.address), pct(g.leadShare), num(g.count - 1))}</p>` : ''}</div>
        <aside class="group__side" id="side">${board(side())}</aside></div>
      <div class="bar"><h2>${c.h}</h2><div class="pick" role="group" aria-label="${c.sort}"><button type="button" data-sort="cap" aria-pressed="${state.tokenSort !== 'time'}">${c.byCap}</button><button type="button" data-sort="time" aria-pressed="${state.tokenSort === 'time'}">${c.byTime}</button></div></div>
      <div class="list list--table"><div class="list__head"><span></span><span>${c.cols[0]}</span>${c.cols.slice(1).map((x) => `<span class="num">${x}</span>`).join('')}</div><div id="rows">${rows()}</div></div>
    </section>`,
    mount(root) {
      const box = root.querySelector('#rows')
      root.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
        state.tokenSort = b.dataset.sort
        root.querySelectorAll('[data-sort]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
        box.innerHTML = rows()
      }))
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-copy]')
        if (b) { e.preventDefault(); copy(b.dataset.copy, t.common.addressCopied) }
        if (e.target.closest('[data-all]')) { open = true; state.openAll = id; box.innerHTML = rows() }
      })
      box.addEventListener('change', (e) => {
        if (e.target.name !== 'token') return
        state.picked = e.target.value
        box.querySelectorAll('.row').forEach((r) => r.classList.toggle('is-picked', r.querySelector('input')?.value === state.picked))
        root.querySelector('#side .board__face').innerHTML = side()
      })
    },
  }
}

export const missing = (text) => ({ title: '404', html: `<section class="page empty"><h1>${text}</h1><a class="btn-quiet" ${go('/')}>${t.lost.back}</a></section>` })
export const lostView = () => ({ title: '404', html: `<section class="page lost"><p class="lost__n">404</p><h1>${t.lost.h}</h1><p>${t.lost.p}</p><a class="btn-quiet" ${go('/')}>${t.lost.back}</a></section>` })

// ------------------------------------------------------------------ 合约核对
const KEYS = ['code', 'launch', 'permit', 'tax', 'names', 'website', 'proxy']
const LIGHT = { pass: 1, warn: .5, fail: 0, none: 0 }
// 数值栏只放短的：时间写成多久以前，哈希和地址缩写，完整内容在说明里
const brief = (v) => { const s = String(local(v)); return /^\d{4}-\d\d-\d\dT/.test(s) ? ago(s) : s.replace(/0x[\da-f]{40,}/gi, (x) => x.slice(0, 6) + '…' + x.slice(-4)) }
const said = (v) => esc(local(v)).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, (x) => stamp(x)).replace(/0x[\da-f]{40}(?![\da-f])/gi, (x) => `<code>${x.slice(0, 10)}…${x.slice(-8)}</code>`)

export function checkView(state, id, verifier) {
  const c = t.check
  if (!isAddress(id)) return missing(c.format)
  const d = api.checked(id)
  if (!d) {
    const known = [api.peek(api.urls.groups)?.items.flatMap((g) => [g.top, g.first]), ...(api.peek(api.urls.group(state.from || ''))?.items ? [api.peek(api.urls.group(state.from)).items] : [])].flat().find((x) => x && same(x.address, id))
    return {
      title: c.kicker,
      html: `<section class="page split"><div class="split__main">
        <div class="title">${known ? pic(known, 88) : '<i class="wait wait--pic wait--big"></i>'}<div><h1>${known ? esc(known.name) : c.kicker}</h1><p><code>${esc(short(id))}</code></p></div></div>
        <p class="verdict is-wait" role="status">${c.running}</p>
        <div class="list list--check">${KEYS.map((k, i) => `<div class="row is-reading" style="--i:${i}">${moon(.5)}<b>${c.items[k]}</b><span>${wait('90px')}</span><span class="c-say">${wait('85%')}</span></div>`).join('')}</div></div>
        <aside class="split__side">${board(`<h2 class="board__title">${t.receipts.sheet}</h2><p class="board__lead">${t.receipts.lead}</p><span class="btn-main is-wait">${t.receipts.verify}</span>`)}</aside></section>`,
      mount(root, again) { api.check(id).then(again, (e) => { root.innerHTML = `<section class="page empty"><h1>${c.kicker}</h1><p><code>${esc(id)}</code></p>${problem(e)}<button class="btn-quiet" type="button" data-again>${t.common.retry}</button></section>`; root.querySelector('[data-again]').onclick = again }) },
    }
  }
  const k = d.token || {}, p = d.peers, ok = d.items.filter((x) => x.state === 'pass').length
  const peer = (x, label) => `<a class="picked" ${go('/check/' + x.address)}>${pic(x, 44)}<span><b>${label}</b><small>${esc(x.symbol || x.name)} ${short(x.address)}</small></span><span class="num"><b>${usd(x.marketCapUsd)}</b><small>${ago(x.createdAt)}</small></span></a>`
  const peers = !p ? [] : !p.earliest && !p.largest && same(p.first.address, p.top.address) ? [[p.top, c.both]] : [!p.earliest && [p.first, c.earlier], !p.largest && [p.top, c.larger]].filter(Boolean)
  const link = (href, text) => `<a class="link" href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>`
  const supply = k.supply && k.decimals != null ? Number(k.supply) / 10 ** k.decimals : null
  return {
    title: `${k.name || c.kicker} ${short(d.address)}`,
    html: `<section class="page split"><div class="split__main">
      <div class="title">${pic({ ...k, address: d.address }, 88)}<div><h1>${esc(k.name) || c.kicker}</h1>
        <p><button class="copy" type="button" data-copy="${esc(d.address)}" title="${t.common.copyAddress}">${short(d.address)}</button>${p ? `<a ${go('/group/' + d.address)}>${p.count > 1 ? c.group(num(p.count)) : c.only}</a>` : ''}</p></div></div>
      <p class="verdict">${esc(local(d.headline))}</p>
      ${facts([[c.facts.mcap, usd(k.marketCapUsd)], [c.facts.launched, k.createdAt ? ago(k.createdAt) : ''], [c.facts.supply, amount(supply)], [c.facts.count, p ? num(p.count) : '']], true)}
      ${peers.length ? `<div class="peers">${peers.map(([x, s]) => peer(x, s)).join('')}</div>` : ''}
      <div class="bar bar--in"><div><h2>${c.h}</h2><p>${c.confirmed(ok, d.items.length)}</p></div>${moon(ok / d.items.length, 'moon--big')}</div>
      <div class="list list--check">${d.items.map((x) => `<div class="row is-${x.state}">${moon(LIGHT[x.state], x.state === 'none' ? 'moon--none' : '')}<span><b>${c.items[x.key]}</b><small>${c.states[x.state]}</small></span><span class="c-value">${esc(brief(x.value))}</span><span class="c-say">${said(x.detail)}</span></div>`).join('')}</div>
      <div class="dev"><p>${c.bound}</p><div class="dev__links">${k.createdAt ? link('https://vect.fun/app/token/' + d.address, c.vect) : ''}${link('https://www.oklink.com/x-layer/address/' + d.address, c.explorer)}${/^https:\/\//.test(k.website || '') ? link(k.website, c.site) : ''}</div></div>
      </div><aside class="split__side" id="side"></aside></section>`,
    mount(root, again) {
      root.querySelector('[data-copy]').addEventListener('click', (e) => copy(e.currentTarget.dataset.copy, t.common.addressCopied))
      verifier(root.querySelector('#side'), d.receipt.id, { again: () => { api.check(id, true).then(again, () => again()) } })
    },
  }
}
