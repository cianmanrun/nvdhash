import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman,
  hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readFile, readdir, stat, statfs, rename, writeFile, unlink, rmdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { createCounter } from './gguf.mjs'
import { aad, authentic, BLOCK, cardBytes, hashRE, info, manifestBytes, cancelBytes, now, verifyCard } from './client/wire.js'

export function requireThat(ok,status=400,code='invalid_request',message='The request is invalid.') {
  if (!ok) throw Object.assign(Error(message),{status,code})
}
const digest = bytes => createHash('sha256').update(bytes).digest()
const key = (seed,id,purpose) => Buffer.from(hkdfSync('sha256',seed,Buffer.from(id,'hex'),purpose,32))
const blocks = row => Math.ceil(row.m.size/BLOCK)
const length = (row,i) => Math.min(BLOCK,row.m.size-i*BLOCK)
const filename = row => join(row.dir,'weights.sealed')
const storageAAD = (id,i) => Buffer.from('selora/storage/v1/'+id+'/'+i)
const stride = BLOCK + 28

function transport(privateBox,id,client) {
  try {
    const publicKey = createPublicKey({format:'jwk',key:{kty:'OKP',crv:'X25519',x:Buffer.from(client,'hex').toString('base64url')}})
    return key(diffieHellman({privateKey:privateBox,publicKey}),id,info)
  } catch { requireThat(false) }
}
function decrypt(secret,data,ad) {
  const cipher = createDecipheriv('aes-256-gcm',secret,data.subarray(0,12))
  cipher.setAAD(ad)
  cipher.setAuthTag(data.subarray(-16))
  const out = cipher.update(data.subarray(12,-16))
  cipher.final()
  return out
}
function receive(row,index,bytes,n) {
  requireThat(bytes.length === n+28,400,'invalid_length','The encrypted block length is incorrect.')
  try { return decrypt(row.transport,bytes,aad(row.id,index)) }
  catch { requireThat(false,400,'invalid_block','Block authentication failed.') }
}
async function persist(row,index,plain) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',row.seal,iv)
  cipher.setAAD(storageAAD(row.id,index))
  const data = cipher.update(plain)
  cipher.final()
  const handle = await open(filename(row),'r+')
  try {
    const {bytesWritten} = await handle.writev([iv,data,cipher.getAuthTag()],index*stride)
    if (bytesWritten !== plain.length+28) throw Error('Incomplete write.')
  } finally { await handle.close() }
}
async function replay(row,count,consume) {
  const file = await open(filename(row),'r'), buf = Buffer.allocUnsafe(stride)
  try {
    for (let i=0; i<count; i++) {
      const n = length(row,i)+28
      const {bytesRead} = await file.read(buf,0,n,i*stride)
      if (bytesRead !== n) throw Error('Incomplete storage record.')
      const data = decrypt(row.seal,buf.subarray(0,n),storageAAD(row.id,i))
      await consume(data)
    }
  } finally { await file.close() }
}
const transcript = () => {
  const hash = createHash('sha256')
  return {push:data=>hash.update(digest(data)),sum:()=>hash.copy().digest()}
}
async function restore(row) {
  const total = (await stat(filename(row))).size
  row.next = total === row.m.size + blocks(row)*28 ? blocks(row) : Math.floor(total/stride)
  requireThat(row.next <= blocks(row))
  const counter = createCounter(row.m.size), hash = transcript()
  await replay(row,row.next,b=>{counter.push(b);hash.push(b)})
  Object.assign(row,{hash,counter})
}

