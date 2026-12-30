import { emit } from './bus.js'
import { COPY } from './copy.js'
import * as api from './app-data.js'
import { ROOT, ORIGIN, el, btn, link, liveBox, field, copy, failure, notice, reduce, showResult, local, lang, stamp, t } from './app-dom.js'

const endpoint = ORIGIN + '/mcp'
const tabs = ['claude','code','chatgpt','cursor'], logos = ['claude-spark-clay','claude-spark-clay','chatgpt-logo-white','cursor-cube-2d-dark']
export function connect(active = 'claude') {
  const slot = el('div','connection')
  function draw() {
    const c = t.connect, bar = el('div','tabs'), pane = el('div','config')
    bar.role = 'tablist'
    bar.setAttribute('aria-label', c.endpoint)
    pane.id = 'instructions'
    pane.role = 'tabpanel'
    pane.setAttribute('aria-labelledby', 'tab-' + active)
    const select = id => {
      active = id
      draw()
      slot.querySelector('[aria-selected=true]').focus({ preventScroll: true })
    }
    tabs.forEach((id,i) => {
      const icon = el('img')
      icon.src = ROOT + 'logos/' + logos[i] + '.svg'
      icon.alt = ''
      const b = btn(icon, () => select(id), 'tab')
      b.append(c.tabs[id])
      b.id = 'tab-' + id
      b.role = 'tab'
      b.setAttribute('aria-controls', pane.id)
      b.setAttribute('aria-selected', id === active)
      b.tabIndex = id === active ? 0 : -1
      b.onkeydown = e => {
        const next = { ArrowLeft: (i + 3) % 4, ArrowRight: (i + 1) % 4, Home: 0, End: 3 }[e.key]
        if (next == null) return
        e.stopPropagation()
        e.preventDefault()
        select(tabs[next])
      }
      bar.append(b)
    })
    const value = active === 'code' ? 'claude mcp add --transport http selora ' + endpoint :
      active === 'cursor' ? JSON.stringify({ mcpServers: { selora: { url: endpoint } } }) : endpoint
    const steps = el('ol','steps',...c.steps[active].map(s => el('li','',s)))
    const code = el('code','endpoint',value)
    code.setAttribute('aria-label',c.endpoint)
    pane.append(el('div','copyline',code,copy(value === endpoint ? c.copy : c.copyConfig, () => value,'btn primary')),steps)
    slot.replaceChildren(bar,pane)
  }
  draw()
  return { slot, draw }
}

function tokenImage(token) {
  const img = el('img','coin')
  img.alt = ''
  img.loading = 'lazy'
  if (/^https:\/\/(cdn\.vect\.fun|vect\.fun\/api\/v1\/curve\/images)\//i.test(token.image) || api.preview && token.image?.startsWith('/img/')) {
    img.src = token.image
    img.onerror = () => { img.hidden = true }
  } else img.hidden = true
  return img
}
const price = n => n == null || n === '' ? '—' : Number(n).toLocaleString(lang, { style:'currency', currency:'USD', maximumFractionDigits: n >= 1000 ? 0 : 2 })
export const coin = token => el('div','currency',tokenImage(token),el('span','',token.name,' ',el('span','quiet',token.symbol)),el('span','cap',price(token.marketCapUsd)))

// 数值栏只放短的：时间写成本地时间，哈希缩写，完整内容在展开的说明里
const plain = v => { const s = String(local(v)); return /^\d{4}-\d\d-\d\dT/.test(s) ? stamp(s) : s.replace(/0x[\da-f]{40,}/gi,x => x.slice(0,8) + '…' + x.slice(-6)) }

