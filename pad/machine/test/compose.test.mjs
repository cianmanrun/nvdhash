import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { render,composeHash } from '../tools/compose.mjs'
import { backend,proofPolicy } from '../server.mjs'

test('the image default probes the CUDA build and requires matching proof without a downgrade',()=>{
  const env = {NODE_ENV:'production'}
  assert.equal(backend(env).binary,'/opt/cuda/llama-server')
  assert.match(env.LD_LIBRARY_PATH,/^\/opt\/cuda:/)
  assert.equal(proofPolicy(env,'cpu').SELORA_GPU_ATTEST,'0')
  const gpu = proofPolicy(env,'cuda')
  assert.equal(gpu.SELORA_GPU_ATTEST,'1')
  assert.equal(gpu.INFERENCE_DEVICE,'cuda')
  assert.throws(()=>proofPolicy({...env,SELORA_GPU_ATTEST:'0'},'cuda'))
  assert.throws(()=>proofPolicy({...env,SELORA_GPU_ATTEST:'1'},'cpu'))
  assert.throws(()=>proofPolicy({...env,INFERENCE_DEVICE:'cuda'},'cuda'))
  assert.equal(backend({INFERENCE_DEVICE:'cpu'}).binary,'/opt/llama/llama-server')
})

test('release policy checks exact YAML and hashes raw bytes including line endings',async()=>{
  const ref = 'example.invalid/selora@sha256:'+'a'.repeat(64)
  await assert.rejects(render('example.invalid/latest',8))
  const yaml = await render(ref,16)
  assert(yaml.includes(ref) && yaml.includes('shm_size: 14gb') && yaml.includes('MEMORY_GIB: "16"'))
  const app = {docker_compose_file:yaml,runner:'docker-compose',key_provider:'kms',public_logs:false,public_sysinfo:false}
  const raw = Buffer.from(JSON.stringify(app)+'\n')
  assert.equal(composeHash(raw,yaml),createHash('sha256').update(raw).digest('hex'))
  assert.notEqual(composeHash(raw,yaml),composeHash(raw.subarray(0,-1),yaml))
  assert.throws(()=>composeHash(raw,yaml.trim()))
  assert.throws(()=>composeHash(Buffer.from(JSON.stringify({...app,public_logs:true})),yaml))
})

test('H100 pins one GPU, memory cgroup and mandatory measured GPU policy',async()=>{
  const ref='ghcr.io/owner/machine@sha256:'+'1'.repeat(64)
  const yaml=await render(ref,'h100')
  for (const item of ['count: 1','VRAM_GIB: "72"','mem_limit: 96g','memswap_limit: 96g',
    'shm_size: 94gb','SELORA_GPU_ATTEST: "1"','INFERENCE_DEVICE: cuda']) assert(yaml.includes(item))
  assert(!(await render(ref,8)).includes('driver: nvidia'))
  const app={docker_compose_file:yaml,runner:'docker-compose',key_provider:'kms',public_logs:false,public_sysinfo:false}
  const check=delta=>composeHash(Buffer.from(JSON.stringify({...app,...delta})),yaml)
  assert.equal(check({requirements:{gpu_policy:{attest_gpu:true}}}).length,64)
  assert.equal(check({key_provider:undefined,kms_enabled:true,init_script:[]}).length,64)
  assert.throws(()=>check({key_provider:'local',kms_enabled:true}))
  assert.throws(()=>check({key_provider:undefined}))
  assert.throws(()=>check({swap_size:'1G'}))
  assert.throws(()=>check({requirements:{unsafe_allow_disk_migration:true}}))
  for (const delta of [{requirements:{gpu_policy:{attest_gpu:false}}},{requirements:{gpu_policy:{allow_devtools:true}}},
    {requirements:{ephemeral_data_disk:true}},{init_script:'x'},{kms_enabled:false},{local_key_provider_enabled:true}])
    assert.throws(()=>check(delta))
})
