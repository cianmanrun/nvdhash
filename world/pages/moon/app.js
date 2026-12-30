import { CHAPTERS, FADE, ROAD_VH, mid } from './chapters.js'
import { on } from './bus.js'
import { live, preview } from './app-data.js'
import { ROOT, el, btn, brand, link, number, short, copied, lang, language, reduce, t } from './app-dom.js'
import { connect, checker, launch } from './app-tools.js'
import { recent } from './app-receipts.js'
import { routes } from './app-pages.js'

const $ = id => document.getElementById(id)
const main = $('base'), header = $('top'), nav = $('moons'), road = $('road')
const stops = CHAPTERS.map((c,i) => i === 0 ? 0 : i === CHAPTERS.length - 1 ? 1 : mid(c))
const panels = [], rings = [], views = []
const clip = x => x < 0 ? 0 : x > 1 ? 1 : x
const ease = x => 1 - (1 - clip(x)) ** 3
const rotate = Array.from({length:361},(_,i) => 'rotate(' + (i / 2 - 180) + 'deg)')
let current = -1, shown = -1, last = -1, progress = -1, height = 0, trip = 0, target = -1
let stats, ca, address, menu, trigger, pageText, measurements, still = false
const move = (node,k,distance,unit) => {
  const tick = Math.round(k * 1000)
  if (node._tick === tick) return
  node._tick = tick
  node.style.transform = tick ? 'translate3d(0,' + tick * distance / 1000 + unit + ',0)' : 'none'
  if (unit === 'px') node.style.opacity = Math.max(.002,1 - Math.abs(tick) / 1000)
}
function motion(panel, u, out) {
  const k = out ? -1 : 1
  const fade = Math.round(ease(u) * 1000)
  if (panel.opacity !== fade) {
    panel.opacity = fade
    // 完全透明的层浏览器不会提前画，第一次出现时就要顿一下；0.002 看不见，但会先画好
    panel.box.style.opacity = Math.max(.002,fade / 1000)
  }
  for (let j = 0; j < panel.lines.length; j++) {
    const delay = Math.min(.16,j * .06)
    move(panel.lines[j],k * (1 - ease((u - delay) / (1 - delay))),105,'%')
  }
  move(panel.desc,k * (1 - ease((u - .2) / .8)),14,'px')
  const m = k * (1 - ease((u - .4) / .6))
  move(panel.module,m,14,'px')
  if (panel.extra) move(panel.extra,m,14,'px')
}
function dial(p,i) {
  if (current !== i) {
    if (current >= 0) rings[current].b.removeAttribute('aria-current')
    current = i
    rings[i].b.setAttribute('aria-current','step')
    progress = -1
  }
  const c = CHAPTERS[i], d = c.dwell
  const n = Math.round(720 * clip((p - d[0]) / (d[1] - d[0])))
  if (progress === n) return
  const r = rings[i], a = Math.min(n,360), b = Math.max(0,n - 360)
  if (r.a !== a) { r.a = a; r.right.style.transform = rotate[a] }
  if (r.z !== b) { r.z = b; r.left.style.transform = rotate[b] }
  progress = n
}
export function frame(p, info) {
  if (p === last || still || panels.length < 6) return
  last = p
  let i = 0
  while (i < 5 && p > (mid(CHAPTERS[i]) + mid(CHAPTERS[i + 1])) / 2) i++
  dial(p,i)
  const d = CHAPTERS[i].dwell, out = p > d[1]
  // 升空的完整区间留给场景，前后两站的淡出与淡入只在剩余区间里进行。
  const u = out ? 1 - (p - d[1]) / (i === 4 ? .8 - d[1] : FADE) :
    p < d[0] ? 1 - (d[0] - p) / (i === 5 ? d[0] - .95 : FADE) : 1
  const visible = u > 0 && (p < .8 || p > .95) && (!reduce.matches || u >= .5) ? i : -1
  if (shown !== visible) {
    if (shown !== -1) { panels[shown].host.inert = true; motion(panels[shown],0,p > mid(CHAPTERS[shown])) }
    if (visible !== -1) panels[visible].host.inert = false
    shown = visible
  }
  if (visible >= 0) motion(panels[i],reduce.matches ? 1 : u,out)
}
window.__ui = frame

