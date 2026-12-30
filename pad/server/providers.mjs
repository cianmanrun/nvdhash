import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { Fault } from '../../server/common.mjs'
import defaults from '../config.json' with { type: 'json' }

// 任务 22 的命令行固定使用 41240，子进程直接用 serve 选端口，并只允许显式指定的模拟器。
const self = fileURLToPath(import.meta.url)
if (process.argv[1] === self && process.argv[2] === '--simulator' && process.send) {
  const { SELORA_SIM_SOCKET, DATA_DIR, PORT, LLAMA_SERVER, MINTS_FILE, MEMORY_GIB } = process.env
  if (!SELORA_SIM_SOCKET || !['41257','41258','41247','41248'].includes(PORT)) throw Error('Invalid simulator configuration')
  const { serve } = await import('../machine/server.mjs'), { identity } = await import('../machine/identity.mjs')
  // 本机 dstack 模拟器只走 CPU，启动时不探测宿主显卡，也不依赖已安装的推理二进制。
  const app = await serve({ port: Number(PORT), host: '127.0.0.1', dir: DATA_DIR, binary: LLAMA_SERVER, device:'cpu',
    ram: Number(MEMORY_GIB) * 1024 ** 3, aliases: MINTS_FILE, identity: await identity({ SELORA_SIM_SOCKET }) })
  process.once('disconnect', async () => { await app.close(); process.exit(0) })
  process.send('ready')
}

