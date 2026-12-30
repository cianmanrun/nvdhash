import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { appCompose, canonicalV3, createCompose, releaseBytes, renderPhala, updateCompose, verifyCompose } from './compose-hash.mjs'

const repo = 'ghcr.io/owner/selora-machine', name = 'selora-cpu'
const yaml = renderPhala(repo)
const read = file => readFileSync(new URL('./fixtures/'+file,import.meta.url))
const fixture = read('app-compose.json'), app = JSON.parse(fixture)
const hash = input => createHash('sha256').update(input).digest('hex')

test('Phala backend vectors for manifest 3, UTF-8 and nested requirements',()=>{
  // Phala-Network/phala-cloud@33f3b195, test-vectors/app_compose_hash.json
  const base = {
    name:'minimal',manifest_version:2,allowed_envs:[],bash_script:null,default_gateway_domain:null,
    docker_compose_file:'services:\n  app:\n    image: nginx:latest\n',init_script:[],
    key_provider:null,key_provider_id:null,kms_enabled:true,local_key_provider_enabled:false,
    no_instance_id:false,port_policy:null,pre_launch_script:null,public_logs:true,public_sysinfo:true,
    public_tcbinfo:true,runner:'docker-compose',requirements:null,gateway_enabled:true,
    features:['kms','tproxy-net'],salt:null,secure_time:false,storage_fs:'zfs',swap_size:null
  }
  assert.equal(hash(canonicalV3(base)),'7a48a5d0429e7c5fa83b99cf8645db9547c29e941aba5de6e92cfa2603f17595')
  assert.equal(hash(canonicalV3({...base,name:'日本語-café',allowed_envs:['KEY_é'],
    docker_compose_file:'services:\n  app:\n    image: nginx # 你好 ✓ café\n'})),
    '099df5e8b72aa8aaedb0b69f757150726be3232e795d51811580bf55e483058a')
  assert.equal(hash(canonicalV3({...base,name:'req-platforms-unordered',requirements:{
    platforms:['dstack-tdx','dstack-amd-sev-snp'],launch_token_hash:'a'.repeat(64),
    health_check:false,ephemeral_data_disk:false
  }})),'65deb254f2d2ad99a602ee3ff150afe81fc24bda1ae03f76bf4911c914950ee7')
})

test('CPU release profiles and immutable registry path',()=>{
  for (const [profile,mem,cpu] of [[16,13,8],[8,6,4]]) {
    const rendered = renderPhala(repo,profile)
    assert.match(rendered,/image: ghcr\.io\/owner\/selora-machine@sha256:[a-f0-9]{64}\n/)
    for (const field of ['cpus: '+cpu,'mem_limit: '+mem+'g','memswap_limit: '+mem+'g',
      'shm_size: '+(mem-2)+'gb','MEMORY_GIB: "'+mem+'"','LLAMA_THREADS: "'+cpu+'"',
      'INFERENCE_DEVICE: cpu','SELORA_GPU_ATTEST: "0"','DISK_GIB: "24"',
      'stack: {soft: 2097152, hard: 8388608}',
      'CORS_ORIGIN: https://seloradark.com','- "41240:41240"','name: selora-machine-v1'])
      assert(rendered.includes(field+'\n'),field)
    assert.doesNotMatch(rendered,/\$|\r|cuda|docker\.sock|simulator/i)
    const raw = releaseBytes(rendered,name)
    assert.equal(verifyCompose(raw,rendered,name),hash(raw))
    const body = createCompose(rendered,name)
    for (const field of ['tproxy_enabled','pre_launch_script','key_provider_id']) assert(!Object.hasOwn(body,field))
    assert.throws(()=>verifyCompose(JSON.stringify(body),rendered,name))
  }
  for (const input of ['ttl.sh/selora-cpu-4','docker.io/owner/selora-machine']) assert(renderPhala(input).includes(input))
  for (const bad of ['repo','ghcr.io/','https://bad/s',repo+':latest',repo+'@sha256:'+'1'.repeat(64),
    repo+'\n  privileged: true',repo+'/../other',repo+'$USER']) assert.throws(()=>renderPhala(bad))
  for (const bad of ['h100',32,'016']) assert.throws(()=>renderPhala(repo,bad))
  assert.throws(()=>appCompose(yaml,'Test'))
  assert.throws(()=>appCompose(yaml+'x: y\n',name))
})

