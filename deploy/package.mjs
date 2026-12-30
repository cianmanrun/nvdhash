import fs from 'node:fs'
import path from 'node:path'
import { createRequire, isBuiltin } from 'node:module'

const root = path.resolve(import.meta.dirname, '..')
const launch = path.join(root, 'pad/launch')

// 转换只作用于构建内存副本。独立 pad 入口和本地模拟器不能在合包时一起启动。
const padPlugin = {
  name: 'selora-production',
  setup(build) {
    build.onLoad({ filter: /[/\\]pad[/\\]server[/\\][^/\\]+\.mjs$/ }, ({path: file}) => {
      let source = fs.readFileSync(file, 'utf8')
      if (path.basename(file) === 'index.mjs') {
        const cli = /if\s*\(process\.argv\[1\]\s*&&\s*pathToFileURL\(process\.argv\[1\]\)\.href\s*===\s*import\.meta\.url\)/
        if (!cli.test(source)) throw Error('请检查 pad 独立启动入口')
        source = source.replace(cli, 'if (false)')
      }
      if (path.basename(file) === 'providers.mjs') {
        source = source.replace('process.argv[1] === self', 'false')
          .replace(/return local\(env, fetch, signal\)/, 'throw invalid()')
      }
      // 这些 createRequire 以 launch 的 package.json 定位 SDK。改成可静态分析的 ESM 引用，避免同时装载 CJS 和 ESM。
      const modules = new Map()
      source = source.replace(/const sharp\s*=\s*createRequire\(new URL\('\.\.\/\.\.\/server\/package\.json',\s*import\.meta\.url\)\)\('sharp'\)/, "import sharp from 'sharp'")
      const loader = /const (\w+)\s*=\s*createRequire\(new URL\('\.\.\/launch\/package\.json',\s*import\.meta\.url\)\)/
      const id = loader.exec(source)?.[1]
      if (id) {
        source = source.replace(loader, '').replace(new RegExp(`\\b${id}\\(['"](@[\\w./-]+)['"]\\)`, 'g'), (_, pkg) => {
          if (!modules.has(pkg)) modules.set(pkg, '__sdk' + modules.size)
          return modules.get(pkg)
        })
        if (new RegExp(`\\b${id}\\(`).test(source)) throw Error('无法解析动态 SDK 引用 ' + file)
      }
      if (source.includes('createRequire(')) throw Error('新增的运行时依赖需要检查 ' + file)
      for (const [pkg, name] of modules) source = `import * as ${name} from '${pkg}'\n` + source
      return { contents: source, loader:'js' }
    })
    build.onResolve({ filter: /^@/, namespace:'file' }, args => {
      if (path.dirname(args.importer) === path.join(root, 'pad/server'))
        return build.resolve(args.path, {kind:args.kind, resolveDir:launch})
    })
  }
}

async function bundle() {
  const { build } = createRequire(path.join(launch, 'package.json'))('esbuild')
  const result = await build({
    absWorkingDir: root, entryPoints:['server/index.mjs'], bundle:true, minify:true, platform:'node',
    target:'node24', format:'esm', external:['sharp'], plugins:[padPlugin], write:false, metafile:true,
    define:{'process.env.WS_NO_BUFFER_UTIL':'true', 'process.env.WS_NO_UTF_8_VALIDATE':'true'},
    banner:{js:"import { createRequire as __nodeRequire } from 'node:module';const require=__nodeRequire(import.meta.url);"}
  })
  const { inputs, outputs } = result.metafile
  for (const file of Object.keys(inputs)) {
    if (!file.includes('/node_modules/') && !/^(?:server\/(?:common|index|limit|static|lab)\.mjs|app\/pool\/wire\.mjs|pad\/(?:config\.json|(?:server|launch)\/[\w-]+\.mjs))$/.test(file))
      throw Error('意外的构建输入 ' + file)
  }
  for (const {imports} of Object.values(outputs)) for (const {path: name} of imports)
    if (!isBuiltin(name) && name !== 'sharp') throw Error('未打包依赖 ' + name)
  if (result.outputFiles.length !== 1) throw Error('意外的构建输出')
  return result.outputFiles[0].contents
}

