// 中文大字用 Noto Serif SC：按 Google 切好的片自己存一份，浏览器只取用到的那几片
import fs from 'node:fs'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', dir = 'app/fonts/zh/'
const css = await (await fetch('https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500&display=swap', { headers: { 'user-agent': UA } })).text()
fs.mkdirSync(dir, { recursive: true })
const L = [...css.matchAll(/url\((https:[^)]+)\)[\s\S]*?unicode-range:\s*([^;]+);/g)].filter((m) => /U\+[4-9][\da-f]{3}/i.test(m[2]) || /U\+30/i.test(m[2])); let i = 0, n = 0, out = ''
await Promise.all(Array.from({ length: 12 }, async () => { while (i < L.length) { const k = i++, b = Buffer.from(await (await fetch(L[k][1])).arrayBuffer()); fs.writeFileSync(dir + k + '.woff2', b); n += b.length } }))
L.forEach((m, k) => out += `@font-face{font-family:"Serif SC";src:url(${k}.woff2);font-weight:500;font-display:swap;unicode-range:${m[2].replace(/\s/g, '')}}\n`)
fs.writeFileSync(dir + 'zh.css', out); console.log(L.length, '片', (n / 1e6).toFixed(1), 'MB', out.length)
