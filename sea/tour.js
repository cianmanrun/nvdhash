// The scroll position is the source of truth for both the chapter controls
// and the camera. Each chapter may grow independently as text wraps.
export function mountOcean(root) {
  const ctrl = new AbortController()
  const { signal } = ctrl
  const q = s => root.querySelector(s)
  const ocean = q('.ocean'), canvas = q('canvas'), rail = q('.voyage-rail')
  const chapters = [...root.querySelectorAll('.landing,.chapter')]
  const stops = [0, .2, .4, .6, .79, 1]
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  let anchors, p = 0, last = -1, raf = 0, footerTop = Infinity, fallback = true

  const step = chapters.map((el, i) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.setAttribute('aria-label', el.querySelector('h1,h2').textContent)
    btn.onclick = () => {
      stop()
      window.scrollTo({ top: anchors[i], behavior: calm ? 'instant' : 'smooth' })
    }
    rail.append(btn)
    return btn
  })
  const play = document.createElement('button')
  play.className = 'glide'
  play.type = 'button'
  rail.append(play)
  function stop() {
    cancelAnimationFrame(raf)
    raf = 0
    play.setAttribute('aria-label', 'Play tour')
    play.setAttribute('aria-pressed', 'false')
  }
  stop()
  play.onclick = () => {
    if (raf) return stop()
    if (scrollY >= anchors.at(-1) - 2) scrollTo(0, 0)
    play.setAttribute('aria-label', 'Pause tour')
    play.setAttribute('aria-pressed', 'true')
    let y = scrollY, t = performance.now()
    function advance(now) {
      y += Math.min(65, now-t) * anchors.at(-1) / 54000
      t = now
      scrollTo(0, Math.min(y, anchors.at(-1)))
      if (y >= anchors.at(-1)) return stop()
      raf = requestAnimationFrame(advance)
    }
    raf = requestAnimationFrame(advance)
  }
  for (const type of ['wheel','pointerdown','keydown','touchstart']) {
    window.addEventListener(type, e => {
      if (raf && e.target !== play) stop()
    }, { passive:true, signal })
  }
  document.addEventListener('visibilitychange', () => { if(document.hidden) stop() }, {signal})

  function update() {
    const y = Math.max(0, scrollY)
    let i = 1
    while (i < anchors.length-1 && anchors[i] < y) ++i
    const fraction = Math.min(1,(y-anchors[i-1])/(anchors[i]-anchors[i-1]))
    p = stops[i-1] + fraction*(stops[i]-stops[i-1])
    const active = fraction > .5 ? i : i-1
    if (active !== last) {
      last = active
      step.forEach((b,n) => {
        b.setAttribute('aria-current', String(n === active))
        b.classList.toggle('past', n < active)
      })
      if (fallback) ocean.classList.toggle('still', active > 0)
      if (fallback) ocean.style.backgroundImage = active ? 'url("' + new URL('./stop'+active+'.jpg',import.meta.url) + '")' : ''
    }
    rail.hidden = y + innerHeight > footerTop + 40
  }
  function measure() {
    anchors = chapters.map((el,i) => i ? Math.round(el.getBoundingClientRect().top+scrollY-Math.max(84,(innerHeight-el.offsetHeight)/2)) : 0)
    footerTop = q('.harbour').getBoundingClientRect().top + scrollY
    update()
  }
  measure()
  const ro = new ResizeObserver(measure)
  ro.observe(root)
  chapters.forEach(el => ro.observe(el))
  window.addEventListener('scroll',update,{signal,passive:true})
  window.addEventListener('resize',measure,{signal})
  const fleet = q('.fleet')
  const float = new IntersectionObserver(([entry]) => fleet.classList.toggle('away',!entry.isIntersecting))
  float.observe(fleet)
  fleet.addEventListener('pointermove', e => {
    if (calm || e.pointerType !== 'mouse') return
    fleet.style.setProperty('--pan', (e.clientX/innerWidth-.5)*16+'px')
    fleet.style.setProperty('--tilt', (e.clientY/innerHeight-.5)*12+'px')
  },{signal})
  const onError = () => {
    if (signal.aborted) return
    fallback = true
    ocean.classList.remove('ready')
    last = -1
    update()
  }
  canvas.addEventListener('webglcontextlost',onError,{signal})
  const words = q('h1').textContent.split(' ')
  import('./scene-ecf38a385f98.js').then(({start}) => {
    if (signal.aborted) return
    return start(canvas, {
      signal, progress: () => p, paused: () => scrollY >= footerTop,
      lines: tall => (tall ? [words.slice(0,2),words.slice(2,4),words.slice(4)] : [words.slice(0,3),words.slice(3)]).map(l => l.join(' ')),
      onFrame: (_,n) => { if(n===1) {
        fallback = false
        ocean.classList.add('ready')
        ocean.classList.remove('still')
        ocean.style.backgroundImage = ''
      } },
      onError
    })
  }).catch(onError)
  return () => { stop(); ctrl.abort(); ro.disconnect(); float.disconnect() }
}
