import { mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { asset } from './assets.mjs'

const url = 'https://github.com/ggml-org/llama.cpp/releases/download/b13805/'
const cuda = 'llama-b13805-bin-ubuntu-cuda-12.8-x64.tar.gz'
await mkdir('.cache/cuda',{recursive:true})
for (const [archive,hash] of [
  [cuda,'68dd56b199591dfd5d419baea99a0be0dbb041e9ff3540a1a6ff020e2c3c4237'],
  ['cudart-'+cuda,'3bce49b7b9fec24e23727eaf4e3b8e0e78d565878d44a41a1ddc1605b86f35fd']
]) {
  const path = '.cache/'+archive
  await asset(path,url+archive,hash)
  console.log(archive, hash)
  if (process.platform === 'linux') {
    execFileSync('tar',['xzf',path,'--strip-components=1','-C','.cache/cuda'])
  }
}
