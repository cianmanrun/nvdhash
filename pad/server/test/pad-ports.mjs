import {registerHooks} from 'node:module'
import {mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

// 任务 25 的断言和入口保持原样。只把其他任务的固定端口和夹具临时目录移入本任务范围。
const dir=fileURLToPath(new URL('../.test-data/',import.meta.url))
mkdirSync(dir,{recursive:true})
const root=new URL('../../../app-test/pad/',import.meta.url).href
registerHooks({load(url,ctx,next) {
  const result=next(url,ctx)
  if (!url.startsWith(root) || !url.endsWith('.mjs')) return result
  const source=Buffer.from(result.source).toString().replace(/\b412[68](\d)\b/g,'4125$1')
    .replace("join(import.meta.dirname, 'trial-')","join("+JSON.stringify(dir)+", 'trial-')")
  return {...result,source}
}})
