import { unbase58 } from '../../app/pool/wire.mjs'
import { isMint } from '../../server/common.mjs'

const hash = h => String(h).replace(/^0x/i,'').toLowerCase()
const dstackFields = new Set(['publicKey','address','composeHash','mint','appId','bootHash','simulator','simulatorRoot','platform'])
const vmFields = new Set(['publicKey','address','platform','vmHash','gpu','gpuUeid','mint'])
const key = s => isMint(s) && unbase58(s).length === 32 && !/^1+$/.test(s)

function dstack({publicKey,address,composeHash,mint,appId,bootHash,simulator,simulatorRoot}) {
  const url = new URL(address)
  if (!isMint(publicKey) || !/^[a-f\d]{64}$/.test(hash(composeHash)) || url.username || url.password || !/^[\w.:[\]-]+$/.test(url.host) ||
    (url.protocol !== 'https:' && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url.origin)) || (mint && !isMint(mint))) throw Error('Invalid machine')
  if (appId && !/^[a-f\d]{40}$/.test(appId) || bootHash && !/^[a-f\d]{64}$/.test(bootHash) ||
    simulator && !/^[a-f\d]{64}$/.test(simulatorRoot)) throw Error('Invalid machine policy')
  return { publicKey,address:url.origin,composeHash:hash(composeHash),mint:mint || null,appId,bootHash,
    ...(simulator===true ? {simulator:true,simulatorRoot} : {}) }
}

// 与 requestVmEvidence 和 vmPolicy 一致。UEID 不经 Number 转换。
function vm({publicKey,address,platform,vmHash,gpu,gpuUeid,mint},site) {
  const url = new URL(address)
  if (address !== url.origin || url.protocol !== 'https:' || url.hostname.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname) ||
      url.hostname.endsWith('.localhost') || url.host.replace(/^www\./,'') === site.host.replace(/^www\./,'') ||
      !key(publicKey) || (mint !== null && !key(mint)) ||
      typeof vmHash !== 'string' || !/^[0-9a-f]{64}$/.test(vmHash) || gpu !== 'nvidia' ||
      typeof gpuUeid !== 'string' || !/^[1-9][0-9]{0,49}$/.test(gpuUeid)) throw Error('Invalid VM policy')
  return {publicKey,address,platform,vmHash,gpu,gpuUeid,mint}
}

export function registry(rows,origin='https://seloradark.com') {
  if (!Array.isArray(rows)) throw Error('Invalid machine list')
  const pins = rows.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Invalid machine')
    const isVm = row.platform === 'tdx-vm', fields = isVm ? vmFields : dstackFields
    const names = Object.keys(row)
    if (names.some(name=>!fields.has(name)) || (isVm ? names.length !== fields.size :
        row.platform !== undefined && row.platform !== 'dstack')) throw Error('Invalid machine policy')
    return isVm ? vm(row,new URL(origin)) : dstack(row)
  })
  for (const p of pins) if (p.platform === 'tdx-vm' &&
      pins.some(m=>m!==p && (m.publicKey===p.publicKey || m.address===p.address))) throw Error('Duplicate VM identity or origin')
  return pins
}
