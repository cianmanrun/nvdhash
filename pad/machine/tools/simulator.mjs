import { spawn } from 'node:child_process'
import { randomBytes, createHash, X509Certificate } from 'node:crypto'
import { mkdir, mkdtemp, lstat, unlink, rmdir } from 'node:fs/promises'
import { release } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { identity } from '../identity.mjs'
import { verify } from '../client/verify.js'

const cache = fileURLToPath(new URL('../.cache/dstack/',import.meta.url))
const launcher = fileURLToPath(new URL('simulator.py',import.meta.url))

// 策略只由本机演练进程生成，浏览器禁止从待验机器读取信任根。
export async function simulator({docker=false}={}) {
  if (process.platform !== 'linux') throw Error('Run the dstack simulator in Linux or WSL.')
  // Docker 守护进程看不到模拟器私有挂载。只共享独立 tmpfs 目录中的单个 socket。
  const cwd = await mkdtemp(docker ? '/dev/shm/selora-' : cache + 'run-')
  await mkdir(cwd + '/s',{mode:0o700})
  // WSL 的 Windows 挂载盘不支持 Unix socket，私有 tmpfs 随模拟器一起释放。
  const ram = /microsoft/i.test(release()) && /^\/mnt\/[a-z]\//.test(cwd)
  const [cmd,...args] = [...(ram ? ['unshare','--mount','--propagation','private'] : []),'python3',launcher]
  const proc = spawn(cmd,args,{cwd,windowsHide:true,stdio:'ignore',
    env:{PATH:process.env.PATH,SELORA_SIM_RAM:ram ? '1':'0',SELORA_SIM_HOME:cache}})
  // .cache 可能是跨盘绝对链接。通过子进程 cwd 进入它的私有挂载，避免重解链接和 Unix 路径超长。
  const env = { SELORA_SIM_SOCKET:(ram ? '/proc/' + proc.pid + '/cwd' : cwd) + '/s/dstack.sock' }
  let ended = false
  const exit = new Promise(resolve => proc.once('close',() => { ended = true; resolve() }))
  proc.on('error',() => {})
  const stop = () => { if (!ended && proc.pid) proc.kill('SIGTERM') }
  process.once('exit',stop)
  async function close() {
    process.off('exit',stop)
    stop()
    const timer = setTimeout(() => { if (!ended && proc.pid) proc.kill('SIGKILL') },3000)
    await exit
    clearTimeout(timer)
    for (const name of ['tappd','dstack','external','guest']) {
      const path = cwd + '/s/' + name + '.sock'
      if ((await lstat(path).catch(() => null))?.isSocket()) await unlink(path)
    }
    await rmdir(cwd + '/s')
    await rmdir(cwd)
  }
  try {
    for (let i = 0; i < 200 && !ended; i++) {
      if ((await lstat(env.SELORA_SIM_SOCKET).catch(() => null))?.isSocket()) break
      await delay(50)
    }
    if (ended) throw Error('The dstack simulator failed to start. Run tools/simulator-build.sh first.')
    const id = await identity(env), nonce = randomBytes(32).toString('hex'), proof = await id.attest(nonce)
    const chain = Buffer.from(proof.intel_quote,'hex').toString('latin1').match(/-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----/g)
    const root = new X509Certificate(chain.at(-1)).publicKey.export({type:'spki',format:'der'})
    // 以下测量值来自 SDK v0.6.9 的 attestation.bin 与官方签名模拟模式。
    const policy = {simulator:true,simulatorRoot:createHash('sha256').update(root).digest('hex'),
      appId:'5bb4ff9a3837357f19dc176407a5709c62eb6c56',
      composeHash:'c143116fef3940e7f776bfc0919c256232ae5338a6e948c96b711e0b2383483a',
      bootHash:'f94bb81fa17ea0ec062fbc9ffff3cd57556989d0ecaa9a16f148f58fb64f1794'}
    await verify(proof,nonce,policy)
    return {env,policy,close}
  } catch (e) { await close(); throw e }
}
