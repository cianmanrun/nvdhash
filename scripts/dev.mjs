// 改页面时用的预览服务：直接读 site\ 里的文件，改完刷新就看到；/api 和 /mcp 转给 41112 的后端。
//   node scripts/dev.mjs [端口，默认 41110]
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const root = path.join(import.meta.dirname, '..', 'site'), PORT = +process.argv[2] || 41110
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
http.createServer((q, s) => {
  const u = decodeURIComponent(q.url.split('?')[0])
  if (/^\/(api|mcp)(\/|$)/.test(u)) {
    const r = http.request({ host: '127.0.0.1', port: 41112, path: q.url, method: q.method, headers: q.headers }, (a) => { s.writeHead(a.statusCode, a.headers); a.pipe(s) })
    r.on('error', () => { if (!s.headersSent) s.writeHead(503, { 'content-type': 'application/json' }); s.end('{"error":{"code":"OFFLINE","message":"backend offline"}}') })
    s.on('close', () => r.destroy())
    return q.pipe(r)
  }
  let f = path.join(root, u)
  if (!f.startsWith(root)) return s.writeHead(403).end()
  if (!path.extname(f)) f = path.join(root, 'index.html')
  fs.readFile(f, (e, b) => (e ? s.writeHead(404).end() : s.writeHead(200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(b)))
}).listen(PORT, '127.0.0.1', () => console.log('预览 http://127.0.0.1:' + PORT))