function stop() {
  if (trip) cancelAnimationFrame(trip)
  trip = 0
  target = -1
}
function go(i, focus = false) {
  stop()
  closeMenu()
  i = Math.max(0,Math.min(5,i))
  const panel = panels[i], secs = .9 + .55 * Math.abs(i - current)
  const finish = now => {
    // 镜头会单独限速，滚动条到位时目标控件可能仍然 inert。
    if (!still && now - time < (secs + 8) * 1000 && (shown !== i || last < CHAPTERS[i].dwell[0] || last > CHAPTERS[i].dwell[1])) {
      trip = requestAnimationFrame(finish)
      return
    }
    trip = 0
    target = -1
    if (focus) panel.heading.focus({ preventScroll:true })
  }
  if (still) { panel.host.scrollIntoView(); finish(); return }
  const start = scrollY, end = height * stops[i], time = performance.now()
  target = i
  if (reduce.matches || Math.abs(end - start) < 1) {
    scrollTo(0,end)
    trip = requestAnimationFrame(finish)
    return
  }
  const next = now => {
    const x = clip((now - time) / (secs * 1000))
    const k = x < .5 ? 16 * x ** 5 : 1 - (-2 * x + 2) ** 5 / 2
    scrollTo(0,start + (end - start) * k)
    if (x < 1) trip = requestAnimationFrame(next)
    else finish(now)
  }
  trip = requestAnimationFrame(next)
}
for (const name of ['wheel','pointerdown','touchstart']) addEventListener(name,stop,{ passive:true })
addEventListener('keydown',e => {
  const from = target >= 0 ? target : current
  if (e.repeat && trip) { e.preventDefault(); return }
  stop()
  if (e.key === 'Escape' && menu?.classList.contains('open')) { closeMenu(); trigger.focus(); return }
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || $('sheet').open || still || e.target.closest('input,textarea,select,[role=tab]')) return
  if (e.key === ' ' && e.target.closest('button,summary,a')) return
  const dir = { ArrowRight:1,ArrowLeft:-1,ArrowDown:1,ArrowUp:-1,PageUp:-1,PageDown:1,' ':e.shiftKey ? -1 : 1 }[e.key]
  if (!dir && e.key !== 'Home' && e.key !== 'End') return
  e.preventDefault()
  if (!e.repeat) go(dir ? from + dir : e.key === 'Home' ? 0 : 5,true)
})
main.addEventListener('focusin',e => {
  if (still || !e.target.matches('button,a,input,summary')) return
  const i = +e.target.closest('.station')?.dataset.index
  if (Number.isInteger(i) && (last < CHAPTERS[i].dwell[0] || last > CHAPTERS[i].dwell[1])) go(i)
})

