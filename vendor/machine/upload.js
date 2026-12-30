import { attest } from './verify.js'
import { inspect } from './inspect.js'
import { BLOCK, utf8, hex, unhex, sha, authentic, manifestBytes, cancelBytes, b64, info, now, aad, verifyCard } from './wire.js'

const random = n => crypto.getRandomValues(new Uint8Array(n))
async function api(base, path, body, signal) {
  const binary = body instanceof Uint8Array
  const response = await fetch(base.replace(/\/$/, '') + path, {
    method: body ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
    headers: body ? {'Content-Type': binary ? 'application/octet-stream' : 'application/json'} : {},
    body: binary ? body : JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(Error(data.error.message), {code:data.error.code,status:response.status,
    ...(data.error.code === 'duplicate_model' && {proof:data.error})})
  return data
}
export async function preflight(base, file, signal) {
  const {maxBytes,uploadEpoch} = await api(base, '/status', undefined, signal)
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw Error('Machine capacity is unavailable.')
  const meta = await inspect(file, {maxBytes})
  if (typeof uploadEpoch === 'string' && /^[a-f0-9]{32}$/.test(uploadEpoch)) meta.uploadEpoch = uploadEpoch
  return meta
}
async function openSession({machine,box}, {params,size,uploadEpoch}, {owner,signMessage,previous = ''}) {
  const pair = await crypto.subtle.generateKey('X25519', false, ['deriveBits'])
  const client = hex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const nonce = uploadEpoch ? uploadEpoch+hex(random(16)) : hex(random(32))
  const manifest = {machine,owner,client,nonce,size,params,previous,expires:now()+86400}
  const bytes = manifestBytes(manifest), id = hex(await sha(bytes))
  const signed = await signMessage(bytes)
  const signature = b64(signed.signature ?? signed)
  if (!await authentic(owner,bytes,signature)) throw Error('The wallet signature is invalid.')
  const peer = await crypto.subtle.importKey('raw', unhex(box), 'X25519', false, [])
  const secret = await crypto.subtle.deriveBits({name:'X25519',public:peer}, pair.privateKey, 256)
  const input = await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveKey'])
  const key = await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:unhex(id),info},input,
    {name:'AES-GCM',length:256},false,['encrypt'])
  return {id,manifest,signature,box,key}
}

export async function packet({key,id}, index, bytes) {
  const iv = random(12)
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(id,index)},key,bytes)
  const out = new Uint8Array(12 + encrypted.byteLength)
  out.set(iv); out.set(new Uint8Array(encrypted),12)
  return out
}

export async function cancel(base, {session,owner,signMessage,policy,signal}) {
  const {machine,box} = await attest(base,policy)
  const {id,manifest:m} = session
  if (m.owner !== owner || machine !== m.machine || box !== session.box || id !== hex(await sha(manifestBytes(m))))
    throw Error('The owner or machine does not match the upload session.')
  const bytes = cancelBytes(id,m), signed = await signMessage(bytes)
  const signature = b64(signed.signature ?? signed)
  if (!await authentic(owner,bytes,signature)) throw Error('The wallet signature is invalid.')
  const reply = await api(base,'/upload/'+id+'/cancel',{owner,signature},signal)
  if (reply.id !== id || reply.canceled !== true) throw Error('Upload cancellation was not confirmed.')
  return reply
}

