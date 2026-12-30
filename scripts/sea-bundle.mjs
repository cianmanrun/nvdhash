import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync,writeFileSync } from 'node:fs'
const {build}=createRequire(new URL('../pad/launch/package.json',import.meta.url))('esbuild')
const {outputFiles:[{contents}]}=await build({entryPoints:['app/sea/scene.js'],format:'esm',bundle:true,minify:true,target:'es2022',write:false,legalComments:'inline'})
const name='scene-'+createHash('sha256').update(contents).digest('hex').slice(0,12)+'.js'
writeFileSync('app/sea/'+name,contents)
for(const path of ['app/index.html','app/sea/tour.js','deploy/package.mjs']) {
 const s=readFileSync(path,'utf8')
 writeFileSync(path,s.replace(/scene-[a-f0-9]{12}\.js/g,name))
}
console.log(name,contents.length)
