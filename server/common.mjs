import { createHash } from 'node:crypto'
export class Fault extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status } }
export const sha = (x) => '0x' + createHash('sha256').update(x).digest('hex')
export const isMint = (s) => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
export const clean = (s) => Array.from(String(s ?? '').replace(/[\p{Cc}\p{Cf}\u034f\u180b-\u180d\ufe00-\ufe0f]/gu, '')).slice(0, 80).join('')
export const site = (s) => { try { const u = new URL(s); return u.protocol === 'https:' && !u.username && s.length < 300 ? u.href : null } catch { return null } }
export function coalesce(max = 256) {
  const cache = new Map(), active = new Map()
  return (key, fn, ttl = 0) => {
    const hit = cache.get(key); if (hit && hit.until > Date.now()) return Promise.resolve(hit.value); if (active.has(key)) return active.get(key)
    const p = Promise.resolve().then(fn).then((value) => { if (ttl) { if (cache.size >= max) cache.delete(cache.keys().next().value); cache.set(key, { value, until: Date.now() + ttl }) } return value }).finally(() => active.delete(key))
    active.set(key, p); return p
  }
}
