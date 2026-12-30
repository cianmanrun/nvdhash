import { releaseFiles, writeFiles, describe } from '../deploy/package.mjs'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
const out=resolve('dist')
const files=await releaseFiles()
for (const key of ['app/img/paramis.webp','app/img/paramis-sealed.webp','app/img/icon.png','app/js/her.js','app/js/view-account.js','app/js/ca.js','app/js/pages/lab.js','app/img/official.png']) {
  if(!files.get(key)?.length) throw Error('Missing asset '+key)
}
if(existsSync(resolve(out,'app/data'))) throw Error('Use an output directory without draft data')
writeFiles(out,files)
describe(files)