// 只允许网站实际使用的模块和资源。草稿和正式导出共用这份清单。
const files = {
  '': 'index.html styles.css',
  css:'flow.css model.css lab.css',
  sea:'scene-ecf38a385f98.js dawn-1f9f5e994a47.bin wide-bfa8a1ab4cda.webp tall-664d4e49ef88.webp engine.js onest.woff2 scene.js stop1.jpg stop2.jpg stop3.jpg stop4.jpg stop5.jpg tall.jpg theme.css three.core.js three.module.js tour.js unbounded.woff2 wide.jpg world.bin',
  js:'tensors tensor-worker ca service acct api app chart copy docs-content fees gguf her order pad platform ui view-account wallet-tx',
  'js/pages':'lab home models model launch creator admin docs',
  'js/flow':'broadcast claim core launch resume sessions',
  'js/model':'attestation common details ledger machine migrate plot swap',
  vendor:'hashes-LICENSE.txt tensor-counter.js lightweight-charts.js LICENSE.txt pad-launch.js',
  'vendor/machine':'cert chat cpu gguf gpu inspect receipt upload verify wire',
  fonts:'bodoni.woff2 instrument.woff2 marcellus.woff2 michroma.woff2 zh/zh.css',
  img:'blink.webp down.webp genga.webp her-down.webp her-up.webp icon.png official.png moon-down.webp moon-up.webp og.jpg sol.png up.webp wide.webp x.png',
  'img/labs':'deepseek.png granite.png huggingface.png mistral.png olmo.png phi.png qwen.png',
  'img/brands':'backpack.png dexscreener.png geckoterminal.png github-mark.png github.png hf-logo.png huggingface.png phantom.png sol.png solflare.png solscan.png x.png'
}
export function website() {
  const names = []
  for (const [dir, entries] of Object.entries(files)) for (const file of entries.split(' '))
    names.push(path.posix.join(dir, path.extname(file) ? file : file + '.js'))
  for (const file of names.filter(n=>n.startsWith('vendor/machine/'))) {
    const js = readProjectFile('app/'+file).toString()
    for (const [,dep] of js.matchAll(/(?:from\s*|import\(\s*)['"]\.\/([^'"]+)['"]/g))
      if (!names.includes('vendor/machine/'+dep)) throw Error('缺少机器客户端依赖 '+dep)
  }
  for (const name of fs.readdirSync(path.join(root, 'app/fonts/zh')))
    if (/^\d+\.woff2$/.test(name)) names.push('fonts/zh/' + name)
  names.push("sea/three-LICENSE")
  return names
}

export function readProjectFile(name) {
  const file = path.join(root, name)
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw Error('仅允许项目内常规文件 ' + name)
  return fs.readFileSync(file)
}

export async function releaseFiles() {
  const data = new Map([['server/index.mjs', await bundle()]])
  for (const file of ['server/package.json', 'server/package-lock.json', ...website().map(name => 'app/' + name)])
    data.set(file, readProjectFile(file))
  return data
}

export function writeFiles(dir, data) {
  for (const [name, bytes] of data) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), {recursive:true})
    fs.writeFileSync(file, bytes)
  }
}

export function describe(data, all = false) {
  const rows = [...data].map(([name, bytes]) => ({name, size:bytes.length}))
  const line = ({name,size}) => String(size).padStart(9) + ' B  ' + name
  if (all) console.log(rows.sort((a,b)=>a.name.localeCompare(b.name)).map(line).join('\n'))
  console.log(`共 ${rows.length} 个文件，合计 ${rows.reduce((n,row)=>n+row.size,0)} B（未压缩）`)
  console.log('最大的 10 个文件')
  console.log(rows.sort((a,b)=>b.size-a.size).slice(0,10).map(line).join('\n'))
}
