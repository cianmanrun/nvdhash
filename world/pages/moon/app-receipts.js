import * as api from './app-data.js'
import { on, emit } from './bus.js'
import { t, el, btn, link, liveBox, table, short, stamp, age, number, failure, notice, showResult } from './app-dom.js'

function verifier(id, record) {
  const slot = el('div','verify'), out = liveBox('proof')
  let state = 'empty', result, ctrl, run, change
  async function submit(altered) {
    if (state === 'loading') return
    const req = ctrl = new AbortController()
    state = 'loading'
    render()
    emit('verify:start',{id})
    try {
      record ||= await api.receipt(id,req.signal)
      if (req.signal.aborted) return
      if (record.receipt.id !== id) throw new Error()
      result = await api.verify(record,altered,req.signal)
      if (req.signal.aborted) return
      state = 'done'
      emit('verify:done',{id,ok:result.ok})
    } catch (e) {
      if (req.signal.aborted) return
      state = failure(e)
      emit('verify:done',{id,ok:false})
    }
    render()
    showResult(out)
  }
  function render() {
    const c = t.receipts, busy = state === 'loading'
    run.disabled = change.disabled = busy
    run.textContent = busy ? c.verifying : c.verify
    out.replaceChildren()
    if (state === 'done') {
      const { ok, ms, value } = result
      const time = new Intl.NumberFormat(document.documentElement.lang,{style:'unit',unit:'millisecond'}).format(ms)
      out.append(el('strong',ok ? '' : 'error',ok ? c.valid : c.invalid), ' · ' + time)
      if (value) out.append(el('div','quiet',c.gas,' ',el('code','',value.replace(/^0x0+(\d)$/,'0x…$1'))))
    } else if (!busy && state !== 'empty') out.append(notice(state, state === 'error' ? c.failed : null))
  }
  function draw() {
    run = btn(t.receipts.verify,() => submit(false),'btn primary')
    change = btn(t.receipts.tamper,() => submit(true),'text')
    slot.replaceChildren(el('div','verify-buttons',run,change),out)
    render()
  }
  draw()
  return { slot, draw, submit, close: () => ctrl?.abort() }
}

export function recent(demo) {
  let rows = [], state = 'loading', selected, verify, list
  const slot = el('div','recent'), items = new Map()
  function select(id) {
    verify?.close()
    selected = id
    verify = verifier(id)
    for (const [k,b] of items) b.setAttribute('aria-pressed',k === id)
    slot.replaceChildren(list,verify.slot,link('/receipts',t.receipts.all + ' ↗'))
  }
  function fill() {
    if (state !== 'done') { list.replaceChildren(notice(state)); return }
    if (!items.size) list.replaceChildren()
    const ids = new Set(rows.map(r => r.id))
    for (const [id,b] of items) if (!ids.has(id)) { b.remove(); items.delete(id) }
    rows.forEach((r,i) => {
      if (items.has(r.id)) return
      const time = el('time','',age(r.time))
      time.dateTime = r.time
      time.title = stamp(r.time)
      const b = btn(el('span','',r.tool),() => select(r.id),'record')
      b.append(time,el('code','',short(r.digest)))
      b.setAttribute('aria-pressed',selected === r.id)
      b.title = r.id
      list.insertBefore(b,list.children[i] || null)
      items.set(r.id,b)
    })
    if (selected && !ids.has(selected)) {
      if (verify.slot.contains(document.activeElement)) return
      select(rows[0].id)
    }
  }
  function draw() {
    list = el('div','records')
    items.clear()
    verify?.draw()
    fill()
    slot.replaceChildren(list,...verify ? [verify.slot] : [],link('/receipts',t.receipts.all + ' ↗'))
  }
  function merge(incoming) {
    rows = [...new Map([...incoming,...rows].map(r => [r.id,r])).values()].sort((a,b) => +b.id.slice(2) - +a.id.slice(2)).slice(0,6)
    state = rows.length ? 'done' : 'empty'
    fill()
    if (!selected && rows.length) select(rows[0].id)
  }
  draw()
  api.receipts(6).then(data => {
    merge(data.items)
    if (demo && verify) verify.submit(demo === 'invalid')
  }).catch(e => { if (!rows.length) { state = failure(e); fill() } })
  on('receipt', r => { if (r.digest) merge([r]) })
  setInterval(() => {
    if (!slot.closest('[inert]') && !document.hidden) for (const b of items.values()) {
      const time = b.querySelector('time')
      time.textContent = age(time.dateTime)
    }
  },15000)
  return { slot, draw }
}