export function checker(full = false, initial = '', demo = null, report = null) {
  let value = initial, data = report, state = data ? 'done' : 'empty', example, req, count = data ? 7 : 0, timer
  const slot = el('div','checker'), output = liveBox('outcome'), opened = new Set()
  let fieldBox, input, run, sample
  function rows() {
    const c = t.check, list = el('div','tests')
    data.items.forEach((item,i) => {
      const row = el('details','test ' + item.state)
      row.open = full || opened.has(item.key)
      const figure = el('span','mark',{ pass:'■',warn:'□',fail:'×',none:'―' }[item.state])
      figure.role = 'img'
      figure.setAttribute('aria-label',c.states?.[item.state] || item.state)
      const summary = el('summary','',figure,el('span','',c.items[item.key]),el('span','value',plain(item.value)))
      row.append(summary, el('p','detail',local(item.detail)))
      if (item.key === 'names' && data.peers) {
        const { earliest,largest,first,top } = data.peers
        const seen = new Set([data.address.toLowerCase()])
        for (const peer of [!earliest && first,!largest && top]) {
          const a = peer?.address
          if (!api.addressOK(a) || seen.has(a.toLowerCase())) continue
          seen.add(a.toLowerCase())
          const jump = link('/check/' + a,el('code','',a + ' ↗'),'peer')
          const when = Number.isFinite(Date.parse(peer.createdAt)) ? stamp(peer.createdAt) : ''
          jump.append(el('span','quiet',[peer.name,peer.symbol,when,price(peer.marketCapUsd)].filter(Boolean).join(' · ')))
          row.append(jump)
        }
      }
      row.ontoggle = () => row.open ? opened.add(item.key) : opened.delete(item.key)
      row.classList.toggle('pending',i >= count)
      list.append(row)
    })
    return list
  }
  function render() {
    clearTimeout(timer)
    const c = t.check, busy = state === 'loading', done = state === 'done'
    input.readOnly = busy
    sample.hidden = !example || !!value.trim() || busy
    run.disabled = busy
    run.textContent = busy ? c.running : c.run
    input.setAttribute('aria-invalid', state === 'format')
    fieldBox.hidden = done && !full
    output.replaceChildren()
    if (done) {
      const verdict = el(full ? 'h2' : 'h3','verdict ' + data.verdict, local(data.headline) || c.verdict[data.verdict])
      const list = rows(), actions = el('div','report-links')
      if (full) {
        if (data.token?.name) output.append(coin(data.token))
        output.append(el('code','address',data.address))
        if (data.receipt?.id) actions.append(link('/receipts/' + data.receipt.id, t.receipts.fields.id + ' ' + data.receipt.id + ' ↗'))
      } else {
        const again = btn(c.again, () => {
          value = input.value = ''
          data = null
          state = 'empty'
          render()
          input.focus()
        }, 'text')
        actions.append(link('/check/' + data.address,c.open + ' ↗'),again)
      }
      output.append(verdict,list,actions)
      const reveal = () => {
        if (count >= list.children.length) { actions.classList.remove('pending'); return }
        list.children[count++].classList.remove('pending')
        timer = setTimeout(reveal,80)
      }
      actions.classList.toggle('pending',count < list.children.length)
      if (count < list.children.length) timer = setTimeout(reveal,80)
    } else if (busy) {
      output.append(el('div','skeleton'))
    } else if (state !== 'empty') output.append(notice(state, state === 'format' ? c.errors.format : state === 'error' ? c.errors.offline : state === 'limit' ? c.errors.limit : null))
  }
  async function submit() {
    value = input.value.trim()
    input.value = value
    if (!api.addressOK(value)) { state = 'format'; render(); input.focus(); return }
    if (state === 'loading') return
    state = 'loading'
    data = null
    opened.clear()
    render()
    req = new AbortController()
    emit('check:start',{ address:value })
    try {
      const result = await api.check(value,req.signal)
      if (req.signal.aborted) return
      if (!api.addressOK(result.address) || !Object.hasOwn(t.check.verdict,result.verdict) || result.items?.length !== 7) throw new Error()
      data = result
      count = reduce.matches || demo ? 7 : 0
      state = 'done'
      render()
      if (!full) showResult(output)
      const p = data.peers
      // 官网没有说法时，扫描环按同名排名亮：最早又最大亮白，两样都不是亮红
      emit('check:done',{ verdict:data.verdict !== 'unverified' || !p ? data.verdict : p.earliest && p.largest ? 'match' : p.earliest || p.largest ? 'unverified' : 'mismatch' })
    } catch (e) {
      if (req.signal.aborted) return
      state = failure(e)
      render()
    }
  }
  function draw() {
    const c = t.check, f = field(c.label,value,'mono',c.placeholder)
    input = f.input
    input.oninput = () => {
      value = input.value
      if (state === 'done') data = null
      state = 'empty'
      render()
    }
    sample = btn(c.sample, () => { value = input.value = example; render(); input.focus() },'text')
    input.id = full ? 'report-address' : 'station-address'
    f.wrap.htmlFor = input.id
    const meta = el('div','address-label',f.wrap,sample)
    const group = el('div','address-field',meta,input)
    run = el('button','btn primary',c.run)
    fieldBox = el('form','check-form',group,run)
    fieldBox.onsubmit = e => {
      e.preventDefault()
      if (full && api.addressOK(input.value.trim()) && location.pathname !== '/check/' + input.value.trim()) {
        linkTo('/check/' + input.value.trim())
      } else submit()
    }
    slot.replaceChildren(fieldBox,output)
    render()
  }
  function linkTo(path) { slot.dispatchEvent(new CustomEvent('navigate',{ bubbles:true,detail:path })) }
  draw()
  api.tools().then(items => {
    const a = items.find(x => x.name === 'check_contract')?.example?.address
    if (api.addressOK(a)) { example = a; sample.hidden = !!value.trim() || state === 'loading' }
  }).catch(() => {})
  if (initial && !report) submit()
  return { slot, draw, report: () => data, close() { req?.abort(); clearTimeout(timer) } }
}

