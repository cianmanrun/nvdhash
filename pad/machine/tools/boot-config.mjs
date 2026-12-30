import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { platformPins } from './compose-hash.mjs'

const sha = data => createHash('sha256').update(data).digest('hex')
const os = 'ab7d37e4c0b16cad5131c564787ff17c68d7fa4581d05e1ab1ccbda4d9da77e0'
const id = /^[0-9a-f]{40}$/
// 只支持本项目 CPU manifest v3，app epoch 未钉住。密钥派生 epoch 环境变量不属于此字段。
export function reference({profile,mrs,os_image_hash},raw,composeHash,appId,instanceId) {
  if (os_image_hash!==os || ![[8,16],[4,8]].some(([c,g])=>profile?.cpu_count===c && profile.memory_size===g*2**30) ||
      !id.test(appId) || !id.test(instanceId) || sha(raw)!==composeHash)
    throw Error('Check the OS, CPU profile, approved app-compose digest and application/instance IDs.')
  const cfg=JSON.parse(raw)
  platformPins(cfg)
  if (cfg.manifest_version!=='3' || cfg.no_instance_id!==false || cfg.key_provider!=='kms' ||
      !Array.isArray(cfg.init_script) || cfg.init_script.length || !cfg.docker_compose_file.includes('INFERENCE_DEVICE: cpu\n') ||
      !cfg.docker_compose_file.includes('\n    cpus: '+profile.cpu_count+'\n'))
    throw Error('Unsupported MR configuration.')
  const {mrtd,rtmr0,rtmr1,rtmr2}=mrs
  if (![mrtd,rtmr0,rtmr1,rtmr2].every(v=>typeof v==='string' && /^[0-9a-f]{96}$/.test(v) && !/^0+$/.test(v)))
    throw Error('Expected four SHA-384 measurement values.')
  // dstack-types::MrConfigV3，键已按 JCS 排序，字段类型和字母表固定。
  const document=JSON.stringify({app_id:appId,compose_hash:composeHash,init_script_hashes:[],
    instance_id:instanceId,key_provider:'kms',key_provider_id:cfg.key_provider_id,version:3})
  const config='03'+sha('dstack-mr-config-v3:\0'+document)+'00'.repeat(15)
  return {MRTD:mrtd,MRCONFIGID:config,MROWNER:'00'.repeat(48),MROWNERCONFIG:'00'.repeat(48),
    RTMR0:rtmr0,RTMR1:rtmr1,RTMR2:rtmr2}
}
if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const [vm,file,approved,app,instance,...extra]=process.argv.slice(2)
  if (!instance || extra.length) throw Error('Expected REFERENCE_JSON COMPOSE_JSON APPROVED_SHA256 APP_ID INSTANCE_ID')
  const regs=reference(JSON.parse(readFileSync(vm)),readFileSync(file),approved,app,instance)
  for (const [name,value] of Object.entries(regs)) console.log(name+'='+value)
}