function closeMenu() {
  menu?.classList.remove('open')
  trigger?.setAttribute('aria-expanded','false')
  if (trigger) trigger.textContent = t.top.menu
}
function setCA(value) {
  address = value
  ca.hidden = !value
  if (!value) return
  const label = () => t.top.ca + ' ' + short(address)
  ca.title = address
  ca.textContent = label()
  copied(ca,() => address,t.top.copied,label)
}
function numbers(data) {
  stats = data
  const extra = panels[0].extra
  extra.hidden = !data || ['block','calls','receipts'].some(k => data[k] == null)
  if (!extra.hidden) {
    const values = extra.querySelectorAll('dd')
    ;['block','calls','receipts'].forEach((k,i) => {
      const s = number(data[k])
      if (s !== values[i].textContent) values[i].textContent = s
    })
  }
  if (data?.ca !== address) setCA(data?.ca)
}
function toggle() {
  const next = lang === 'en' ? 'zh' : 'en'
  language(next)
  try { localStorage.setItem('selora-lang',next) } catch {}
  const url = new URL(location.href)
  if (url.searchParams.has('lang')) { url.searchParams.set('lang',next); history.replaceState(history.state,'',url) }
  redraw()
  if (!$('sheet').open) (trigger.offsetWidth ? trigger : menu.lastChild).focus({preventScroll:true})
  pageText()
}
function topbar() {
  const c = t.top, avatar = el('img')
  avatar.src = ROOT + 'img/selora.png'
  avatar.alt = ''
  const home = btn(avatar,() => go(0,true),'brand')
  home.append(el('span','',brand))
  home.setAttribute('aria-label',brand)
  ca = btn('',null,'ca')
  setCA(address)
  menu = el('div','menu',link('/check',c.check),link('/receipts',c.receipts),link('/docs',c.docs),ca,btn(c.lang,toggle,'text'))
  menu.id = 'menu'
  menu.onclick = e => { if (e.target.closest('a')) closeMenu() }
  trigger = btn(c.menu,() => {
    if (menu.classList.contains('open')) closeMenu()
    else { menu.classList.add('open'); trigger.textContent = c.close; trigger.setAttribute('aria-expanded','true'); menu.firstChild.focus() }
  },'trigger')
  trigger.setAttribute('aria-controls','menu')
  trigger.setAttribute('aria-expanded','false')
  header.replaceChildren(home,menu,btn(c.connect,() => go(1,true),'btn'),trigger)
}
document.addEventListener('pointerdown',e => { if (!header.contains(e.target)) closeMenu() })
header.addEventListener('focusout',e => { if (e.relatedTarget && !header.contains(e.relatedTarget)) closeMenu() })
function dialButton(i) {
  const a = el('i'), b = el('i'), disc = el('i','phase phase-' + i)
  const icon = el('span','moon',disc,el('i','half right',a),el('i','half left',b))
  icon.setAttribute('aria-hidden','true')
  const button = btn(icon,() => go(i,true),'stop')
  button.append(el('span'))
  nav.append(button)
  rings.push({ b:button,right:a,left:b })
}
function station(c,i) {
  const host = el('section','station ' + (c.side || c.id)), box = el('div',c.side ? 'panel' : 'hero')
  host.dataset.index = i
  host.inert = true
  const heading = el(i === 0 ? 'h1' : 'h2'), desc = el('p','intro'), module = el('div',c.side ? 'module' : 'actions')
  heading.id = 'title-' + c.id
  heading.tabIndex = -1
  host.setAttribute('aria-labelledby',heading.id)
  box.append(heading,desc,module)
  host.append(box)
  const extra = i === 0 ? el('dl','stats') : i === 5 ? el('footer') : null
  if (extra) host.append(extra)
  if (views[i]) module.append(views[i].slot)
  main.append(host)
  panels.push({host,box,heading,desc,module,extra,lines:[]})
  dialButton(i)
}
function measure() {
  height = road.offsetHeight - innerHeight
  // 用字体实际换行的位置切分标题，测量只发生在字体、语言和窗口尺寸变化时。
  main.classList.add('measure')
  const range = document.createRange()
  const segment = lang === 'zh' && Intl.Segmenter ? new Intl.Segmenter('zh',{ granularity:'word' }) : null
  const narrow = innerWidth <= 760
  for (const p of panels) {
    const title = p.title
    let parts = title
    if (lang === 'zh' && p === panels[0] && narrow) parts = [title.join('')]
    if (lang === 'zh' && p === panels[2] && title[0].length === 14) parts = [title[0].slice(0,8),title[0].slice(8)]
    p.heading.replaceChildren(...parts.map(s => {
      if (!segment) return el('span','line',s)
      return el('span','line',...Array.from(segment.segment(s),v => el('span','word',v.segment)))
    }))
  }
  for (const p of panels) {
    const lines = []
    for (const row of p.heading.children) {
      const node = row.firstChild, text = row.textContent
      let start = 0, top = -1
      if (segment) {
        let line = ''
        for (const part of row.children) {
          const y = part.getBoundingClientRect().top
          if (top !== -1 && y > top + 12) { lines.push(line.trim()); line = '' }
          line += part.textContent
          top = y
        }
        lines.push(line.trim())
        continue
      }
      for (let i = 0; i < text.length; i++) {
        if (text[i] === ' ') continue
        range.setStart(node,i)
        range.setEnd(node,i + 1)
        const y = range.getBoundingClientRect().top
        if (top !== -1 && y > top + 12) { lines.push(text.slice(start,i).trim()); start = i }
        top = y
      }
      lines.push(text.slice(start).trim())
    }
    p.lines = lines.map(s => el('span','',s))
  }
  for (const p of panels) p.heading.replaceChildren(...p.lines.map(s => el('span','line',s)))
  main.classList.remove('measure')
  const p = Math.max(0,last)
  last = -1
  frame(p)
}
function resize() {
  cancelAnimationFrame(measurements)
  measurements = requestAnimationFrame(measure)
}
function redraw() {
  topbar()
  panels.forEach((p,i) => {
    const c = i === 0 ? t.hero : i === 5 ? t.end : t[CHAPTERS[i].id]
    const label = t.nav[CHAPTERS[i].id]
    p.heading.setAttribute('aria-label',Array.isArray(c.h) ? c.h.join(lang === 'en' ? ' ' : '') : c.h)
    rings[i].b.lastChild.textContent = label
    rings[i].b.setAttribute('aria-label',label)
    p.title = Array.isArray(c.h) ? c.h : [c.h]
    p.desc.textContent = c.p
    if (!views[i]) {
      p.module.replaceChildren(btn(c.main,() => go(1,true),'btn primary'),i === 0 ?
        btn(c.side,() => go(2,true),'btn') : link('/docs',c.side,'btn'))
    } else if (last >= 0) views[i].draw()
    if (i === 0) p.extra.replaceChildren(...Object.values(t.stats).map(s => el('div','',el('dt','',s),el('dd'))))
    if (i === 5) p.extra.replaceChildren(el('span','',t.foot.independent),
      link('https://x.com/OnSelora',t.foot.x),link('https://vect.fun/app',t.foot.vect),link('/docs',t.foot.docs),link('/receipts',t.foot.receipts))
  })
  numbers(stats)
  measure()
}
function fallback() {
  if (still) return
  still = true
  stop()
  document.body.classList.add('still')
  for (const p of panels) {
    p.host.inert = false
    motion(p,1,false)
  }
}
async function start() {
  const demo = preview && (await preview).demo
  views.push(null,connect(demo?.tab),checker(false,demo?.address,'check' === demo?.group),recent(demo?.verify),launch(demo?.launch),null)
  road.style.height = ROAD_VH + 'vh'
  CHAPTERS.forEach(station)
  redraw()
  panels.forEach((p,i) => { if (i !== shown) motion(p,0,false) })
  on('status',numbers)
  live()
  pageText = routes(toggle,views[2].report,stop,demo)
  if (demo?.index && location.pathname === ROOT) scrollTo(0,height * stops[demo.index])
  addEventListener('resize',resize)
  document.fonts.ready.then(measure)
  const observer = new MutationObserver(() => {
    if (document.body.classList.contains('still')) fallback()
  })
  observer.observe(document.body,{attributes:true,attributeFilter:['class']})
  $('c').addEventListener('webglcontextlost',fallback,{once:true})
  if (!window.WebGL2RenderingContext || document.body.classList.contains('still')) fallback()
}
start()
