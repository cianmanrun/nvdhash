import { Resolver } from 'node:dns/promises'
import { get } from 'node:https'
import { isIP, BlockList } from 'node:net'

const blocked = new BlockList()
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(ip, bits)
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]])
  blocked.addSubnet(ip, bits, 'ipv6')

export function publicIp(ip) {
  if (isIP(ip) === 4) return !blocked.check(ip)
  // 仅允许全球单播，排除映射、过渡、文档地址及带作用域的字面量。
  return isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !ip.includes('%') && !blocked.check(ip, 'ipv6')
}

async function resolveHost(host, signal) {
  const dns = new Resolver({ timeout: 1800, tries: 2 })
  const cancel = () => dns.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const both = await Promise.allSettled([dns.resolve4(host), dns.resolve6(host)])
    return both.flatMap(r => r.status === 'fulfilled' ? r.value : [])
  } finally { signal.removeEventListener('abort', cancel) }
}

const denied = () => Error('Website response refused.')
export async function readResponse(res, image = false) {
  const cap = image ? 8 * 1024 * 1024 : 1500000
  const { statusCode: code, headers } = res
  if ([301, 302, 303, 307, 308].includes(code) && headers.location) {
    res.destroy()
    return { location: headers.location }
  }
  const type = headers['content-type']?.split(';')[0].trim()
  const allowed = image ? /^image\/(png|jpeg|webp|gif|avif)$/i : /^(text\/[\w.+-]+|application\/(javascript|x-javascript|ecmascript|json|xhtml\+xml|xml))$/i
  if (code < 200 || code >= 300 || !allowed.test(type) ||
      Number(headers['content-length']) > cap || (headers['content-encoding'] || 'identity') !== 'identity') {
    res.destroy()
    throw denied()
  }
  const chunks = []
  let size = 0
  for await (const buf of res) {
    if ((size += buf.length) > cap) throw denied()
    chunks.push(buf)
  }
  const data = Buffer.concat(chunks, size)
  return image ? { data } : { text: data.toString('utf8') }
}

function request(url, ip, signal, image) {
  return new Promise((resolve, reject) => {
    // TLS 仍校验原域名；禁用连接复用，防止跨跳转复用未经本次校验的连接。
    const family = isIP(ip)
    const req = get(url, {
      agent: false, signal, family, autoSelectFamily: false,
      lookup: (_host, _opts, done) => done(null, ip, family),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SeloraCheck/1.0)', Accept: image ? 'image/*' : 'text/html, text/plain, application/javascript, text/javascript, application/json, */*;q=0.1', 'Accept-Encoding': 'identity' },
    }, res => resolve(readResponse(res, image)))
    req.on('error', reject)
  })
}

function target(input, base) {
  const raw = String(input)
  if (/[\u0000-\u0020\\]/.test(raw)) throw denied()
  const url = new URL(raw, base)
  const authority = raw.match(/^(?:https:)?\/\/([^/?#]+)/i)?.[1]
  if (authority && isIP(url.hostname) === 4 && authority.split(':')[0] !== url.hostname) throw denied()
  return url
}

export async function safeFetch(input, { origin, signal, lookup = resolveHost, load = request, image = false } = {}) {
  const timeout = AbortSignal.timeout(6000)
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
  let url = target(input)
  for (let i = 0; i <= 3; i++) {
    stop.throwIfAborted()
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
    if (url.protocol !== 'https:' || url.port || url.username || url.password || (origin && url.origin !== origin) ||
        /(^|\.)(localhost|internal|local|home|lan|onion)$/i.test(host)) throw denied()
    const ips = isIP(host) ? [host] : await lookup(host, stop)
    stop.throwIfAborted()
    if (!ips.length || !ips.every(publicIp)) throw denied()
    const r = await load(url, ips.find(ip => isIP(ip) === 4) || ips[0], stop, image)
    if (!r.location) return image ? { url, data: r.data } : { url, text: r.text }
    if (image) throw denied()
    url = target(r.location, url)
  }
  throw denied()
}