const invalid = () => new Fault('MACHINE_CONFIG', 'The machine configuration is invalid.', 503)
const offline = () => new Fault('MACHINE_UNAVAILABLE', 'The machine provider is unavailable.', 503)
const missing = () => new Fault('MACHINE_NOT_FOUND', 'The machine was not found.', 404)
const hash = x => typeof x === 'string' && /^(0x)?[a-f\d]{64}$/i.test(x) ? x.replace(/^0x/i, '').toLowerCase() : null
const validName = name => typeof name === 'string' && /^[a-z][a-z0-9-]{3,61}[a-z0-9]$/i.test(name)
const validId = id => typeof id === 'string' && /^(cvm_[a-z0-9_-]{1,100}|[a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.test(id)
const resource = id => id.startsWith('cvm_') ? id : id.replaceAll('-', '')
const matches = (vm, id) => vm?.id === id || (validId(vm?.vm_uuid) && resource(vm.vm_uuid) === resource(id))
const timeout = (signal, ms) => AbortSignal.any([signal, AbortSignal.timeout(ms)])

export function provider(env, { config = defaults, fetch = globalThis.fetch, signal = new AbortController().signal } = {}) {
  const kind = env.MACHINE_PROVIDER || config.machine.provider
  if (kind === 'local') return local(env, fetch, signal)
  if (kind !== 'phala') throw invalid()
  const check = () => {
    if (!/^(1|true)$/i.test(env.MACHINES_LIVE || '')) throw new Fault('MACHINES_DISABLED', 'Cloud machine operations are disabled.', 503)
    if (signal.aborted || !env.PHALA_API_KEY) throw invalid()
  }
  async function call(method, path, body) {
    check()
    // 禁止重定向，避免鉴权头离开 Phala。响应含签名日志链接等私有字段，错误也不透传。
    try {
      const res = await fetch('https://cloud-api.phala.com/api/v1/cvms' + path, {
        method, signal: timeout(signal, 15000), redirect: 'error',
        headers: { 'X-API-Key': env.PHALA_API_KEY, 'X-Phala-Version': '2026-06-23', 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (!res.ok) {
        await res.body?.cancel()
        if (res.status === 404) throw missing()
        throw offline()
      }
      if (res.status === 204 && method === 'DELETE') return
      if (method === 'DELETE') { await res.body?.cancel(); throw offline() }
      return await res.json()
    } catch (err) { throw err instanceof Fault ? err : offline() }
  }
  function describe(vm, composeHash = null) {
    const id = validId(vm?.id) ? vm.id : vm?.vm_uuid
    if (!validId(id) || !validName(vm.name) || typeof vm.status !== 'string' || !/^[a-z_]{1,40}$/i.test(vm.status)) throw offline()
    // 只给出应用的公开入口，排除带签名的日志链接和其他管理地址。
    const urls = (Array.isArray(vm.endpoints) ? vm.endpoints.map(e => e?.app) : [vm.app_url])
      .filter(s => typeof s === 'string' && /^https:\/\/[a-z\d-]+(?:\.[a-z\d-]+)*\.phala\.network\/?$/i.test(s))
    const port = Number(env.PHALA_MACHINE_PORT)
    const url = port ? urls.find(s => new URL(s).hostname.split('.')[0].endsWith('-' + port)) : urls.length === 1 && urls[0]
    // encrypted_env_pubkey 是环境变量加密公钥，签名公钥只能从另行核验的机器证明取得。
    return { id, name: vm.name, status: vm.status.toLowerCase(), address: url ? new URL(url).origin : null,
      publicKey: null, composeHash: hash(vm.compose_hash) || composeHash }
  }
  return {
    async create({ name, size = config.machine.first }) {
      check()
      const gpu = size === 'h100' || size === 'h200', type = gpu ? env['PHALA_'+size.toUpperCase()+'_TYPE'] : size
      const compose = gpu ? env.PHALA_GPU_COMPOSE : env.PHALA_COMPOSE
      if (!validName(name) || !Object.hasOwn(config.machine.sizes,size) || !compose?.trim() ||
          (gpu ? !type || !/^[a-z0-9._-]+$/i.test(type) : !/^tdx\./.test(size))) throw invalid()
      const prep = await call('POST', '', { name, instance_type:type, kms: 'phala', prefer_dev: false, ssh_key_ids: [],
        compose_file: { name, docker_compose_file: compose, runner: 'docker-compose', public_logs: false, public_sysinfo: false } })
      const composeHash = hash(prep?.compose_hash)
      if (!composeHash || typeof prep.token !== 'string' || !prep.token || prep.requires_gpu !== gpu ||
        (prep.instance_type && prep.instance_type !== type)) throw offline()
      // 提交超时可能已开机，须先按名称向服务商核对，不能自动重发。
      try {
        const vm = describe(await call('POST', '', { token: prep.token }), composeHash)
        if (vm.name !== name || vm.composeHash !== composeHash) throw offline()
        return vm
      } catch (err) {
        if (err.code === 'MACHINES_DISABLED' || err.code === 'MACHINE_CONFIG') throw err
        throw new Fault('MACHINE_CREATE_UNKNOWN', 'Machine creation requires confirmation from the provider.', 503)
      }
    },
    async get(id) {
      if (!validId(id) && !validName(id)) throw invalid()
      const vm = await call('GET', '/' + (validId(id) ? resource(id) : id))
      if (validId(id) ? !matches(vm, id) : vm?.name !== id) throw offline()
      const result = describe(vm)
      if (validId(id)) result.id = id
      return result
    },
    async stop(id) {
      if (!validId(id)) throw invalid()
      const vm = await call('POST', '/' + resource(id) + '/shutdown')
      if (!matches(vm, id)) throw offline()
      return { ...describe(vm), id }
    },
    async remove(id) {
      if (!validId(id)) throw invalid()
      await call('DELETE', '/' + resource(id))
    }
  }
}

async function portFree(port) {
  const socket = createServer()
  return new Promise(done => {
    socket.once('error', () => done(false))
    socket.listen(port, '127.0.0.1', () => socket.close(() => done(true)))
  })
}

function local(env, fetch, signal) {
  const ports=env.SIMULATOR_TEST_PORTS===true ? [41247,41248] : [41257,41258]
  const machines = new Map(), closed = new AbortController(), active = AbortSignal.any([signal, closed.signal])
  const attachment = env.LOCAL_MACHINE_URL
  if (attachment && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}\/?$/.test(attachment)) throw invalid()
  const entry = env.LOCAL_MACHINE_ENTRY && resolve(env.LOCAL_MACHINE_ENTRY)
  const lookup = id => { const m = machines.get(id); if (!m) throw missing(); return m }
  async function selfReportedHash(m) {
    // 此处只摘录模拟器自述，不据此建立信任或将新公钥加入白名单。
    const nonce = randomBytes(32).toString('hex')
    try {
      const res = await fetch(m.address + '/attestation?nonce=' + nonce, { signal: timeout(active, 3000), redirect: 'error' })
      if (!res.ok) { await res.body?.cancel(); return null }
      const info = await res.json()
      if (info.machine !== m.publicKey || info.request_nonce !== nonce || !info.simulator) return null
      return hash(info.event_log.find(e => e.event === 'compose-hash')?.event_payload)
    } catch { return null }
  }
  async function get(id) {
    const m = lookup(id)
    if (m.status !== 'stopped') {
      try {
        const res = await fetch(m.address + '/status', { signal: timeout(active, 1500), redirect: 'error' })
        if (!res.ok) { await res.body?.cancel(); throw offline() }
        const body = await res.json(), key = body.machine ?? body.publicKey
        if (m.status === 'stopped' || active.aborted || (!key && !Array.isArray(body.models) && !Array.isArray(body.loaded))) throw offline()
        const publicKey = typeof key === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key) ? key : null
        if (m.publicKey && m.publicKey !== publicKey) throw offline()
        m.publicKey = publicKey
        m.composeHash = hash(body.composeHash ?? body.compose_hash) || m.composeHash || (publicKey && await selfReportedHash(m))
        if (m.status === 'stopped' || active.aborted) throw offline()
        m.status = 'running'
      } catch { throw offline() }
    }
    const { name, address, publicKey, composeHash, status } = m
    return { id, name, address: status === 'stopped' ? null : address, publicKey, composeHash, status }
  }
  async function stop(id) {
    const m = lookup(id)
    if (m.status === 'stopped') { await m.exit; return get(id) }
    m.status = 'stopped'
    // 预启动的机器只解除关联，本进程只回收自己拉起且仍在运行的子进程。
    if (m.child && !m.child.killed && m.child.exitCode == null && m.child.signalCode == null) {
      if (m.child.connected) m.child.disconnect()
      else m.child.kill()
      const timer = setTimeout(() => { if (m.child.exitCode == null && m.child.signalCode == null) m.child.kill('SIGKILL') }, 2500)
      try { await m.exit } finally { clearTimeout(timer) }
    } else if (m.exit) await m.exit
    return get(id)
  }
  async function close() {
    closed.abort()
    await Promise.all([...machines.keys()].map(stop))
  }
  signal.addEventListener('abort', close, { once: true })
  async function create({ name, mint, size }) {
    if (!validName(name) || active.aborted || (mint && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint))) throw invalid()
    const id = 'local-' + name, m = { name, slot: mint || 'shared', status: 'starting', publicKey: null, composeHash: null }
    if (machines.has(id) || [...machines.values()].some(vm => vm.status !== 'stopped' && vm.slot === m.slot)) throw invalid()
    machines.set(id, m)
    try {
      if (attachment && !mint) {
        m.address = new URL(attachment).origin
        return await get(id)
      }
      const socket = (mint && env.SELORA_DEDICATED_SIM_SOCKET) || env.SELORA_SIM_SOCKET
      if (!entry && !socket) throw invalid()
      for (const port of ports) {
        const address = 'http://127.0.0.1:' + port
        if (await portFree(port) && ![...machines.values()].some(other => other.status !== 'stopped' && other.address === address)) {
          m.address = address
          break
        }
      }
      if (!m.address || active.aborted || m.status !== 'starting') throw offline()
      // 调度器每次建机分配新名称，按模型或合住角色复用封存目录。
      const data = resolve(env.DATA_DIR || './data', 'machines', m.slot)
      const child = m.child = spawn(process.execPath, entry ? [entry] : [self,'--simulator'], {
        cwd: dirname(entry || self), stdio: entry ? 'ignore' : ['ignore','ignore','ignore','ipc'], windowsHide: true,
        env: { HOST: '127.0.0.1', PORT: new URL(m.address).port, DATA_DIR: data, SELORA_SIM_SOCKET: socket,
          LLAMA_SERVER: env.LLAMA_SERVER, MINTS_FILE: env.MINTS_FILE, MEMORY_GIB: size === 'tdx.xlarge' ? '16' : '8' } })
      let ready = !!entry
      child.once('message', msg => { ready = msg === 'ready' })
      m.exit = new Promise(done => {
        child.once('error', () => { m.status = 'stopped'; done() })
        child.once('exit', () => { m.status = 'stopped'; done() })
      })
      const until = Date.now() + 10000
      while (Date.now() < until && m.status === 'starting' && !active.aborted) {
        await Promise.race([wait(100), m.exit])
        if (m.status !== 'starting') break
        if (!ready) continue
        try { return await get(id) } catch {}
      }
      throw offline()
    } catch (err) {
      await stop(id)
      machines.delete(id)
      throw err instanceof Fault ? err : offline()
    }
  }
  return { create, get, stop, async remove(id) { await stop(id); machines.delete(id) }, close }
}