test('prepare string decoded once and deployed raw bytes match the independent fixture',()=>{
  assert.deepEqual(fixture,releaseBytes(yaml,name))
  const prepare = JSON.parse(JSON.stringify({compose_file:fixture.toString()}))
  assert.equal(verifyCompose(prepare.compose_file,yaml,name),hash(fixture))
  assert.equal(verifyCompose(new Uint8Array(fixture),yaml,name),hash(fixture))
  assert.throws(()=>verifyCompose(fixture,renderPhala(repo,8),name))
  assert.throws(()=>verifyCompose(fixture,yaml,'other-name'))
  assert.throws(()=>verifyCompose(fixture,renderPhala('ttl.sh/example'),name))
})

test('real prepare and deployed v1 match, only v2 is a current release',()=>{
  const old=read('app-compose-selora-cpu-1.json'), current=read('app-compose-selora-cpu-1.v2.json')
  const machine='selora-cpu-1', rendered=renderPhala('seloradark.com/selora-machine')
  assert.deepEqual(read('prepare-returned-compose.json'),old)
  assert.equal(hash(old),'bf63a290cc403db6b98182371e66db66c9681d4def3a1cf0a4968b5ed8212a81')
  assert.throws(()=>verifyCompose(old,rendered,machine))
  const {fromHash,next,composeHash}=updateCompose(old,rendered,machine,16)
  assert.equal(fromHash,hash(old))
  assert.deepEqual(next,current)
  assert.equal(composeHash,'b5c5c88bc45d89ae20c014fe1f72888cfa44d1e11ba13b0ece39ce4e57ae5973')
  assert.equal(verifyCompose(current,rendered,machine),composeHash)
  assert.throws(()=>updateCompose(old,rendered,machine,8))
  assert.throws(()=>updateCompose(current,renderPhala(repo,8),machine,16))
  assert.throws(()=>updateCompose(old.toString().replace('16g','15g'),rendered,machine,16))
})

test('reject reformatting, BOM, duplicate keys, wrong inputs and malformed UTF-8',()=>{
  const raw = fixture.toString()
  for (const bad of ['\ufeff'+raw,raw+'\n',JSON.stringify(raw),JSON.stringify(app,null,2),app,yaml,
    raw.replace('{','{"public_logs":true,'),raw.replace('{"port":','{"pp":true,"port":'),
    Buffer.concat([fixture,Buffer.of(255)]),JSON.stringify(Object.fromEntries(Object.entries(app).reverse()))])
    assert.throws(()=>verifyCompose(bad,yaml,name))
})

test('reject undeclared fields and security regressions, including changes inside YAML',()=>{
  for (const delta of [{unknown:false},{public_logs:true},{public_sysinfo:true},{debug:true},
    {tproxy_enabled:false},{tproxy_enabled:undefined},{tproxy_enabled:1},{key_provider_id:undefined},
    {key_provider_id:app.key_provider_id.slice(0,-2)+'00'},{key_provider_id:app.key_provider_id.toUpperCase()},
    {pre_launch_script:undefined},{pre_launch_script:app.pre_launch_script+'\n'},
    {key_provider:'local'},{local_key_provider_enabled:true},{kms_enabled:false},{no_instance_id:true},
    {init_script:['docker_cleanup']},{pre_launch_script:'id'},{allowed_envs:['OVERRIDE']},{swap_size:'2G'},
    {requirements:{...app.requirements,ephemeral_data_disk:true}},
    {requirements:{...app.requirements,unknown:false}},
    {port_policy:{...app.port_policy,restrict_mode:false}},
    {port_policy:{...app.port_policy,ports:[...app.port_policy.ports,{port:22,pp:false}]}},
    {docker_compose_file:yaml.replace('seloradark.com','example.com')},
    {docker_compose_file:yaml.replaceAll('\n','\r\n')},{docker_compose_file:yaml.trim()}])
    assert.throws(()=>verifyCompose(JSON.stringify({...app,...delta}),yaml,name))
})
