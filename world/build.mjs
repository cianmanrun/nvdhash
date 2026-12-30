// node build.mjs <场景名> [草稿文件夹名]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url)), [name = 'moon', draft] = process.argv.slice(2)
const pages = path.join(here, 'pages', name), web = path.join(here, 'web'), out = path.join(here, 'out', name)
const exists = fs.existsSync, read = f => fs.readFileSync(f, 'utf8')
const files = new Set(), dest = f => path.join(out, f)
const write = (f, data) => {
  files.add(f)
  fs.mkdirSync(path.dirname(dest(f)), { recursive: true })
  fs.writeFileSync(dest(f), data)
}
const copy = (dir, sub = '') => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name), rel = path.join(sub, e.name)
    if (e.isDirectory()) copy(f, rel)
    else if (rel !== 'index.html' && rel !== 'scene.js' && rel !== 'app.js') write(rel, fs.readFileSync(f))
  }
}
let html = read(path.join(pages, 'index.html'))
const entries = ['scene.js', 'app.js', 'app.css'].filter(f => exists(path.join(pages, f)))
const three = fileURLToPath(import.meta.resolve('three/src/Three.js'))
const result = await build({
  absWorkingDir: here, entryPoints: entries.map(f => path.join(pages, f)), outdir: out,
  bundle: true, splitting: true, treeShaking: true, format: 'esm', target: 'es2022', minify: true,
  entryNames: '[name]-[hash]', chunkNames: 'shared-[hash]', write: false, metafile: true,
  plugins: [{ name: 'world', setup(b) {
    b.onResolve({ filter: /^\.\/three\.module\.js$/ }, () => ({ path: three }))
    b.onResolve({ filter: /^\.\// }, a => {
      if (a.kind === 'url-token') return { path: a.path, external: true }
      if (a.resolveDir === pages && !exists(path.join(pages, a.path))) return { path: path.join(web, a.path) }
    })
    // 月城全部使用自带 GLSL 的 RawShaderMaterial，Three 的内置材质库无法靠普通摇树去掉。
    if (name === 'moon') b.onLoad({ filter: /[\\/]shaders[\\/]ShaderChunk\.js$/ }, () => ({ contents: 'export const ShaderChunk = {}' }))
  } }]
})

copy(pages)
write('three-LICENSE', fs.readFileSync(path.join(web, 'three-LICENSE')))
for (const f of ['bus.js', 'chapters.js']) write(f, fs.readFileSync(path.join(web, f)))
const preload = [], meta = result.metafile.outputs, js = new Set()
const visit = f => {
  if (js.has(f)) return
  js.add(f)
  for (const x of meta[f].imports) if (x.kind === 'import-statement' && !x.external) visit(x.path)
}
for (const f of result.outputFiles) write(path.basename(f.path), f.contents)
for (const [f, data] of Object.entries(meta)) {
  if (!data.entryPoint) continue
  const src = path.basename(data.entryPoint), url = './' + path.basename(f)
  const attr = src.endsWith('.css') ? 'href' : 'src'
  const tag = new RegExp('(' + attr + '=["\'])(?:\\./|/)?' + src.replace('.', '\\.') + '(?:\\?[^"\']*)?(["\'])', 'g')
  if (attr === 'src') {
    visit(f)
    if (!tag.test(html)) html = html.replace('</body>', '<script type="module" src="' + url + '"></script>\n</body>')
  }
  html = html.replace(tag, '$1' + url + '$2')
}
if (!entries.includes('app.js')) html = html.replace(/<script\b[^>]*src=["'](?:\.\/|\/)?app\.js["'][^>]*><\/script>/g, '')
html = html.replace('<link rel="stylesheet" href="./base.css">', () => '<style>\n' + read(path.join(web, 'base.css')) + '</style>')
for (const [image, media] of [['first-wide.jpg', '(aspect-ratio > 1/1)'], ['first-tall.jpg', '(aspect-ratio <= 1/1)']]) {
  if (files.has(image)) preload.push('<link rel="preload" as="image" href="./' + image + '" media="' + media + '">')
}
for (const f of js) preload.push('<link rel="modulepreload" href="./' + path.basename(f) + '">')
if (exists(dest('world.bin'))) {
  files.add('world.bin')
  preload.push('<link rel="preload" href="./world.bin" as="fetch" crossorigin>')
}
html = html.replace('</head>', '  ' + preload.join('\n  ') + '\n</head>')
// 入口最后更新，正在访问旧哈希的页面仍能读到原来的模块。
write('index.html', html)
console.log('拼好', out, '首屏 JS', [...js].reduce((sum, f) => sum + meta[f].bytes, 0), 'bytes')
if (draft) {
  html = html.replace('<base href="/">','<base href="./">').replace('<html','<html data-snapshot data-origin="https://selora.run"')
  const snap = path.join(here, 'look', 'snapshot.js')
  const root = 'G:/Build/草稿/Selora/网页', to = path.resolve(root, draft)
  if (!to.startsWith(path.resolve(root) + path.sep)) throw Error('草稿目录无效')
  const fresh = !exists(to), tmp = fresh ? to + '.part' : to
  for (const f of files) {
    if (/^dev[\\/]/.test(f)) continue
    const d = path.join(tmp, f)
    fs.mkdirSync(path.dirname(d), { recursive: true })
    fs.copyFileSync(dest(f), d)
  }
  fs.writeFileSync(path.join(tmp, 'index.html'), html)
  fs.copyFileSync(snap, path.join(tmp, 'snapshot.js'))
  if (fresh) fs.renameSync(tmp, to)
  console.log('已放进草稿', to)
}
