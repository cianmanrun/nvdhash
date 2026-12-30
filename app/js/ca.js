// The notification service is public. It never supplies an address or a URL.
// Only the dedicated GitHub branch can change the displayed value.
const repo = 'cianmanrun/nvdhash'
const ref = 'runtime'
const topic = 'nvdhash-d3104365eb37517192feca02'
const api = 'https://api.github.com/repos/' + repo + '/contents/ca.json?ref=' + ref
const mirror = 'https://raw.githubusercontent.com/' + repo + '/' + ref + '/ca.json'

export function validMint(s) {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false
  let n = 0n
  for (const ch of s) n = n * 58n + BigInt('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(ch))
  return s.match(/^1*/)[0].length + (n ? Math.ceil(n.toString(2).length/8) : 0) === 32
}

export function watchCA(change) {
  let revision = 0, stream, pulse, retry, throttle, after = 0, loading = false, pending = false
  let hint = 0, failures = 0, pauseUntil = 0
  function apply(value) {
    if (!value || !Number.isSafeInteger(value.revision) || value.revision <= revision) return
    if (value.mint !== '' && !validMint(value.mint)) return
    revision = value.revision
    change(value.mint, revision)
  }
  async function check() {
    if (document.hidden || !navigator.onLine) return
    if (loading) { pending = true; return }
    clearTimeout(throttle)
    if (Date.now() < after) { throttle = setTimeout(check, after - Date.now()); return }
    loading = true
    try {
      const fallback = Date.now() < pauseUntil
      const r = await fetch(fallback ? mirror : api + '&t=' + Date.now(), {
        cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer',
        headers: {Accept:'application/vnd.github.raw+json'}, signal:AbortSignal.timeout(4000)
      })
      if (r.status === 403 || r.status === 429) pauseUntil = Date.now()+120000
      if (!r.ok) throw Error('Address read unavailable')
      const data = await r.json()
      apply(data)
      if (hint > revision && failures < 4) { failures++; pending = true }
      else { hint = 0; failures = 0 }
    } catch {
      if (++failures > 1) pauseUntil = Date.now()+30000
      if (failures <= 3) pending = true
    } finally {
      loading = false
      after = Date.now() + (failures ? (hint ? failures * 130 : failures * 350) : 150)
      if (pending) { pending = false; check() }
    }
  }
  let nextHint = 0
  function connect() {
    if (document.hidden || !navigator.onLine || stream || !window.EventSource) return
    stream = new EventSource('https://ntfy.sh/' + topic + '/sse?since=10m')
    stream.onmessage = event => {
      try {
        const n = Number(JSON.parse(event.data).message)
        if (!Number.isSafeInteger(n) || n <= revision || n > Date.now()+600000 || Date.now()<nextHint) return
        nextHint = Date.now()+1000
        hint = n
        failures = 0
        check()
      } catch {}
    }
    stream.onerror = () => {
      stream?.close()
      stream = null
      clearTimeout(retry)
      retry = setTimeout(connect,15000)
    }
  }
  function sleep() {
    clearInterval(pulse)
    clearTimeout(retry)
    clearTimeout(throttle)
    stream?.close()
    stream = null
  }
  function resume() {
    sleep()
    if (document.hidden || !navigator.onLine) return
    connect()
    check()
    pulse = setInterval(check,120000)
  }
  addEventListener('online',resume)
  addEventListener('offline',sleep)
  document.addEventListener('visibilitychange',resume)
  addEventListener('pagehide',sleep)
  addEventListener('pageshow',e=>{ if (e.persisted) resume() })
  resume()
}