export function ledger() {
  const slot = el('div','ledger')
  let filter = '', rows = [], next, req, state, view, status, io, select, catalog = [], closed = false
  function options() {
    const all = [...new Set([...catalog,...rows.map(x => x.tool),filter].filter(Boolean))].sort()
    select.replaceChildren(new Option(t.receipts.all,''),...all.map(s => new Option(s,s)))
    select.value = filter
  }
  function append(r) {
    const a = link('/receipts/' + r.id,r.id)
    view.add([a,r.tool,stamp(r.time),number(r.block),el('code','',short(r.digest))])
    const tr = view.body.lastChild
    tr.onclick = e => { if (!e.target.closest('a') && !getSelection()?.toString()) a.click() }
  }
  function more() {
    io?.disconnect()
    status.replaceChildren()
    if (state !== 'done') status.append(notice(state))
    if (next && state === 'done') {
      io = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting && state === 'done' && next && !closed) fetchRows()
      }, {rootMargin:'300px'})
      io.observe(status)
    }
  }
  async function fetchRows() {
    const ctrl = req = new AbortController()
    state = 'loading'
    more()
    try {
      const page = await api.receipts(20,next,filter,ctrl.signal)
      if (ctrl.signal.aborted) return
      next = page.next === next ? null : page.next
      for (const row of page.items) { rows.push(row); append(row) }
      state = rows.length ? 'done' : 'empty'
      options()
    } catch (e) {
      if (ctrl.signal.aborted) return
      state = failure(e)
    }
    more()
  }
  function draw() {
    const c = t.receipts, f = c.fields
    select = el('select')
    select.setAttribute('aria-label',f.tool)
    options()
    select.onchange = () => {
      req?.abort()
      filter = select.value
      rows = []
      next = null
      view.body.replaceChildren()
      fetchRows()
    }
    view = table([f.id,f.tool,f.time,f.block,f.digest],[])
    rows.forEach(append)
    status = liveBox('more')
    slot.replaceChildren(el('div','sheet-title',el('h1','',c.all),select),view.tab,status)
    if (state) more()
  }
  draw()
  api.tools().then(data => { catalog = data.map(o => o.name); options() }).catch(() => {})
  fetchRows()
  return { slot, draw, close() { closed = true; req?.abort(); io?.disconnect() } }
}

export function detail(id, demo) {
  const slot = el('article','receipt'), ctrl = new AbortController()
  let state = 'loading', data, verify
  function draw() {
    const c = t.receipts, f = c.fields
    const title = el('h1','',f.id + ' ' + id)
    slot.replaceChildren(link('/receipts','← ' + c.all),title)
    if (!data) { slot.append(notice(state)); return }
    const dl = el('dl','fields')
    const { receipt, digest, signature, publicKey } = data
    for (const [key,value] of Object.entries({ ...receipt,digest })) {
      const v = key === 'block' ? number(value) : key === 'time' ? el('time','',value) :
        ['input','output','prev','digest'].includes(key) ? el('code','', value) : value
      dl.append(el('dt','',f[key] || key),el('dd','',v))
    }
    slot.append(dl)
    for (const [k,v] of [[f.signature,signature],[f.key,publicKey]]) {
      const hint = (v.length - 2) / 2 + ' ' + c.bytes
      const d = el('details','bytes',el('summary','',k,el('span','quiet',hint)),el('code','',v))
      slot.append(d)
    }
    verify.draw()
    slot.append(verify.slot)
  }
  draw()
  if (api.receiptOK(id)) api.receipt(id,ctrl.signal).then(r => {
    if (ctrl.signal.aborted) return
    if (r.receipt.id !== id) throw new Error()
    data = r
    verify = verifier(id,data)
    draw()
    if (demo) verify.submit(demo === 'invalid')
  }).catch(e => { if (!ctrl.signal.aborted) { state = failure(e); draw() } })
  else { state = '404'; draw() }
  return { slot,draw,close() { ctrl.abort(); verify?.close() } }
}