// 两种正文共用示例里的名字与符号，替换时保留各自的语序和标点。
const [, seed, ticker] = COPY.en.launch.said.match(/called (.+?), symbol (.+?),/)
export function launch(demo) {
  let name = seed, symbol = ticker, state = 'empty', result, req
  const slot = el('div','draft')
  const phrase = () => t.launch.said.split(seed).map(x => x.split(ticker).join(symbol)).join(name)
  let a,b,quote,run,out,flow,cp
  function render() {
    const c = t.launch, busy = state === 'loading'
    quote.textContent = phrase()
    cp.disabled = !name || !symbol
    run.textContent = busy ? c.running : c.run
    run.disabled = busy
    out.replaceChildren()
    if (state === 'done') {
      const { clear, exact, similar } = result
      const head = el('h3','verdict',clear ? c.clear : c.taken(exact.length))
      out.append(head,...exact.slice(0,4).map(x => link('/check/' + x.address,coin(x),'row')))
      if (similar.length) out.append(el('h3','quiet',c.similar),...similar.slice(0,3).map(x => link('/check/' + x.address,coin(x),'row')))
    } else if (busy) out.append(el('div','skeleton'))
    else if (state !== 'empty') out.append(notice(state,state === 'format' ? c.errors.empty : state === 'error' ? c.errors.offline : null))
    flow.replaceChildren(...c.flow.map((v,i) => el('li',i === 0 && name && symbol || i === 1 && state === 'done' ? 'complete' : i === 1 && busy ? 'busy' : '',v)))
  }
  async function search() {
    if (!name || !symbol) { state = 'format'; render(); return }
    if (state === 'loading') return
    const ctrl = req = new AbortController()
    state = 'loading'
    render()
    try {
      const data = await api.names(name,symbol,ctrl.signal)
      if (ctrl.signal.aborted) return
      result = data
      state = 'done'
      render()
      showResult(out)
      emit('launch:draft',{ name,symbol,clear:result.clear })
    } catch (e) {
      if (!ctrl.signal.aborted) { state = failure(e); render() }
    }
  }
  function draw() {
    const c = t.launch
    a = field(c.name,name)
    b = field(c.symbol,symbol)
    a.input.oninput = b.input.oninput = () => {
      req?.abort()
      name = a.input.value.trim()
      symbol = b.input.value.trim()
      state = 'empty'
      render()
    }
    run = el('button','btn primary')
    cp = copy(c.copyPrompt, phrase,'text')
    quote = el('q')
    out = liveBox('matches')
    flow = el('ol','flow')
    const form = el('form','launch-form',a.wrap,b.wrap,run)
    form.onsubmit = e => { e.preventDefault(); search() }
    slot.replaceChildren(quote,form,out,flow,cp)
    render()
  }
  if (demo === 'format') name = ''
  draw()
  if (demo && demo !== 'empty') search()
  return { slot, draw }
}