async function transfer(base,file,state,next,options) {
  const {signal,onProgress,uploadWindow=2} = options
  const count = Math.ceil(file.size/BLOCK), hashes = new Uint8Array(count*32)
  const abort = new AbortController(), stop = signal ? AbortSignal.any([signal,abort.signal]) : abort.signal
  const pending = []
  let width = 1
  async function confirm() {
    const reply = await pending.shift()
    stop.throwIfAborted()
    if (reply.next === next+1 && uploadWindow === 2 && reply.uploadWindow === 2) width = 2
    await onProgress?.(Math.min(file.size,reply.next*BLOCK),file.size)
  }
  try {
    for (let i=0;i<count;i++) {
      stop.throwIfAborted()
      const end = Math.min(file.size,(i+1)*BLOCK)
      const chunk = new Uint8Array(await file.slice(i*BLOCK,end).arrayBuffer())
      hashes.set(await sha(chunk),i*32)
      // 续传仍复算本地前缀。首个新块单发，旧镜像没有窗口声明，始终串行。
      if (i < next) { await onProgress?.(end,file.size); continue }
      const body = await packet(state,i,chunk)
      stop.throwIfAborted()
      const path = '/upload/'+state.id+'/'+i+(width === 2 ? '?window=2' : '')
      pending.push(api(base,path,body,stop).then(reply=>{
        if (reply.next !== i+1) throw Error('The upload block was not confirmed.')
        return reply
      }).catch(e=>abort.abort(e)))
      // 即使后块先收到响应也只按连续确认顺序推进。
      if (pending.length === width) await confirm()
    }
    while (pending.length) await confirm()
    stop.throwIfAborted()
    return sha(hashes)
  } finally {
    abort.abort()
    await Promise.allSettled(pending)
  }
}

export async function upload(base, file, options) {
  const {signal,policy,owner,onSession,session,previous = ''} = options
  const peer = await attest(base, policy)
  const meta = session ? await inspect(file) : await preflight(base,file,signal)
  if (!meta.fits) throw Error(meta.reason)
  const state = session ?? await openSession(peer,meta,options)
  const {id,manifest:m,signature} = state
  if (peer.machine !== m.machine || peer.box !== state.box || m.owner !== owner ||
      m.previous !== previous || m.params !== meta.params || m.size !== file.size || m.expires < now())
    throw Error('The file, owner or machine does not match the upload session.')
  if (!session) await onSession?.(state)
  const path = '/upload/' + id
  const start = async()=>{
    const ack = await api(base,'/upload/start',{manifest:m,signature,recovery:options.recovery},signal)
    if (ack.id !== id || ack.next !== 0) throw Error('The upload session was not confirmed.')
  }
  let next = 0, saved
  try {
    if (session) ({next,result:saved} = await api(base,path+'/resume',{},signal))
    else await start()
  } catch (err) {
    if (!session || err.code !== 'unknown_upload') throw err
    await start()
  }
  const count = Math.ceil(file.size/BLOCK)
  if (!Number.isInteger(next) || next < 0 || next > count || (saved && next !== count))
    throw Error('The upload offset is invalid.')
  const digest = await transfer(base,file,state,next,options)
  let result = saved
  if (!result) try {
    result = await api(base,path+'/finish',await packet(state,'finish',digest),signal)
  } catch (e) {
    if (e.code !== 'duplicate_model') throw e
    const {commitment,signature,accepted} = e.proof
    const card = await verifyCard(e.proof,peer.machine)
    if (commitment !== card.commitment || card.params !== meta.params ||
        !await authentic(peer.machine,utf8('selora/duplicate/v1/'+id+'/'+hex(digest)+'/'+signature),accepted))
      throw Error('The duplicate certificate does not match this upload.')
    delete e.proof
    throw Object.assign(e,{commitment,card,signature})
  }
  const card = await verifyCard(result,peer.machine)
  if (card.owner !== owner || card.params !== meta.params ||
      !await authentic(peer.machine,utf8('selora/accepted/v1/'+id+'/'+hex(digest)+'/'+result.signature),result.accepted))
    throw Error('The certificate does not match this upload.')
  // 后端只接收固定两字段，恢复记录由调用方另存，不能混进发行 JSON。
  const signed = {card,signature:result.signature}
  await options.onRecovery?.({id,...signed,accepted:result.accepted})
  if (result.restored) Object.defineProperties(signed,{restored:{value:true},commitment:{value:card.commitment}})
  return signed
}
