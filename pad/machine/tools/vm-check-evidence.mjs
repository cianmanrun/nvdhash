import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { b64, ecdsa, equal, hex, pem } from '../client/cert.js'
import { tdx, tdxFailure } from '../client/cpu.js'
import { gpuDevice } from '../client/gpu.js'
import { vmHash } from '../client/verify.js'
import { checkMode, gpuBundles } from '../vm-gpu.mjs'

// 固定值只用于检查探测结果，不能用于登记或证明本次连接。
const report = Uint8Array.from({length:64}, (_,i) => i)
const nonce = hex(report.subarray(0,32))
async function input(dir,name,max) {
  const path = join(dir,name)
  if (!(await lstat(path)).isFile()) throw Error()
  const file = await open(path,'r')
  try {
    const {size} = await file.stat()
    if (!size || size>max) throw Error()
    const buf = Buffer.alloc(size+1)
    if ((await file.read(buf)).bytesRead!==size) throw Error()
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf.subarray(0,size))
  } finally { await file.close() }
}

// 仅对 gpuDevice 已拒绝的原件定位原因，不用文件自报的 nonce 重试。
async function gpuFailure(fresh,error) {
  try {
    const list = JSON.parse(Buffer.from(fresh[0].evidence,'hex'))
    if (!Array.isArray(list) || list.length!==1) return 'single device required'
    const row = list[0]
    if (row?.arch!=='HOPPER') return 'HOPPER architecture required'
    if (row.nonce!==nonce) return 'probe nonce mismatch'
    if (!row.certificate || error?.message==='Invalid attestation certificate.') return 'device certificate chain'
    const path = pem(new TextDecoder().decode(b64(row.certificate)))
    if (path.length!==5 || path[0].cn!=='GH100 A01 GSP FMC LF' || path[1].cn!=='GH100 A01 GSP BROM')
      return 'GH100 certificate identity'
    const data = b64(row.evidence)
    if (hex(data.subarray(4,36))!==nonce) return 'SPDM request or nonce mismatch'
    if (!await ecdsa(path[0].spki,data.subarray(-96),data.subarray(0,-96))) return 'SPDM signature'
    return 'SPDM measurements, FWID, versions or mode'
  } catch { return 'invalid device evidence encoding' }
}

export async function checkEvidence(dir) {
  const lines = ['Fixed probe challenges only. Registration requires two fresh challenges.']
  let ok = true, q, fresh
  const check = (pass,label) => {
    if (!pass) ok = false
    lines.push((pass?'PASS ':'FAIL ')+label)
  }
  async function read(name,max) {
    try { return await input(dir,name,max) }
    catch { check(false,name+' missing, unreadable, empty, oversized or invalid UTF-8') }
  }
  const raw = await read('quote.hex',131073)
  if (raw) {
    const value = raw.replace(/\n$/,'')
    if (value.length>=2440 && value.length<=131072 && !(value.length%2) && !/[^0-9a-f]/.test(value))
      q = Uint8Array.from(Buffer.from(value,'hex'))
    check(!!q,'quote.hex length and lowercase hex')
  }
  let tcb = 'unknown', hash = 'unknown'
  if (q) {
    const matches = equal(q.subarray(568,632),report)
    check(matches,'TDX probe report_data')
    let bound
    try {
      bound = await tdx(q)
    } catch (error) {
      const {stage='quote structure or PCK encoding',status} = tdxFailure(error) || {}
      check(false,'TDX '+stage)
      if (stage.endsWith(' TCB')) {
        const value = typeof status==='string' && /^[A-Za-z]{1,64}$/.test(status) ? status : 'unknown'
        lines.push(stage+'='+value)
        if (stage==='platform TCB') tcb = value
      }
    }
    if (bound) {
      check(true,'TDX v4, TD/QE non-debug, PCK chain, QE/AK and quote signatures')
      check(true,'Intel CRLs, QE identity, TDX module and platform TCB')
      tcb = 'UpToDate'
      if (matches && equal(bound,report)) {
        try { hash = await vmHash(q) }
        catch { check(false,'vmHash SHA-256') }
      }
    }
  }
  lines.push('TCB='+tcb,'vmHash='+hash)

  const cc = await read('cc.txt',65536), devtools = await read('devtools.txt',65536)
  if (cc && devtools) {
    let mode = false
    try { mode = checkMode(cc,devtools)===true } catch {}
    check(mode,'CC ON and DevTools OFF (unsigned nvidia-smi snapshot)')
  }
  const json = await read('gpu.json',2**20)
  if (json) {
    try { fresh = gpuBundles(json) } catch {}
    check(!!fresh,'gpu.json nvattest format, result_code=0 and one device')
  }
  let device
  if (fresh) {
    try {
      device = await gpuDevice(fresh,nonce)
      check(true,'NVIDIA GH100 certificate chain, SPDM signature, nonce, FWID and mode')
    } catch (error) { check(false,'NVIDIA '+await gpuFailure(fresh,error)) }
  }
  for (const key of ['ueid','driver','vbios']) lines.push(key+'='+(device?.[key]??'unknown'))
  return {ok:ok && hash!=='unknown' && !!device,lines}
}

if (import.meta.main) {
  if (process.argv.length!==3 || !process.argv[2]) {
    console.error('Usage: node tools/vm-check-evidence.mjs <probe-directory>')
    process.exitCode=2
  } else {
    const {ok,lines} = await checkEvidence(process.argv[2])
    console.log(lines.join('\n'))
    if (!ok) process.exitCode=1
  }
}
