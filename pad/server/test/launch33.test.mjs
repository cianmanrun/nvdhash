import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { http, image, key, machine, temp } from './helpers.mjs'
import defaults from '../../config.json' with {type:'json'}

// 在 IEND 前插入带 CRC 的私有辅助块，得到精确 4 MiB 的有效小尺寸 PNG。
function fullImage() {
  const png=Buffer.from(image,'base64'), chunk=Buffer.alloc(4*1024**2-png.length)
  chunk.writeUInt32BE(chunk.length-12)
  chunk.write('seLo',4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
  return Buffer.concat([png.subarray(0,-12),chunk,png.subarray(-12)]).toString('base64')
}

test('同钱包在报价与签发前拒绝，4 MiB 图片、UTF-8 边界、公开元数据和封面可用',async t=>{
  const dir=temp(),{pin,certificate}=machine(), platform=key(),site='https://seloradark.com'
  const card=certificate(key(),'134515008'), bad=certificate(platform)
  const config=structuredClone(defaults)
  config.fee.prepay.fileBytes=105454432
  config.platformWallet=platform
  let calls=0
  const rpc=async method=>{
    calls++
    if (method==='getLatestBlockhash') return {value:{blockhash:key(),lastValidBlockHeight:1500}}
    if (method==='getRecentPrioritizationFees') return [{slot:1,prioritizationFee:12345}]
    if (method==='getAccountInfo') return {value:null}
    if (method==='getMinimumBalanceForRentExemption') return 2039280
    assert.fail(method)
  }
  const app=await http(41247,dir.path,{rpc,config,machines:[pin]},{PUBLIC_ORIGIN:site})
  t.after(async()=>{await app.close();dir.remove()})
  assert.equal((await app.call('launch/estimate?params=134515008&creator='+platform,null,422)).error.code,'SAME_WALLET')
  assert.equal((await app.call('launch/prepare',{card:bad},422)).error.code,'SAME_WALLET')
  assert.equal(calls,0)
  const input={card,name:'模'.repeat(10)+'AB',symbol:'币'.repeat(3)+'X',about:'模型',image,initialBuySol:'1'}
  for (const field of ['name','symbol'])
    assert.equal((await app.call('launch/prepare',{...input,[field]:input[field]+'X'},400)).error.code,'INVALID_INPUT')
  input.image=fullImage()
  const bytes=Buffer.byteLength(JSON.stringify(input))
  assert.ok(bytes<12*1024**2)
  assert.match(readFileSync(new URL('../../../deploy/nginx.conf',import.meta.url),'utf8'),/location = \/api\/launch\/prepare \{ client_max_body_size 12m;/)
  const prepared=await app.call('launch/prepare',input)
  assert.ok(prepared.transactions.every(s=>Buffer.from(s,'base64').length<=1232))
  const read=async(url,mime)=>{
    const u=new URL(url)
    assert.equal(u.origin,site)
    // 绝不请求站点，始终只把路径传给回环服务。
    const headers={Origin:'https://explorer.invalid'}
    const head=await app.get(u.pathname,{method:'HEAD',headers})
    assert.equal(head.status,200)
    assert.equal(await head.text(),'')
    const res=await app.get(u.pathname,{headers})
    assert.equal(res.status,200)
    assert.equal(res.headers.get('access-control-allow-origin'),'*')
    assert.equal(res.headers.get('content-type'),mime)
    const body=Buffer.from(await res.arrayBuffer())
    assert.equal(+head.headers.get('content-length'),body.length)
    return body
  }
  assert.match(prepared.uri,/^https:\/\/seloradark\.com\/m\/[\w-]{19}$/)
  const meta=JSON.parse(await read(prepared.uri,'application/json; charset=utf-8'))
  assert.deepEqual([meta.name,meta.symbol,meta.description,meta.card],[input.name,input.symbol,input.about,card])
  const picture=await read(meta.image,'image/webp')
  assert.equal(picture.toString('ascii',8,12),'WEBP')
  assert.equal((await app.get('/api/models')).headers.get('access-control-allow-origin'),null)
  t.diagnostic(JSON.stringify({bytes,base64:input.image.length,uriBytes:Buffer.byteLength(prepared.uri),webp:picture.length}))
})