const reservation = row => row.m.size + blocks(row)*28 + 65536
export async function createVault({identity,dir,limit,trial,diskBytes=100*1024**3,clock=now}) {
  if (typeof trial !== 'function' || !Number.isSafeInteger(diskBytes) || diskBytes <= 0) throw Error('Invalid vault policy.')
  const models = new Map(), rows = new Map(), closed = new Map(), testing = new Set()
  // 取消后不留逐会话文件。旧的已签 start 不能在重启后复活，已登记的续传仍然有效。
  const uploadEpoch = randomBytes(16).toString('hex')
  const {sign,machine,privateBox,seal} = identity
  await mkdir(dir,{recursive:true,mode:0o700})
  const record = (id,m) => ({id,dir:join(dir,id),m,seal:key(seal,id,'selora/storage/v1')})
  const acceptance = (row,sig,kind='accepted') => Buffer.from('selora/'+kind+'/v1/'+row.id+'/'+row.sum+'/'+sig)
  async function discard(row,reply) {
    if (row.result || !hashRE.test(row.id)) throw Error('A committed model cannot be discarded.')
    row.failed = true
    row.ahead?.release()
    row.counter = row.transport = row.hash = null
    // 只删本服务已知的暂存文件，绝不递归，也不跟随外部目录。
    for (const name of ['pending.json','weights.sealed','session.json'])
      await unlink(join(row.dir,name)).catch(e=>{if (e.code !== 'ENOENT') throw e})
    await rmdir(row.dir)
    rows.delete(row.id)
    if (row.m?.expires >= clock()) closed.set(row.id,{expires:row.m.expires,reply})
  }
  for (const id of await readdir(dir)) {
    if (!hashRE.test(id)) continue
    if (!(await lstat(join(dir,id))).isDirectory()) throw Error('Invalid storage directory.')
    const read = async name => JSON.parse(await readFile(join(dir,id,name),'utf8'))
    const files = await readdir(join(dir,id))
    if (!files.includes('session.json')) {
      if (files.includes('result.json')) throw Error('Missing upload manifest.')
      if (files.every(x=>x === 'weights.sealed' || x === 'session.tmp')) {
        await unlink(join(dir,id,'session.tmp')).catch(e=>{if (e.code!=='ENOENT') throw e})
        await discard({id,dir:join(dir,id)})
      }
      continue
    }
    const {manifest:m,signature,recovery} = await read('session.json'), bytes = manifestBytes(m)
    if (digest(bytes).toString('hex') !== id || m.machine !== machine || !await authentic(m.owner,bytes,signature))
      throw Error('The key or upload manifest does not match the storage volume.')
    const row = record(id,m)
    if (files.includes('result.json')) {
      const {sum,result} = await read('result.json')
      const card = await verifyCard(result,machine)
      row.sum = sum
      if (card.owner !== m.owner || card.params !== m.params ||
          !await authentic(machine,acceptance(row,result.signature),result.accepted))
        throw Error('The storage record is invalid.')
      row.result = result
      if ((await stat(filename(row))).size !== m.size + blocks(row)*28)
        throw Error('A sealed model is incomplete.')
      // 在接受流量前验证第一块，避免只核对签名钥匙而漏掉封存域或路径变更。
      await replay(row,1,()=>{})
      models.set(card.commitment,row)
    } else if (m.expires >= clock() && files.includes('weights.sealed')) {
      row.recovery = recovery
      row.transport = transport(privateBox,id,m.client)
      row.written = (await stat(filename(row))).size
    } else { await discard(row); continue }
    rows.set(id,row)
  }

  async function sweep() {
    for (const [id,entry] of closed) if (entry.expires < clock()) closed.delete(id)
    for (const r of rows.values()) if (!r.result && !r.work && (r.failed || r.m.expires < clock())) {
      r.work = discard(r)
      try { await r.work } finally { r.work = null }
    }
  }
  function reserved() {
    let bytes = 0
    for (const row of rows.values()) bytes += reservation(row)
    return bytes
  }
  async function capacity() {
    const fs = await statfs(dir)
    let free = fs.bavail * fs.bsize - 1024**3
    for (const row of rows.values()) if (!row.result) free -= Math.max(0,reservation(row)-(row.written || 0))
    const room = Math.min(free,diskBytes-reserved())-65536
    return Math.max(0,Math.min(limit,Math.floor(room/stride)*BLOCK))
  }
  function validateVersion(m,params) {
    if (!m.previous) return
    const orig = models.get(m.previous)?.result.card
    requireThat(orig && orig.owner === m.owner,403,'incorrect_owner','The previous model must belong to the signing wallet.')
    requireThat(orig.params === params,409,'incorrect_supply','The parameter count must equal the original token supply.')
  }
  async function start({manifest:m,signature,recovery}) {
    requireThat(m && Object.keys(m).length === 8 && typeof m.owner === 'string' && typeof m.client === 'string' && hashRE.test(m.client) &&
      typeof m.nonce === 'string' && hashRE.test(m.nonce) && m.machine === machine &&
      typeof m.previous === 'string' && (!m.previous || hashRE.test(m.previous)) &&
      Number.isSafeInteger(m.expires) && m.expires >= clock() && m.expires <= clock()+86520 &&
      Number.isSafeInteger(m.size) && m.size >= 24 && typeof m.params === 'string' && /^[1-9]\d{0,13}$/.test(m.params))
    const bytes = manifestBytes(m), id = digest(bytes).toString('hex')
    requireThat(await authentic(m.owner,bytes,signature),403,'invalid_signature','The wallet signature is invalid.')
    if (recovery !== undefined) {
      requireThat(recovery && typeof recovery.id === 'string' && hashRE.test(recovery.id) && !m.previous &&
        recovery.card?.owner === m.owner && recovery.card.params === m.params && recovery.card.machine === machine &&
        typeof recovery.accepted === 'string',409,'invalid_recovery','The recovery record does not match this owner or machine.')
      recovery = {id:recovery.id,card:recovery.card,signature:recovery.signature,accepted:recovery.accepted}
    }
    validateVersion(m,m.params)
    await sweep()
    requireThat(!rows.has(id) && !closed.has(id),409,'used_session','The upload session already exists.')
    requireThat(m.nonce.startsWith(uploadEpoch),409,'stale_session','Start a new upload after a machine restart.')
    requireThat(closed.size < 16384,429,'busy','The machine has reached its daily session limit.')
    requireThat(m.size <= await capacity(),413,'model_too_large','The file exceeds the available model capacity.')
    requireThat([...rows.values()].filter(r=>!r.result).length < 4,429,'busy','The machine has reached its active upload limit.')
    const row = record(id,m)
    row.recovery = recovery
    row.transport = transport(privateBox,id,m.client)
    await mkdir(row.dir,{mode:0o700})
    try {
      await writeFile(filename(row),'',{flag:'wx',mode:0o600})
      const temp = join(row.dir,'session.tmp')
      await writeFile(temp,JSON.stringify({manifest:m,signature,recovery}),{flag:'wx',mode:0o600,flush:true})
      await rename(temp,join(row.dir,'session.json'))
      await restore(row)
      rows.set(id,row)
    } catch (err) {
      await unlink(join(row.dir,'session.tmp')).catch(e=>{if (e.code!=='ENOENT') throw e})
      await discard(row)
      throw err
    }
    return {id,next:0}
  }
  async function processBlock(row,index,data) {
    requireThat(row.m.expires >= clock(),404,'unknown_upload','The upload session is unavailable or has expired.')
    if (index === 'resume' && row.result) return {next:blocks(row),result:row.result}
    requireThat(!row.result && !row.failed,409,'closed_upload','The upload session is closed.')
    if (!row.counter) await restore(row)
    if (index === 'resume') return {next:row.next}
    if (index !== 'finish') {
      requireThat(row.next < blocks(row) && String(row.next) === index,409,'invalid_sequence','The block sequence number is incorrect.')
      const plain = receive(row,index,data,length(row,row.next))
      try {
        row.counter.push(plain)
        await persist(row,row.next,plain)
        row.written = row.next*stride + plain.length + 28
        row.hash.push(plain)
      } catch (err) {
        row.counter = null
        if (err.code === 'INVALID_GGUF') row.failed = true
        throw err
      }
      return {next:++row.next}
    }
    requireThat(row.next === blocks(row),409,'incomplete_upload','The model upload is incomplete.')
    const sum = row.hash.sum()
    requireThat(timingSafeEqual(receive(row,index,data,32),sum),409,'incorrect_digest','The file does not match the uploaded blocks.')
    const {params,commitment} = row.counter.finish()
    row.sum = sum.toString('hex')
    row.counter = row.transport = row.hash = null
    requireThat(row.m.params === params,409,'incorrect_params','The declared parameter count is incorrect.')
    validateVersion(row.m,params)
    const original = models.get(commitment)
    if (original) {
      const {card,signature} = original.result
      if (card.owner !== row.m.owner || original.sum !== row.sum) {
        const accepted = sign(acceptance(row,signature,'duplicate'))
        throw Object.assign(Error('The weights have already been sealed.'),{status:409,code:'duplicate_model',
          duplicate:{commitment,card,signature,accepted}})
      }
      const reply = {commitment,card,signature,accepted:sign(acceptance(row,signature)),restored:true}
      await discard(row,{next:blocks(row),result:reply})
      return reply
    }
    if (testing.has(commitment)) {
      await restore(row)
      row.transport = transport(privateBox,row.id,row.m.client)
      requireThat(false,429,'upload_busy','The same model is undergoing a loading check.')
    }
    testing.add(commitment)
    row.abort = new AbortController()
    try {
      if (row.recovery) {
        const {id,signature,accepted}=row.recovery
        const card = await verifyCard(row.recovery,machine).catch(()=>null)
        requireThat(card && card.owner === row.m.owner && card.params === params && card.commitment === commitment &&
          await authentic(machine,acceptance({id,sum:row.sum},signature),accepted),
          409,'invalid_recovery','The signed recovery record does not match the uploaded file.')
      }
      await trial(row.m.size,signal=>materializeRow(row,signal),row.abort.signal)
      row.abort.signal.throwIfAborted()
      requireThat(row.m.expires >= clock(),404,'unknown_upload','The upload session has expired.')
      row.committing = true
      return await commit(row,params,commitment)
    } finally { testing.delete(commitment) }
  }
  async function commit(row,params,commitment) {
    const card = row.recovery?.card ?? {v:1,commitment,params,owner:row.m.owner,machine,at:clock()}
    const signature = row.recovery?.signature ?? sign(digest(cardBytes(card)))
    const result = {card,signature,accepted:sign(acceptance(row,signature)),...(row.recovery && {commitment,restored:true})}
    const file = await open(filename(row),'r+')
    try { await file.sync() } finally { await file.close() }
    const tmp = join(row.dir,'pending.json')
    await writeFile(tmp,JSON.stringify({sum:row.sum,result}),{flush:true,mode:0o600})
    await rename(tmp,join(row.dir,'result.json'))
    row.result = result
    models.set(commitment,row)
    return result
  }
  async function cancel(row,{owner,signature}) {
    requireThat(owner === row.m.owner && await authentic(owner,cancelBytes(row.id,row.m),signature),
      403,'invalid_signature','The upload owner must sign the cancellation.')
    for (;;) {
      requireThat(!row.result && !row.committing,409,'closed_upload','The upload session is closed.')
      if (!row.work) break
      row.abort?.abort()
      await row.work.catch(()=>{})
    }
    if (rows.has(row.id)) {
      row.work = discard(row)
      try { await row.work } finally { row.work = null }
    }
    return {id:row.id,canceled:true}
  }
  // 只为通过认证的相邻后块等一次。超时、前块失败或断线都不越过缺口写盘。
  async function waitForPrevious(row,index,body,signal) {
    requireThat(!row.ahead,429,'upload_busy','Another block is awaiting its predecessor.')
    receive(row,index,body,length(row,row.next+1))
    const {promise,resolve:release} = Promise.withResolvers()
    row.ahead = {previous:String(row.next),release}
    const timer = setTimeout(release,15000)
    signal.addEventListener('abort',release,{once:true})
    try {
      if (!signal.aborted) await promise
      requireThat(!signal.aborted && rows.get(row.id) === row && !row.failed && String(row.next) === index,
        409,'invalid_sequence','The block sequence number is incorrect.')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort',release)
      row.ahead = null
    }
  }
  // 配额预留串行；不同上传可独立写块或取消，试载仍走推理队列。
  let starting = false
  async function upload(id,index,body,windowSignal) {
    if (!id) {
      requireThat(!starting,429,'upload_busy','Another upload is starting.')
      starting = true
      try { return await start(body) } finally { starting = false }
    }
    const row = rows.get(id), old = closed.get(id)
    if (!row && index === 'resume' && old?.reply && old.expires >= clock()) return old.reply
    requireThat(row,404,'unknown_upload','The upload session is unavailable or has expired.')
    if (index === 'cancel') return cancel(row,body)
    if (windowSignal && row.transport && row.counter && row.m.expires >= clock() &&
        row.next+1 < blocks(row) && String(row.next+1) === index)
      await waitForPrevious(row,index,body,windowSignal)
    if (index === 'resume') requireThat(!row.ahead,429,'upload_busy','An upload block is still pending.')
    requireThat(!row.work,429,'upload_busy','Another block is being committed. Resume the upload after a delay.')
    row.work = processBlock(row,index,body).catch(async err=>{
      if (!row.result && (row.failed || err.code === 'INVALID_GGUF' || row.m.expires < clock() ||
          index === 'finish' && !row.counter && row.sum)) await discard(row)
      throw err
    })
    try { return await row.work } finally {
      row.work = null
      if (row.ahead?.previous === index) row.ahead.release()
    }
  }
  async function materializeRow(row,signal) {
    const hash = transcript()
    if (process.platform !== 'linux' || (await statfs('/dev/shm')).type !== 0x01021994)
      throw Error('Inference requires Linux tmpfs.')
    // Linux O_TMPFILE 不创建目录项，崩溃后最后一个文件描述符关闭时即释放。
    const tmp = await open('/dev/shm',0o20200000 | constants.O_RDWR,0o600)
    try {
      await replay(row,blocks(row),async data => { signal?.throwIfAborted(); hash.push(data); await tmp.writeFile(data) })
      if (hash.sum().toString('hex') !== row.sum) throw Error('The sealed model is invalid.')
      return {path:'/proc/'+process.pid+'/fd/'+tmp.fd,cleanup:()=>tmp.close()}
    } catch (e) { await tmp.close(); throw e }
  }
  const materialize = (commitment,signal)=>materializeRow(models.get(commitment),signal)
  return {models,capacity,upload,materialize,sweep,uploadEpoch,reserved}
}
