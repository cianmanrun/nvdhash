import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdir, mkdtempDisposable } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { provider } from '../providers.mjs'

const secret = () => randomBytes(32).toString('hex')
const compose = 'services:\n  machine:\n    image: example.invalid/machine\n'
const cloud = () => ({ MACHINE_PROVIDER: 'phala', MACHINES_LIVE: '1', PHALA_API_KEY: secret(), PHALA_COMPOSE: compose })
const name = 'selora-fixture', id = 'cvm_0123abcd', size = 'tdx.large'
const publicKey = '1'.repeat(32), composeHash = 'a'.repeat(64)
const listen = async server => {
  server.listen(41247, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:41247'
}

// 仅替代 dstack guest，机器服务、身份派生和状态端点走任务 22 原实现。
async function simulator(t) {
  const root = fileURLToPath(new URL('../.test-data/', import.meta.url))
  await mkdir(root, { recursive: true })
  const tmp = await mkdtempDisposable(join(root, 'providers-')),dir=tmp.path
  const socket = process.platform === 'win32' ? '\\\\.\\pipe\\selora-' + secret() : join(dir, 'guest.sock')
  const keys = new Map()
  const server = createServer(async (req, res) => {
    if (req.url !== '/v1/GetKey') { req.resume(); res.writeHead(503); return res.end() }
    let body = ''
    for await (const chunk of req) body += chunk
    const { domain, root_epoch, app_epoch } = JSON.parse(body)
    if (!keys.has(domain)) {
      const pair = generateKeyPairSync('ed25519')
      const raw = (k, type) => k.export({ format: 'der', type }).subarray(-32).toString('hex')
      keys.set(domain, { key: raw(pair.privateKey, 'pkcs8'), public_key: raw(pair.publicKey, 'spki') })
    }
    res.end(JSON.stringify({ ...keys.get(domain), root_epoch, app_epoch }))
  })
  server.listen(socket)
  await once(server, 'listening')
  t.after(async () => { server.closeAllConnections(); await new Promise(done=>server.close(done)); await tmp.remove() })
  return { MACHINE_PROVIDER: 'local', SELORA_SIM_SOCKET: socket, DATA_DIR: dir }
}

describe('Machine providers', () => {
  test('Phala creation, query, graceful shutdown and deletion use the documented REST routes', async t => {
    const env = cloud(), token = secret(), endpoint = 'https://app-8080.dstack-pha-node.phala.network'
    const vm = { id, name, status: 'starting', encrypted_env_pubkey: secret(), launch_token: secret() }
    const steps = [
      { method: 'POST', path: '', result: { token, compose_hash: '0x' + composeHash, instance_type: size, requires_gpu: false } },
      { method: 'POST', path: '', result: vm },
      { method: 'GET', path: '/' + id, result: { ...vm, status: 'running', compose_hash: composeHash,
        endpoints: [{ app: endpoint }], logs: { stdout: secret() } } },
      { method: 'POST', path: '/' + id + '/shutdown', result: { ...vm, status: 'shutting_down' } },
      { method: 'DELETE', path: '/' + id }
    ]
    const calls = []
    const server = createServer(async (req, res) => {
      const step = steps[calls.length]
      let body = ''
      for await (const chunk of req) body += chunk
      calls.push({ method: req.method, path: req.url, apiKey: req.headers['x-api-key'] === env.PHALA_API_KEY,
        version: req.headers['x-phala-version'], body: body && JSON.parse(body) })
      res.writeHead(step?.result ? 200 : 204)
      res.end(JSON.stringify(step?.result))
    })
    const origin = await listen(server)
    t.after(() => new Promise(done => server.close(done)))
    const p = provider(env, { fetch: (url, init) => {
      assert.equal(new URL(url).origin, 'https://cloud-api.phala.com')
      assert.equal(init.redirect, 'error')
      return fetch(origin + new URL(url).pathname, init)
    } })
    const starting = { id, name, status: 'starting', address: null, publicKey: null, composeHash }
    assert.deepEqual(await p.create({ name, size }), starting)
    assert.deepEqual(await p.get(id), { ...starting, status: 'running', address: endpoint })
    assert.equal((await p.stop(id)).status, 'shutting_down')
    await p.remove(id)
    assert.equal(calls.length, steps.length)
    for (const [i, { method, path }] of steps.entries()) {
      assert.equal(calls[i].method, method)
      assert.equal(calls[i].path, '/api/v1/cvms' + path)
      assert.equal(calls[i].apiKey, true)
      assert.equal(calls[i].version, '2026-06-23')
    }
    assert.deepEqual(calls[0].body, { name, instance_type: size, kms: 'phala', prefer_dev: false, ssh_key_ids: [],
      compose_file: { name, docker_compose_file: compose, runner: 'docker-compose', public_logs: false, public_sysinfo: false } })
    assert.deepEqual(calls[1].body, { token })
  })

  test('Phala checks the live switch before every request, including commit', async () => {
    const env = cloud()
    delete env.MACHINES_LIVE
    let count = 0
    const p = provider(env, { fetch: async () => {
      count++
      env.MACHINES_LIVE = 'false'
      return Response.json({ token: secret(), compose_hash: composeHash, requires_gpu: false })
    } })
    // 这里模拟 CPU 预检，独立于第一台机器的 GPU 配置。
    for (const op of [p.create({ name, size }), p.get(id), p.stop(id), p.remove(id)]) await assert.rejects(op, { code: 'MACHINES_DISABLED' })
    assert.equal(count, 0)
    env.MACHINES_LIVE = 'true'
    await assert.rejects(p.create({ name, size }), { code: 'MACHINES_DISABLED' })
    assert.equal(count, 1)
  })

  test('No implicit commit after invalid preparation, no retries after an ambiguous commit', async () => {
    const env = cloud(), token = secret()
    let count = 0
    const p = provider(env, { fetch: async () => {
      count++
      if (count === 1) return Response.json({ token, compose_hash: composeHash, requires_gpu: false, instance_type: 'tdx.xlarge' })
      if (count === 2) return Response.json({ token, compose_hash: composeHash, requires_gpu: false })
      throw new Error(token)
    } })
    await assert.rejects(p.remove(name), { code: 'MACHINE_CONFIG' })
    await assert.rejects(p.get('../test'), { code: 'MACHINE_CONFIG' })
    await assert.rejects(p.create({ name, size: 'h200' }), { code: 'MACHINE_CONFIG' })
    assert.equal(count, 0)
    await assert.rejects(p.create({ name,size }), { code: 'MACHINE_UNAVAILABLE' })
    assert.equal(count, 1)
    await assert.rejects(p.create({ name, size }), e => e.code === 'MACHINE_CREATE_UNKNOWN' && !e.message.includes(token))
    assert.equal(count, 3)
  })

  test('Dedicated GPU provisioning requires a separate deployment and a matching GPU preparation',async()=>{
    const env={...cloud(),PHALA_H200_TYPE:'test.gpu.h200',PHALA_GPU_COMPOSE:'services: {}'}
    const calls=[]
    const p=provider(env,{fetch:async(url,opts)=>{
      const body=JSON.parse(opts.body); calls.push(body)
      if (body.token) return Response.json({name,id,status:'starting'})
      return Response.json({token:secret(),compose_hash:composeHash,requires_gpu:calls.length>1,instance_type:env.PHALA_H200_TYPE})
    }})
    await assert.rejects(p.create({name,size:'h200'}),{code:'MACHINE_UNAVAILABLE'})
    assert.equal(calls.length,1)
    await p.create({name,size:'h200'})
    assert.equal(calls[1].instance_type,env.PHALA_H200_TYPE)
    assert.equal(calls[1].compose_file.docker_compose_file,env.PHALA_GPU_COMPOSE)
    assert.ok(calls[2].token)
  })

  test('Reconciliation retains the provider ID and selects only the requested public endpoint', async () => {
    const env = { ...cloud(), PHALA_MACHINE_PORT: '8080' }
    const endpoint = 'https://app-8080.dstack-pha-node.phala.network'
    const vm = { id, name, status: 'running', compose_hash: composeHash, endpoints: [
      { app: 'https://app-8090.dstack-pha-node.phala.network' }, { app: endpoint + '?token=' + secret() }, { app: endpoint }
    ] }
    const p = provider(env, { fetch: async url => url.endsWith('/' + name) ? Response.json(vm)
      : url.endsWith('/' + id) ? Response.json({ ...vm, id: 'cvm_other' }) : new Response(secret(), { status: 404 }) })
    assert.deepEqual(await p.get(name), { id, name, status: 'running', composeHash, address: endpoint, publicKey: null })
    await assert.rejects(p.get(id), { code: 'MACHINE_UNAVAILABLE' })
    await assert.rejects(p.get('selora-missing'), { code: 'MACHINE_NOT_FOUND' })
  })

  test('Local create starts a hidden child and stop, remove and close release only owned instances', async t => {
    const env = await simulator(t)
    env.SELORA_DEDICATED_SIM_SOCKET = (await simulator(t)).SELORA_SIM_SOCKET
    const controller = new AbortController()
    const p = provider({...env,SIMULATOR_TEST_PORTS:true}, { signal: controller.signal })
    t.after(() => p.close())
    const vm = await p.create({ name, mint: publicKey })
    assert.match(vm.publicKey, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
    assert.deepEqual(vm, { id: 'local-' + name, name, composeHash: null, publicKey: vm.publicKey, address: 'http://127.0.0.1:41247', status: 'running' })
    assert.deepEqual(await p.get(vm.id), vm)
    await assert.rejects(p.create({ name: 'selora-duplicate', mint: publicKey }), { code: 'MACHINE_CONFIG' })
    await p.stop(vm.id)
    assert.equal((await p.get(vm.id)).status, 'stopped')
    const next = await p.create({ name: 'selora-redemption', mint: publicKey })
    assert.equal(next.address, vm.address)
    assert.equal(next.publicKey, vm.publicKey)
    await p.remove(vm.id)
    await assert.rejects(p.get(vm.id), { code: 'MACHINE_NOT_FOUND' })
    const shared = await p.create({ name, size: 'tdx.xlarge' })
    assert.equal(shared.address, 'http://127.0.0.1:41248')
    assert.notEqual(shared.publicKey, next.publicKey)
    const status=await (await fetch(shared.address + '/status')).json()
    assert.equal(status.memory.total, 16 * 1024 ** 3)
    assert.equal(status.device, 'cpu')
    assert.deepEqual(status.calls24h, {})
    assert.deepEqual(status.models, [])
    controller.abort()
    await p.close()
    await assert.rejects(fetch(next.address + '/status'))
    await assert.rejects(fetch(shared.address + '/status'))
  })

  test('A prestarted local simulator is detached without terminating it', async t => {
    const server = createServer((req, res) => res.end(JSON.stringify({ publicKey, composeHash })))
    const origin = await listen(server)
    t.after(() => new Promise(done => server.close(done)))
    const env = { MACHINE_PROVIDER: 'local', LOCAL_MACHINE_URL: origin }
    const p = provider(env)
    const vm = await p.create({ name })
    assert.equal(vm.publicKey, publicKey)
    await p.remove(vm.id)
    await p.close()
    assert.equal((await (await fetch(origin + '/status')).json()).publicKey, publicKey)
    assert.throws(() => provider({ ...env, LOCAL_MACHINE_URL: 'https://example.invalid' }), { code: 'MACHINE_CONFIG' })
  })
})
