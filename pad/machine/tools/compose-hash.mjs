import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const template = readFileSync(new URL('../docker-compose.phala.yml',import.meta.url),'utf8').replaceAll('\r\n','\n')
export const tensumRepository='154.213.180.100/tensum-cpu'
export const tensumDigest='e091c6baf4f0dae5c3b3f301e5b5c9428e51f049aec399bbadcb30dcb0199830'
const repository = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)+[a-z]+(?:\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)+$/
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
// 新版本须先离线审阅原文，不能从 prepare 响应自动登记。
const scripts = new Map([['d104dcf547ee3829d7132af363b7f7599063d5af8ed7c4b35abfeb71030512ad','v1.0.0']])
const provider = '7186b320bbe72c97f78b70d64767adc08e0b8bd27bfb047203eda8e140501f4b'
const historical = new Set([
  'bf63a290cc403db6b98182371e66db66c9681d4def3a1cf0a4968b5ed8212a81',
  'b5c5c88bc45d89ae20c014fe1f72888cfa44d1e11ba13b0ece39ce4e57ae5973'
])

export function renderPhala(repo,profile=16) {
  if (typeof repo !== 'string' || repo.length > 255 || (repo!==tensumRepository && !repository.test(repo)) ||
      ![8,16,'8','16'].includes(profile))
    throw Error('Supply a registry/repository without a tag or digest and an 8 or 16 GB profile.')
  // 规格里的内存是标称值：Phala 的 16 GB 保密虚拟机里系统实际只看得到约 14.7 GiB（2026-12-30 真机实测），
  // 容器的内存预算要留出这部分和系统自用，16 GB 的机器给容器 13 GiB，8 GB 的给 6 GiB。核数照规格。
  const cores = Number(profile)/2, ram = Number(profile) === 16 ? 13 : 6
  const release=repo===tensumRepository ? template
    .replace(/@sha256:[a-f0-9]{64}/,'@sha256:'+tensumDigest)
    .replace('CORS_ORIGIN: https://seloradark.com','CORS_ORIGIN: https://154.213.180.100')
    .replace('name: selora-machine-v1','name: tensum-sealed-v1') : template
  const yaml = release.replace(/\$\{SELORA_REPOSITORY:[^}]+\}/,repo)
    .replace('cpus: 8','cpus: '+cores)
    .replaceAll('_limit: 13g','_limit: '+ram+'g')
    .replace('shm_size: 11gb','shm_size: '+(ram-2)+'gb')
    .replace('MEMORY_GIB: "13"','MEMORY_GIB: "'+ram+'"')
    .replace('LLAMA_THREADS: "8"','LLAMA_THREADS: "'+cores+'"')
  const image = yaml.match(/^    image: (\S+)@sha256:([a-f0-9]{64})$/m)
  if (image?.[1] !== repo || yaml.includes('$') || !yaml.endsWith('\n') ||
      !yaml.includes('\n    cpus: '+cores+'\n    mem_limit: '+ram+'g\n    memswap_limit: '+ram+'g\n    shm_size: '+(ram-2)+'gb\n') ||
      !yaml.includes('\n      MEMORY_GIB: "'+ram+'"\n') || !yaml.includes('\n      LLAMA_THREADS: "'+cores+'"\n'))
    throw Error('Invalid Phala Compose template.')
  return yaml
}

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])]))
}

// 仅生成 dstack 0.6.x 的 Docker Compose 格式。云端回执不走这个归一化过程。
export function canonicalV3(input) {
  if (input.runner !== 'docker-compose') throw Error('Expected a Docker Compose release.')
  const cfg = {...input,manifest_version:'3'}
  delete cfg.bash_script
  cfg.init_script = Array.isArray(cfg.init_script) ? cfg.init_script : cfg.init_script ? [cfg.init_script] : []
  if (!('tproxy_enabled' in cfg)) cfg.tproxy_enabled = cfg.gateway_enabled ?? true
  for (const key of ['event_log_version','key_provider','port_policy','requirements','snapshotter',
    'storage_discard','swap_size','verity_volumes']) if (cfg[key] == null) delete cfg[key]
  for (const key of ['default_gateway_domain','key_provider_id','pre_launch_script','salt'])
    if (!cfg[key]) delete cfg[key]
  return JSON.stringify(sorted(cfg))
}

