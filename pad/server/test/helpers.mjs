import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { base58 } from '../../../app/pool/wire.mjs'
import { pad } from '../pad.mjs'
export const key = () => base58(randomBytes(32)), sig = () => base58(randomBytes(64))
const root = fileURLToPath(new URL('../.test-data/',import.meta.url))
export function temp() {
  mkdirSync(root,{recursive:true})
  return mkdtempDisposableSync(join(root,'trial-'))
}
export function machine(address='http://127.0.0.1:41248') {
  const {privateKey,publicKey} = generateKeyPairSync('ed25519')
  const pin = {address,publicKey:base58(Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')),composeHash:randomBytes(32).toString('hex')}
  function certificate(owner,params='750000000',at=1800000000) {
    const card={v:1,commitment:randomBytes(32).toString('hex'),params,owner,machine:pin.publicKey,at}
    const hash=createHash('sha256').update(JSON.stringify(card)).digest()
    return { ...card,signature:sign(null,hash,privateKey).toString('base64') }
  }
  return { pin,certificate }
}
const sharp=createRequire(new URL('../../../server/package.json',import.meta.url))('sharp')
export const image=(await sharp({ create:{width:12,height:20,channels:3,background:'#7acef2'} }).png().toBuffer()).toString('base64')
export const fast = () => {
  let t=0
  return {clock:()=>t,sleep:async n=>{t+=n}}
}
export async function http(port,dir,deps,env={}) {
  let service
  const api = pad({PORT:String(port),DATA_DIR:dir,...env},{ ...fast(),timers:false,...deps,ready:ctx=>{service=ctx} })
  const server=createServer((req,res)=>api.route(req,res))
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port, request=globalThis.fetch
  // 重启用例会立即复用端口，避免测试客户端继续持有上一轮服务的空闲连接。
  const get=(path,options)=>request(url+path,{...options,headers:{connection:'close',...options?.headers}})
  async function call(path,data,status=200) {
    const r=await get('/api/'+path,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{})
    const j=await r.json()
    if (r.status!==status) throw Error(path+' '+r.status+' '+JSON.stringify(j.error))
    return j
  }
  return { ...service,api,server,url,get,call,async close(){
    const done=new Promise(r=>server.close(r))
    server.closeAllConnections()
    await Promise.all([api.stop(),done])
  }}
}
