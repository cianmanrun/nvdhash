import { emit } from './bus.js'
import { docs, tools, busiest, preview } from './app-data.js'
import { checker, coin } from './app-tools.js'
import { ledger, detail } from './app-receipts.js'
import { SNAP, ORIGIN, el, btn, link, t, local, lang, reduce, table, notice, failure, number } from './app-dom.js'

const sheet = document.getElementById('sheet'), scroller = document.getElementById('paper'), top = document.getElementById('toolbar')
const text = s => String(s ?? '').replaceAll('SITE_ORIGIN',ORIGIN)
function toolBlock() {
  const slot = el('div','catalog',notice('loading'))
  tools().then(data => {
    if (!slot.isConnected) return
    slot.replaceChildren()
    if (!data.length) slot.append(el('p','quiet', '0 ' + t.tools.h))
    for (const item of data) {
      const { properties = {}, required = [] } = item.input || {}
      const params = Object.entries(properties).map(([k,v]) => [
        el('code','',k),v.type || v.anyOf?.map(a => a.type).join(' | ') || '—',
        required.includes(k) ? '✓' : '—', local(v.description) || '—'
      ])
      const example = local(item.example)
      const section = el('section','tool',el('h3','',local(item.title)),
        el('div','meta',el('code','',item.name),number(item.calls) + ' ' + t.tools.calls),
        el('p','',local(item.summary)))
      if (params.length) section.append(table(t.tools.params || ['properties','type','required','description'],params).tab)
      if (example) section.append(el('h4','',t.tools.example),el('p','',typeof example === 'string' ? example : JSON.stringify(example)))
      slot.append(section)
    }
  }).catch(e => slot.replaceChildren(notice(failure(e))))
  return slot
}
function block(b) {
  switch (b.type) {
    case 'code': return el('pre','',el('code','language-' + b.lang,text(b.text)))
    case 'list': return el('ul','',...b.items.map(x => el('li','',text(x))))
    case 'facts': return el('dl','facts',...b.items.map(x => el('div','',el('dt','',x.label),el('dd','',x.n))))
    case 'table': return table(b.head,b.rows.map(row => row.map(s => /^0x[\da-f]{40,}$/i.test(s) ? el('code','',s) : text(s)))).tab
    case 'tools': return toolBlock()
    default: return el('p','',text(b.text))
  }
}
function documentation() {
  const slot = el('div','manual',notice('loading'))
  let generation = 0, active = 0, sections, links, raf
  const highlight = () => {
    raf = 0
    if (!sections) return
    const y = scroller.getBoundingClientRect().top + 48
    let i = sections.length - 1
    if (scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) {
      while (i > 0 && sections[i].getBoundingClientRect().top > y) i--
    }
    if (active === i && links[i]?.hasAttribute('aria-current')) return
    links[active]?.removeAttribute('aria-current')
    active = i
    links[i]?.setAttribute('aria-current','location')
    const b = links[i], nav = b?.parentNode
    if (nav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = b.offsetLeft - nav.offsetLeft
  }
  const scroll = () => { if (!raf) raf = requestAnimationFrame(highlight) }
  scroller.addEventListener('scroll',scroll)
  async function draw() {
    const n = ++generation
    try {
      const data = await docs(lang)
      if (n !== generation) return
      const toc = el('nav','toc'), article = el('article','chapters',el('h1','',data.title || t.top.docs))
      toc.setAttribute('aria-label',t.top.docs)
      sections = []
      links = []
      for (const {id,h,blocks} of data.sections) {
        const section = el('section','section',el('h2','',h),...blocks.map(block))
        section.id = id
        section.tabIndex = -1
        const b = btn(h,() => {
          section.scrollIntoView({ block:'start',behavior: reduce.matches ? 'instant' : 'smooth' })
          section.focus({preventScroll:true})
        },'toc-item')
        article.append(section)
        toc.append(b)
        sections.push(section)
        links.push(b)
      }
      slot.replaceChildren(toc,article)
      scroll()
    } catch (e) { if (generation === n) slot.replaceChildren(notice(failure(e))) }
  }
  draw()
  return {slot,draw,close() { generation++; scroller.removeEventListener('scroll',scroll); cancelAnimationFrame(raf) }}
}

function report(address, existing) {
  const slot = el('article','report')
  const form = checker(true,address,null,existing?.address === address ? existing : null)
  const list = el('section','busiest')
  let hot = []
  function top() {
    list.hidden = !!address || !hot.length
    list.replaceChildren(el('h2','',t.check.top),...hot.map(x => link('/check/' + x.address,coin(x),'')))
  }
  function draw() {
    form.draw()
    top()
    slot.replaceChildren(el('h1','',t.check.h),el('p','intro',t.check.p),form.slot,list)
  }
  // 没填地址时给出成交最多的币，点一下就能核对
  if (!address) busiest().then(x => { hot = x; top() }).catch(() => {})
  draw()
  return { slot,draw,close:form.close }
}

export function routes(toggle, getReport, stop, demo) {
  let page, motion, home, returnTo, frozen = false
  history.scrollRestoration = 'manual'
  const base = () => (SNAP ? new URLSearchParams(location.search).get('page') || '/' : location.pathname).replace(/\/+$/,'') || '/'
  const destination = path => {
    const q = new URLSearchParams(location.search)
    for (const k of ['state','p','t']) q.delete(k)
    if (SNAP) { path === '/' ? q.delete('page') : q.set('page',path); path = location.pathname }
    return path + (q.size ? '?' + q : '')
  }
  const freeze = open => {
    if (frozen !== open || !open) { frozen = open; emit('sheet',{open}) }
  }
  function slide(open) {
    motion?.cancel()
    const finish = () => {
      if (open) freeze(true)
      else {
        sheet.close()
        document.documentElement.classList.remove('covered')
        returnTo?.focus({preventScroll:true})
      }
      motion = null
    }
    if (!open) freeze(false)
    if (reduce.matches) return finish()
    motion = sheet.animate([{transform:'translate3d(0,100%,0)'},{transform:'translate3d(0,0,0)'}],
      { duration:420,easing:'cubic-bezier(.2,.8,.2,1)',direction:open ? 'normal' : 'reverse' })
    motion.onfinish = finish
  }
  function bar() {
    const back = btn('←  ' + t.sheet.back, close,'text')
    const exit = btn('×',close,'exit')
    exit.setAttribute('aria-label',t.top.close)
    top.replaceChildren(back,btn(t.top.lang,toggle,'text'),exit)
    sheet.setAttribute('aria-label',t.top[base().split('/')[1]] || t.sheet.notFound)
    document.title = sheet.getAttribute('aria-label') + ' · ' + t.title
  }
  function show(first = false) {
    stop()
    page?.close?.()
    const path = base()
    if (path === '/') {
      page = null
      document.title = t.title
      if (sheet.open) slide(false)
      return
    }
    const opening = !page
    if (opening) returnTo = document.activeElement
    const [,id,key = '',extra] = path.split('/')
    const state = first && preview ? demo?.verify : null
    page = null
    if (!extra && id === 'check') page = report(key,first ? null : getReport())
    if (!extra && id === 'receipts') page = key ? detail(key,state) : ledger()
    if (!key && id === 'docs') page = documentation()
    if (!page) {
      const slot = el('div')
      const draw = () => slot.replaceChildren(el('h1','',t.sheet.notFound))
      draw()
      page = { slot,draw }
    }
    bar()
    scroller.replaceChildren(page.slot)
    if (!sheet.open) {
      document.documentElement.classList.add('covered')
      sheet.showModal()
    }
    scroller.scrollTop = 0
    scroller.focus({preventScroll:true})
    if (opening) slide(true)
  }
  function go(path) {
    const from = base() === '/' ? 0 : history.state?.depth || 0
    if (base() === '/') home = destination('/')
    history.pushState({depth:from + 1},'',destination(path))
    show()
  }
  function close() {
    if (history.state?.depth) history.go(-history.state.depth)
    else { history.replaceState(null,'',home || destination('/')); show() }
  }
  sheet.oncancel = e => { e.preventDefault(); close() }
  document.addEventListener('navigate',e => go(e.detail))
  document.addEventListener('click',e => {
    const a = e.target.closest('a')
    if (!a || a.origin !== location.origin || a.target || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    go(a.pathname)
  })
  addEventListener('popstate',() => show())
  if (base() !== '/') show(true)
  return () => {
    if (!page) return
    const y = scroller.scrollTop
    bar()
    page.draw()
    scroller.scrollTop = y
    top.children[1].focus({ preventScroll:true })
  }
}
