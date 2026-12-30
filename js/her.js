import { S } from './ui.js'

// Keep camera motion and floating model glyphs in sync. SVG handles the eyes
// and privacy glasses, including on machines without a WebGL context.
export function alive(box, extra=[]) {
  if (!box || !extra.length || S.calm) return () => {}
  let visible=false, raf=0, previous=0, elapsed=0
  const pos=[0,0], goal=[0,0]
  const ac=new AbortController()
  const pointer=e=>{
    if (e.pointerType === 'touch') return
    goal[0]=2*e.clientX/innerWidth-1
    goal[1]=2*e.clientY/innerHeight-1
  }
  const tick=ms=>{
    raf=0
    if (!visible || document.hidden || !box.isConnected) return
    const dt=previous ? Math.min(.065,(ms-previous)/1000) : 0
    previous=ms
    elapsed+=dt
    for(let i=0;i<2;i++) pos[i]+=(goal[i]-pos[i])*(1-Math.exp(-dt*3.2))
    for (const move of extra) move(elapsed,pos)
    raf=requestAnimationFrame(tick)
  }
  const resume=()=>{
    if (!visible || document.hidden) {
      cancelAnimationFrame(raf)
      previous=raf=0
    } else if (!raf) raf=requestAnimationFrame(tick)
  }
  const observer=new IntersectionObserver(entries=>{
    visible=entries.at(-1).isIntersecting
    resume()
  })
  observer.observe(box.closest('section,.vault') || box)
  addEventListener('pointermove',pointer,{passive:true,signal:ac.signal})
  document.addEventListener('visibilitychange',resume,{signal:ac.signal})
  return ()=>{ ac.abort(); observer.disconnect(); cancelAnimationFrame(raf) }
}
