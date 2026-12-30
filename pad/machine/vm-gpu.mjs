import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { gpuDevice } from './client/gpu.js'
import { hashRE } from './client/wire.js'

const run = promisify(execFile)
const invalid = () => Error('The NVIDIA GPU evidence is unavailable or invalid.')

async function command(name,args,timeout) {
  try {
    const {stdout} = await run(name,args,{timeout,windowsHide:true,killSignal:'SIGKILL',maxBuffer:262144,
      env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,LC_ALL:'C'}})
    return stdout
  } catch { throw invalid() }
}

export function checkMode(cc,devtools) {
  // 620 系驱动在 CC 状态后多输出一行 TDISP 模式。只接受 Disabled，其余值按未知状态拒绝。
  if (!/^CC status[ \t]*:[ \t]*ON(?:\r?\n[ \t]*TDISP Mode[ \t]*:[ \t]*Disabled)?$/i.test(cc.trim()) ||
      !/^DevTools Mode[ \t]*:[ \t]*OFF$/i.test(devtools.trim()))
    throw Error('NVIDIA CC must be on and DevTools must be off.')
  return true
}

export async function gpuMode() {
  const query = flag => command('nvidia-smi',['conf-compute',flag],10000)
  const model = await command('nvidia-smi',['--query-gpu=name','--format=csv,noheader'],10000)
  if (!/^NVIDIA H100\b[^\r\n]*$/.test(model.trim())) throw Error('One NVIDIA H100 is required.')
  return checkMode(await query('-f'),await query('-d'))
}

// dstack v0.6.9 的 collect_evidence 只序列化 evidences，外层状态不参与 report_data。
export function gpuBundles(stdout) {
  let result
  try { result = JSON.parse(stdout) } catch { throw invalid() }
  if (result?.result_code !== 0 || !Array.isArray(result.evidences) || result.evidences.length !== 1)
    throw invalid()
  const raw = Buffer.from(JSON.stringify(result.evidences))
  if (raw.length > 131072) throw invalid()
  return [{vendor:'nvidia',format:'nvidia-nvattest-collect-evidence-json-v1',evidence:raw.toString('hex')}]
}

export async function collectGpu(nonce) {
  if (typeof nonce !== 'string' || !hashRE.test(nonce)) throw invalid()
  const args = ['collect-evidence','--device','gpu','--nonce',nonce,'--format','json']
  const fresh = gpuBundles(await command('nvattest',args,280000))
  await gpuDevice(fresh,nonce)
  return fresh
}
