import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { access } from 'node:fs/promises'
import assert from 'node:assert/strict'

const {chromium} = createRequire(import.meta.url)('G:/Build/BJF DEV助手/node_modules/playwright-core')
const machine = spawn('wsl.exe',['-d','Ubuntu-24.04','--exec','bash','tools/check.sh','--browser'],
  {stdio:['pipe','pipe','inherit'],windowsHide:true})
const done = once(machine,'exit')
let browser
try {
  let launch
  for await (const line of createInterface({input:machine.stdout})) {
    if (line.startsWith('ready ')) {launch = JSON.parse(line.slice(6));break}
  }
  assert(launch,'The simulator did not start.')
  browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  const page = await browser.newPage()
  const origin = 'http://127.0.0.1:41248'
  // WSL 转发晚于 Linux 监听就绪。Chrome 将拦截生成的本地文档视作需要回环访问授权。
  assert.equal(launch.base,'http://127.0.0.1:41240')
  await page.context().grantPermissions(['local-network-access'],{origin})
  for (let i=0; ; i++) {
    if (await fetch(launch.base+'/health',{redirect:'error',signal:AbortSignal.timeout(1000)})
      .then(r=>r.ok && r.json()).then(body=>body.ok===true,()=>false)) break
    if (i>=19) throw Error('The local machine did not become reachable through WSL.')
    await new Promise(resolve=>setTimeout(resolve,250))
  }
  await page.route(origin+'/**',async route=>{
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({contentType:'text/html',body:'<input type="file">'})
    if (!/^\/client\/[a-z]+\.js$/.test(path)) return route.abort()
    return route.fulfill({contentType:'text/javascript',path:resolve('.'+path)})
  })
  await page.goto(origin)
  await access('.cache/smol.gguf')
  await page.locator('input').setInputFiles(resolve('.cache/smol.gguf'))
  const result = await page.evaluate(async ({base,policy})=>{
    const {base58} = await import('/client/wire.js')
    const {preflight,upload,cancel} = await import('/client/upload.js')
    const {chat} = await import('/client/chat.js')
    const file = document.querySelector('input').files[0]
    const wallet = await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
    const owner = base58(new Uint8Array(await crypto.subtle.exportKey('raw',wallet.publicKey)))
    const signMessage = async bytes=>new Uint8Array(await crypto.subtle.sign('Ed25519',wallet.privateKey,bytes))
    const meta = await preflight(base,file)
    const opts = {owner,signMessage,policy}
    let state
    for (const stop of [true,false]) {
      try {
        await upload(base,file,{...opts,onSession:s=>{state=structuredClone(s)},onProgress:()=>{throw Error('paused')}})
      } catch (e) { if (e.message !== 'paused') throw e }
      if (stop && !(await cancel(base,{...opts,session:state})).canceled) throw Error('Cancellation failed.')
    }
    const {card} = await upload(base,file,{...opts,session:state})
    const {machine,commitment} = card
    let delta = ''
    const {text} = await chat(base,{model:commitment,messages:[{role:'user',content:'What is ice?'}],max_tokens:24},
      {machine,commitment,onDelta:s=>{delta+=s}})
    const second = await chat(base,{model:commitment,messages:[{role:'user',content:'What is water?'}],stream:false,max_tokens:12},
      {machine,commitment})
    const status = await (await fetch(base+'/status')).json()
    return {commitment,params:meta.params,coins:meta.coins,stream:!!text && text === delta,plain:!!second.text,calls:status.calls24h[commitment]}
  },launch)
  assert.equal(result.commitment,'ff34714e9ddbd8a83380582b6e5dd1e5779aa0250f96b406b44971599a0d0e26')
  assert(result.stream && result.plain && result.params === result.coins && result.calls===2)
  console.log(result)
} finally {
  await browser?.close()
  if (machine.stdin.writable) machine.stdin.end('stop\n')
  await done
}
