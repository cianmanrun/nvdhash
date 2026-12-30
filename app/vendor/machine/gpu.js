import { b64, bytes, chain, ecdsa, equal, fields, hash, one, pem } from './cert.js'
import { hashRE, hex, sha, utf8 } from './wire.js'

// NVIDIA SDK src/internal/certs.h 中 Device Identity CA 的 SPKI SHA-256。
const root = 'a90c4eb5acfd3e3d03a25db6a26b84f720ad0503196c627c21ddd48dd85b06a4'
const check = ok => { if (!ok) throw Error('The NVIDIA GPU attestation is invalid.') }
const text = b => new TextDecoder('utf-8',{fatal:true}).decode(b)
const json = b => JSON.parse(text(b))
function unpack(bundles,kind) {
  check(Array.isArray(bundles) && bundles.length === 1)
  const {vendor,format,evidence} = bundles[0]
  check(vendor === 'nvidia' && format === 'nvidia-nvattest-' + kind + '-json-v1' &&
    typeof evidence === 'string' && evidence.length <= 262144)
  return bytes(evidence)
}

export const gpuChallenge = async binding => hex(await hash('SHA-256',utf8('selora/gpu/nonce/v1\0'),binding))
export const gpuReport = async (binding,fresh) => hash('SHA-512',utf8('selora/machine/attest/gpu/v1\0'),
  binding,await sha(unpack(fresh,'collect-evidence')))

// 只在已重放 RTMR3 的启动事件上使用。nvattest local 的 detached EAT 没有厂商签名。
export async function gpuBoot(boot,log) {
  const raw = unpack(boot,'boottime')
  const events = log.filter(x => ['gpu-policy-hash','gpu-attestation','system-ready'].includes(x.event))
  check(events.map(x => x.event).join('/') === 'gpu-policy-hash/gpu-attestation/system-ready')
  const policy = events[0].event_payload
  check(policy === hex(await sha(utf8('{}'))) || policy === hex(await sha(utf8('{"attest_gpu":true}'))))
  const e = json(bytes(events[1].event_payload))
  check(e.version === 3 && e.provider === 'nvidia' && e.devices === 1 && e.cc_mode === 'on' &&
    e.devtools === false && e.dbgstat === 'disabled' && e.secboot === true &&
    e.evidence_sha256 === hex(await sha(raw)))
  const {result_code,claims} = json(raw)
  check(result_code === 0 && Array.isArray(claims) && claims.length === 1)
  const c = claims[0], get = name => c['x-nvidia-gpu-' + name]
  check(c['x-nvidia-device-type'] === 'gpu' && c.hwmodel === 'GH100 A01 GSP BROM' &&
    typeof c.ueid === 'string' && /^[1-9][0-9]{0,49}$/.test(c.ueid) && typeof c.eat_nonce === 'string' &&
    hashRE.test(c.eat_nonce) && c.secboot === true && c.dbgstat === 'disabled' && c.measres === 'success' &&
    [undefined,'mpt','spt'].includes(get('mode')) && get('arch-check') === true &&
    get('vbios-index-no-conflict') === true && c['x-nvidia-mismatch-measurement-records'] === null)
  for (const prefix of ['attestation-report','driver-rim','vbios-rim']) {
    const cert = get(prefix + '-cert-chain')
    check(cert['x-nvidia-cert-status'] === 'valid' && cert['x-nvidia-cert-ocsp-status'] === 'good' &&
      cert['x-nvidia-cert-ocsp-response-valid'] === true && cert['x-nvidia-cert-revocation-reason'] === null)
    const checks = prefix === 'attestation-report' ? ['parsed','nonce-match','cert-chain-fwid-match'] :
      ['fetched','measurements-available','version-match']
    for (const name of [...checks,'signature-verified']) check(get(prefix + '-' + name) === true)
  }
  return {ueid:c.ueid,driver:get('driver-version'),vbios:get('vbios-version'),mode:get('mode')}
}

