import { isIP } from 'node:net'

export function clientIp(req, trust) {
  // 只信任直接反代追加的最后一跳，忽略客户端自填的前缀。
  const last = trust && req.headers['x-forwarded-for']?.split(',').at(-1).trim()
  const ip = last && isIP(last) ? last : req.socket.remoteAddress
  if (isIP(ip) !== 6) return ip
  const v6 = new URL('http://[' + ip.split('%')[0] + ']').hostname.slice(1, -1)
  if (!v6.startsWith('::ffff:')) return v6
  return v6.slice(7).split(':').flatMap(x => [parseInt(x, 16) >> 8, parseInt(x, 16) & 255]).join('.')
}

export function limiter(now = Date.now) {
  const buckets = new Map()
  let sweep = 0
  return (ip, group) => {
    const t = now(), launch = group === 'launch'
    const window = launch ? 3600000 : 60000, limit = launch ? 10 : group === 'read' ? 300 : 60
    if (t >= sweep) {
      sweep = t + 60000
      for (const [key, b] of buckets) if (b.expires <= t) buckets.delete(key)
    }
    const key = group + ':' + ip, times = buckets.get(key)?.times || []
    while (times.length && times[0] <= t - window) times.shift()
    if (times.length >= limit) return Math.ceil((times[0] + window - t) / 1000)
    times.push(t)
    buckets.set(key, { times, expires: t + window })
    return 0
  }
}
