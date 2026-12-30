import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { base58, hashRE, unbase58 } from './client/wire.js'
import { gpuChallenge, gpuReport } from './client/gpu.js'
import { collectGpu, gpuMode } from './vm-gpu.mjs'
import { tsm } from './vm-tsm.mjs'

const roles = ['sign','upload','seal']
const invalid = () => Error('The VM identity is incomplete, damaged or insecure.')
const raw = key => createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32)
function privateKey(seed,oid) {
  const der = Buffer.concat([Buffer.from('302e020100300506032b65'+oid+'04220420','hex'),seed])
  try { return createPrivateKey({key:der,format:'der',type:'pkcs8'}) }
  finally { der.fill(0) }
}

async function write(path,data) {
  const file = await open(path,'wx',0o600)
  try { await file.writeFile(data); await file.sync() }
  finally { await file.close() }
}

async function read(path) {
  const file = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = await file.stat()
    if (!st.isFile() || st.size !== 32 || st.nlink !== 1 || st.uid !== process.getuid() ||
        (st.mode & 0o7777) !== 0o600) throw invalid()
    const data = await file.readFile()
    if (data.length !== 32) throw invalid()
    return data
  } finally { await file.close() }
}

function checksum(keys) {
  const hash = createHash('sha256').update('selora/vm/keys/v1\0')
  for (const key of keys) hash.update(key)
  return hash.digest()
}

// 只在空卷创建。外部校验记录也能识别整个密钥目录意外丢失，不能防止 root 替换整卷。
export async function vmKeys(dir) {
  const keys = [], home = join(dir,'.vm-keys'), marker = join(dir,'.vm-identity')
  try {
    await mkdir(dir,{recursive:true,mode:0o700})
    const parent = await lstat(dir)
    if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o022)) throw invalid()
    if (!(await readdir(dir)).length) {
      await mkdir(home,{mode:0o700})
      for (const role of roles) {
        const seed = randomBytes(32)
        keys.push(seed)
        await write(join(home,role),seed)
      }
      await write(marker,checksum(keys))
      for (const path of [home,dir]) {
        const handle = await open(path,'r')
        try { await handle.sync() } finally { await handle.close() }
      }
      for (const key of keys) key.fill(0)
      keys.length = 0
    }
    const st = await lstat(home)
    if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o7777) !== 0o700) throw invalid()
    for (const role of roles) keys.push(await read(join(home,role)))
    if (!checksum(keys).equals(await read(marker)) || keys.some((k,i)=>!k.some(Boolean) ||
      keys.slice(i+1).some(other=>k.equals(other)))) throw invalid()
    const signer = privateKey(keys[0],'70'), privateBox = privateKey(keys[1],'6e')
    return {machine:base58(raw(signer)),box:raw(privateBox).toString('hex'),privateBox,
      seal:Buffer.from(keys[2]),sign:bytes=>sign(null,bytes,signer).toString('base64')}
  } catch { throw invalid() }
  finally { for (const key of keys) key.fill(0) }
}

export async function vmIdentity(env) {
  const gpu = env.SELORA_GPU_ATTEST === '1'
  if (env.SELORA_SIM_SOCKET || (env.NODE_ENV === 'production' && !gpu) ||
      env.INFERENCE_DEVICE === 'cuda' && !gpu) throw Error('The VM attestation configuration is invalid.')
  const quote = tsm(env)
  if (gpu) await gpuMode()
  const keys = await vmKeys(env.DATA_DIR || './data')
  const {machine,box,privateBox} = keys, peer = raw(privateBox)
  const pub = unbase58(machine)
  let tail = Promise.resolve(), pending = 0
  async function prove(nonce) {
    const binding = createHash('sha512').update('selora/machine/attest/v1\0')
      .update(pub).update(peer).update(nonce,'hex').digest()
    const fresh = gpu && await collectGpu(await gpuChallenge(binding))
    const report = gpu ? Buffer.from(await gpuReport(binding,fresh)) : binding
    const q = await quote(report)
    const proof = {machine,box,request_nonce:nonce,report_data:report.toString('hex'),simulator:false,
      intel_quote:q.toString('hex'),event_log:[],platform:'tdx-vm'}
    if (gpu) proof.gpu = {fresh}
    return proof
  }
  async function attest(nonce) {
    if (typeof nonce !== 'string' || !hashRE.test(nonce)) throw Error('The attestation nonce is invalid.')
    if (pending >= 2) throw Error('VM attestation is busy.')
    pending++
    const job = tail.then(()=>prove(nonce))
    tail = job.catch(()=>{})
    try { return await job } finally { pending-- }
  }
  await attest(randomBytes(32).toString('hex'))
  return {...keys,attest}
}