// 仅支持 Hopper SPDM 1.1 的签名 GET_MEASUREMENTS，单卡、全量测量、slot 0。
function opaque(report,nonce) {
  check(hex(report.subarray(0,4)) === '11e001ff' && hex(report.subarray(4,36)) === nonce &&
    hex(report.subarray(36,41)) === '0011600000' && report[41] === 64)
  const view = new DataView(report.buffer,report.byteOffset,report.length)
  const u16 = i => view.getUint16(i,true)
  const length = u16(42) + report[44] * 65536
  check(length === 64 * 55)
  for (let i = 0; i < 64; i++) {
    const p = 45 + i * 55
    check(report[p] === i + 1 && report[p+1] === 1 && u16(p+2) === 51 && u16(p+5) === 48)
  }
  let p = 45 + length + 32
  check(p + 2 + u16(p) === report.length)
  const result = new Map()
  p += 2
  // 新固件的附加数据带 12 字节头："NVDAOD"、profile 0、主版本 2，每项在类型后多 2 字节的值类型。
  // 格式见 NVIDIA attestation-sdk 的 spdm_opaque_data_parser。旧固件没有头，每项只有类型和长度。
  const tagged = report.length - p >= 12 && hex(report.subarray(p,p+6)) === '4e5644414f44'
  if (tagged) {
    check(u16(p+6) === 0 && report[p+8] === 2 && u16(p+10) === 0)
    p += 12
  }
  const head = tagged ? 6 : 4
  while (p < report.length) {
    check(p + head <= report.length)
    const tag = u16(p), size = u16(p + head - 2)
    p += head
    check(!result.has(tag) && p + size <= report.length)
    result.set(tag,report.subarray(p,p+size))
    p += size
  }
  result.tagged = tagged
  return result
}

export async function gpuDevice(fresh,nonce) {
  const list = json(unpack(fresh,'collect-evidence'))
  check(Array.isArray(list) && list.length === 1 && list[0].arch === 'HOPPER' && list[0].nonce === nonce)
  const path = pem(text(b64(list[0].certificate))), [leaf,issuer] = path
  check(path.length === 5 && leaf.cn === 'GH100 A01 GSP FMC LF' && issuer.cn === 'GH100 A01 GSP BROM')
  await chain(path,root)
  const data = b64(list[0].evidence), report = data.subarray(0,-96)
  check(await ecdsa(leaf.spki,data.subarray(-96),report))
  const values = opaque(report,nonce), vb = values.get(6), flag = values.get(36)
  const fwid = fields(one(leaf.ext.get('2.23.133.5.4.1'),48)).at(-1)
  const [alg,digest] = fields(one(fwid.raw,48))
  check(hex(alg.raw) === '0609608648016503040202' && digest.tag === 4 && digest.v.length === 48 &&
    equal(digest.v,values.get(20)))
  const driver = text(values.get(3)).replace(/\0+$/,'')
  check(/^[0-9]+(?:\.[0-9]+){1,2}$/.test(driver) && vb.length === 8)
  const vbios = [3,2,1,0,4].map(i => hex(vb.subarray(i,i+1))).join('.').toUpperCase()
  // 旧固件没有 FEATURE_FLAG。新固件只接受 MPT/SPT，不接受 PPCIe 或未知模式。
  if (flag) check(flag.length === 2 && flag[0] <= 1 && flag[1] === 0)
  else check(!values.tagged && !values.has(34))
  return {ueid:BigInt('0x'+hex(leaf.serial)).toString(),driver,vbios,mode:flag && ['mpt','spt'][flag[0]]}
}

export async function verifyGpu({boot,fresh},log,nonce) {
  const prior = await gpuBoot(boot,log), current = await gpuDevice(fresh,nonce)
  check(prior.ueid === current.ueid && prior.driver === current.driver && prior.vbios === current.vbios &&
    (prior.mode === undefined || prior.mode === current.mode))
}