export function appCompose(yaml,name) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{3,30}[a-z0-9]$/.test(name))
    throw Error('Invalid CVM name.')
  const repo = typeof yaml === 'string' && yaml.match(/^    image: (\S+)@sha256:/m)?.[1]
  if (!repo || ![16,8].some(ram=>yaml === renderPhala(repo,ram)))
    throw Error('Expected the unmodified CPU release YAML.')
  return JSON.parse(canonicalV3({
    name,runner:'docker-compose',docker_compose_file:yaml,
    allowed_envs:[],features:['kms','tproxy-net'],key_provider:'kms',kms_enabled:true,
    local_key_provider_enabled:false,no_instance_id:false,gateway_enabled:true,
    port_policy:{restrict_mode:true,ports:[{port:8090,pp:false},{port:41240,pp:false}]},
    public_logs:false,public_sysinfo:false,public_tcbinfo:true,secure_time:false,
    storage_fs:'ext4',requirements:{platforms:['dstack-tdx'],ephemeral_data_disk:false}
  }))
}

export function createCompose(yaml,name) {
  const body = appCompose(yaml,name)
  delete body.tproxy_enabled // POST /cvms 拒绝这个字段，完整更新却必须包含它。
  return body
}

export function platformPins({key_provider_id:id,pre_launch_script:script,tproxy_enabled}) {
  if (tproxy_enabled!==true || typeof id!=='string' || !/^[a-f0-9]{182}$/.test(id) ||
      sha(Buffer.from(id,'hex'))!==provider)
    throw Error('Unexpected gateway or Phala KMS public key.')
  const scriptHash = typeof script==='string' && sha(script)
  if (!scripts.has(scriptHash)) throw Error('Unreviewed Phala pre-launch script.')
  return {providerHash:provider,scriptHash,scriptVersion:scripts.get(scriptHash)}
}

export function releaseBytes(yaml,name,source) {
  // 预测只借用已钉住的两个平台值。更新时沿用原机版本。
  source ??= JSON.parse(readFileSync(new URL('./fixtures/app-compose-selora-cpu-1.v2.json',import.meta.url)))
  platformPins(source)
  const {key_provider_id,pre_launch_script}=source
  return Buffer.from(JSON.stringify(sorted({...appCompose(yaml,name),key_provider_id,pre_launch_script})))
}

export function verifyCompose(raw,yaml,name) {
  if (typeof raw !== 'string' && !(raw instanceof Uint8Array))
    throw Error('Expected the prepare compose_file string or the deployed raw bytes.')
  const bytes = Buffer.from(raw)
  // 仅接纳三项已验证的平台字段，再重建期望原文。额外字段、重名键和编码变化都拒绝。
  const actual = JSON.parse(bytes.toString('utf8'))
  if (!actual || !bytes.equals(releaseBytes(yaml,name,actual)))
    throw Error('App-compose differs from the approved CPU release. Review the original bytes before proceeding.')
  return sha(bytes)
}

export function updateCompose(previous,yaml,name,memory) {
  const old=JSON.parse(previous), fromHash=sha(previous), cpuLine='\n    cpus: '+Number(memory)/2+'\n'
  if (old.name!==name || !old.docker_compose_file.includes(cpuLine) || !yaml.includes(cpuLine))
    throw Error('Previous deployment name or CPU profile differs.')
  // 首台旧清单含 16 GiB 误配，只允许作为迁移来源。历史版本精确到整份摘要。
  if (!historical.has(fromHash)) verifyCompose(previous,old.docker_compose_file,name)
  const next=releaseBytes(yaml,name,old)
  return {fromHash,next,composeHash:verifyCompose(next,yaml,name)}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command,repo,name,profile,file,expected,deployed,...extra] = process.argv.slice(2)
  if (!profile || extra.length || !['yaml','example','predict','hash'].includes(command) ||
      (command === 'hash' ? !file : file !== undefined))
    throw Error('Usage: node tools/compose-hash.mjs yaml|example|predict|hash REPO NAME 16|8 [APP_JSON [COMPOSE_HASH [DEPLOYED_JSON]]]')
  const yaml = renderPhala(repo,profile)
  if (command === 'yaml') process.stdout.write(yaml)
  else if (command === 'example') process.stdout.write(releaseBytes(yaml,name))
  else if (command === 'predict') console.log(sha(releaseBytes(yaml,name)))
  else {
    const bytes = readFileSync(file), hash = verifyCompose(bytes,yaml,name)
    if (expected !== undefined && expected.toLowerCase().replace(/^0x/,'') !== hash)
      throw Error('The expected compose hash does not match.')
    if (deployed !== undefined && !readFileSync(deployed).equals(bytes))
      throw Error('The deployed app-compose differs from the prepare response.')
    console.log(hash)
  }
}
