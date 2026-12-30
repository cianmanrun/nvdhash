import { createReadStream, readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { pipeline } from 'node:stream'
import { extname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const types = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.txt': 'text/plain',
  '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
}

// 线上走干净路径，页面基准改成根目录；config.js 换成服务器给的正式一份
export function staticFiles(root = fileURLToPath(new URL('../app/', import.meta.url)), site, machines=[]) {
  const files = new Map(), scripts = new Set()
  let budget = 12 * 1024 * 1024
  function walk(dir, prefix) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.isSymbolicLink() || (!prefix && (e.name === 'dev' || site?.draft===false && e.name==='data')) || e.name.endsWith('.test.mjs')) continue
      const file = join(dir, e.name), path = prefix + '/' + e.name
      if (site?.draft===false && (path==='/js/account.js' || path==='/config.js')) continue
      if (e.isDirectory()) { walk(file, path); continue }
      if (!e.isFile()) continue
      const ext = extname(path).toLowerCase(), size = statSync(file).size
      const immutable = ext !== '.html' && /[._-](?:[\da-fA-F]{8,}|[A-Z0-9]{8})\./.test(e.name)
      const data = { type: types[ext] || 'application/octet-stream', cache: immutable ? 'public, max-age=31536000, immutable' : 'no-cache' }
      files.set(path, data)
      // 图片和视频随币种增加，避免在启动时把所有媒体读进内存。
      const stream = !(site && ['/config.js','/index.html'].includes(path)) && (size > budget || ext === '.bin' || /\.(?:woff2?|jpe?g|png|webp|avif|mp4)$/i.test(path))
      let raw = !stream || ext === '.html' ? readFileSync(file) : null
      if (site && path === '/config.js') raw = Buffer.from('window.SELORA = ' + JSON.stringify(site) + '\n')
      if (site && path === '/index.html') raw = Buffer.from(raw.toString().replace('<base href="./">', '<base href="/">'))
      if (ext === '.html') {
        data.cache = 'no-store'
        for (const m of raw.toString().matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))
          if (m[1]) scripts.add("'sha256-" + createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64') + "'")
      }
      if (stream) { Object.assign(data, { file, size }); continue }
      data.raw = raw
      budget -= size
      if (size && size <= budget) {
        const gzip = gzipSync(raw), br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
        if (gzip.length + br.length <= budget) {
          Object.assign(data, { gzip, br })
          budget -= gzip.length + br.length
        }
      }
    }
  }
  if (existsSync(root)) walk(root, '')
  // 正式包不需要携带本机 config.js 或占位文件。
  if (site?.draft===false) files.set('/config.js', {
    type: types['.js'], cache: 'no-store', get raw() { return Buffer.from('window.SELORA = ' + JSON.stringify(site) + '\n') }
  })
  const connect = new Set(['https://pccs.phala.network',...(site?.hotCA ? ['https://api.github.com','https://raw.githubusercontent.com','https://ntfy.sh'] : []),...machines])
  const csp = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval' " +
    [...scripts].join(' ') + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' " + [...connect].join(' ')
  function serve(req, res, path) {
    const file = files.get(path) || (!extname(path) && files.get('/index.html'))
    if (!file) return false
    const enc = Object.fromEntries((req.headers['accept-encoding'] || '').split(',').map(s => {
      const [name, q] = s.trim().toLowerCase().split(/\s*;\s*q=/)
      return [name, Number(q ?? 1)]
    }))
    const name = ['br', 'gzip'].filter(k => file[k] && (enc[k] ?? enc['*']) > 0).sort((a, b) => (enc[b] ?? enc['*']) - (enc[a] ?? enc['*']))[0]
    const data = file[name || 'raw']
    if (name) res.setHeader('Content-Encoding', name)
    res.writeHead(200, { 'Content-Type': file.type + (file.type.startsWith('text/') ? '; charset=utf-8' : ''),
      'Content-Length': data?.length ?? file.size, 'Cache-Control': file.cache, Vary: 'Accept-Encoding' })
    if (file.file && req.method !== 'HEAD') pipeline(createReadStream(file.file), res, () => {})
    else res.end(req.method === 'HEAD' ? undefined : data)
    return true
  }
  return { csp, serve }
}
