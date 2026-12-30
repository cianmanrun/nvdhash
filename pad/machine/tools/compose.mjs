import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export async function render(image,profile) {
  const gpu = profile === 'h100', ram = gpu ? 96 : Number(profile)
  if (!/^[a-z0-9][a-z0-9./_-]*@sha256:[0-9a-f]{64}$/.test(image) || !gpu && ![8,16].includes(ram))
    throw Error('Provide an immutable registry image digest and an 8, 16 or h100 profile.')
  const yaml = (await readFile(new URL('../docker-compose.yml',import.meta.url),'utf8')).replaceAll('\r\n','\n')
    .replace(/\$\{SELORA_IMAGE:[^}]+\}/,image)
    .replaceAll('_limit: 8g','_limit: '+ram+'g')
    .replace('shm_size: 6gb','shm_size: '+(ram-2)+'gb')
    .replace('MEMORY_GIB: "8"','MEMORY_GIB: "'+ram+'"')
  if (!gpu) return yaml
  return yaml.replace('INFERENCE_DEVICE: cpu',[
    'INFERENCE_DEVICE: cuda','      VRAM_GIB: "72"','      NVIDIA_DRIVER_CAPABILITIES: compute,utility',
    '      LLAMA_SERVER: /opt/cuda/llama-server','      LD_LIBRARY_PATH: /opt/cuda:/opt/deps:/usr/local/nvidia/lib64'
  ].join('\n'))
    .replace('SELORA_GPU_ATTEST: "0"','SELORA_GPU_ATTEST: "1"')
    .replace('    environment:',[
      '    deploy:','      resources:','        reservations:','          devices:',
      '            - driver: nvidia','              count: 1','              capabilities: [gpu]',
      '    environment:'
    ].join('\n'))
}
export function composeHash(bytes,yaml) {
  const cfg = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  const policy = cfg.requirements?.gpu_policy ?? {}
  const kms = cfg.key_provider === 'kms' || cfg.key_provider === undefined && cfg.kms_enabled === true
  if (cfg.runner !== 'docker-compose' || cfg.docker_compose_file !== yaml ||
      cfg.public_logs !== false || cfg.public_sysinfo !== false || cfg.pre_launch_script ||
      cfg.allowed_envs?.length || cfg.init_scripts?.length || cfg.ephemeral_data_disk ||
      cfg.bash_script || cfg.init_script?.length || cfg.local_key_provider_enabled || cfg.requirements?.ephemeral_data_disk ||
      cfg.ssh_key_ids?.length || cfg.prefer_dev || cfg.dev_mode || cfg.debug || cfg.requirements?.dev_mode ||
      !['{}','{"attest_gpu":true}'].includes(JSON.stringify(policy)) ||
      cfg.requirements?.unsafe_allow_disk_migration || cfg.enabled_init_scripts_docker_cleanup ||
      cfg.swap_size && !/^0(?: ?[kKmMgG]i?)?[Bb]?$/.test(cfg.swap_size) ||
      cfg.no_instance_id || !kms || cfg.kms_enabled === false)
    throw Error('The measured configuration does not match the release policy.')
  return createHash('sha256').update(bytes).digest('hex')
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [image,ram,manifest] = process.argv.slice(2)
  const yaml = await render(image,ram)
  if (manifest) console.log(composeHash(await readFile(manifest),yaml))
  else process.stdout.write(yaml)
}
