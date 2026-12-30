import { base58, unbase58 } from '../pool/wire.mjs'
import { readVault, writeVault, vaultId } from '../pool/vault.mjs'
import { scan, hex, symbol, units } from '../pool/account-state.mjs'

const blank = () => ({ bal: {}, reserved: {}, locked: {}, pending: {}, meters: [], open: [], done: [], act: [], leaves: [] })
export const A = { on: false, wallet: null, address: null, ...blank() }
let cfg = {}, session, busy, background, ui
if (globalThis.window?.SELORA && globalThis.document?.documentElement) ui = (await import('./ui.js')).S
export function configurePool(options) {
  if (session || busy) fail('BUSY')
  cfg = { ...options }
}
export const solBal = () => A.bal.sol || 0
export const held = a => A.bal[a] || 0
export const value = () => {
  const s = cfg.markets ?? ui
  return Object.entries(A.bal).reduce((sum, [a, n]) => sum + n * Number((a === 'sol' ? s?.sol : s?.by.get(a)?.priceUsd) || 0), 0)
}
export const phrase = () => A.on ? session.vault.data.seed.split(' ') : []
export const walletBal = () => Number(session?.balance ?? 0) / 1e9
export const backedUp = () => !!session?.vault?.data.backup
const emit = () => globalThis.document?.dispatchEvent?.(new CustomEvent('account'))
const sleep = () => new Promise(resolve => setTimeout(resolve, cfg.poll ?? 400))
const now = () => Math.floor(Date.now() / 1000)
const noop = () => {}
const fail = code => { throw Object.assign(Error(code), { code }) }
const check = (v, code = 'SYNC') => { if (!v) fail(code) }
const current = s => check(s && s === session, 'WALLET')
const codes = new Set(('INVALID_INPUT AMOUNT ADDRESS WALLET REJECTED NETWORK BUSY STORAGE BACKUP SEED SYNC BALANCE MERGE QUOTE PROOF TIMEOUT ' +
  'RPC_UNAVAILABLE RELAY_OFF RELAY_LOW RELAY_FEE CANCEL_KEY NOT_FOUND NOT_HELD DUPLICATE REVERT RATE_LIMIT BODY_LIMIT MEDIA_TYPE ' +
  'ORIGIN_DENIED STORAGE_ERROR CHAIN_BROKEN EXPIRED EXECUTOR TRIGGER UNKNOWN_ROOT ALREADY_SPENT STATEMENT FEE INVALID_PROOF ' +
  'MINIMUM INVALID_ROUTE CAP BAD_MEMO BAD_PARTIAL PAUSED INVALID_AMOUNT LOCKED_TOKEN METER UNITS ASSET INVALID_ORDER QUEUE_FULL ' +
  'INVALID_TRANSACTION UNSUPPORTED_VERSION BLOCKHASH_EXPIRED').split(' '))
async function guard(fn, fallback = 'WALLET') {
  try { return await fn() } catch (e) { fail(e?.code === 4001 ? 'REJECTED' : codes.has(e?.code) ? e.code : fallback) }
}
const zero = '1'.repeat(32)
function address(x) {
  check(typeof x === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x) && x !== zero && unbase58(x).length === 32, 'ADDRESS')
  return x
}
async function api(path, body, key) {
  return guard(async () => {
    const res = await (cfg.fetch ?? fetch)('/api/' + path, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(cfg.timeout ?? 45000), cache: 'no-store', ...body && { method: 'POST', body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...key && { 'X-Selora-Cancel': key } } } })
    const data = await res.json()
    if (!res.ok) {
      const code = data.error?.code
      fail((res.status < 500 || ['RELAY_OFF', 'RELAY_LOW', 'BUSY'].includes(code)) && codes.has(code) ? code : 'RPC_UNAVAILABLE')
    }
    return data
  }, 'RPC_UNAVAILABLE')
}

const known = [['Phantom', 'https://phantom.com/download'], ['Solflare', 'https://solflare.com/download/'], ['Backpack', 'https://backpack.app/downloads']]
const seen = new Set(), registry = { register(...L) { L.forEach(w => seen.add(w)); return () => L.forEach(w => seen.delete(w)) } }
globalThis.addEventListener?.('wallet-standard:register-wallet', e => typeof e.detail === 'function' && e.detail(registry))
globalThis.dispatchEvent?.(new CustomEvent('wallet-standard:app-ready', { detail: registry }))
export function wallets() {
  const L = [...seen].filter(w => w.chains?.some(c => c.startsWith('solana:')) && w.features?.['standard:connect'])
  const out = known.map(([name, url]) => {
    const provider = L.find(x => x.name.toLowerCase() === name.toLowerCase())
    return { name, url, icon: 'img/brands/' + name.toLowerCase() + '.png', provider, found: !!provider }
  })
  for (const w of L) if (!out.some(x => x.provider === w)) out.push({ name: w.name, found: true, provider: w,
    icon: /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(w.icon || '') ? w.icon : '' })
  return out.sort((a, b) => b.found - a.found)
}
function run(s, method, args, stage = noop) {
  const code = method === 'scan' ? 'SYNC' : 'PROOF'
  current(s)
  if (!s.url || !globalThis.Worker)
    return guard(() => method === 'scan' ? scan(s.client, args) : s.client[method](args, stage), code)
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../pool/account-worker.mjs', import.meta.url), { type: 'module' })
    const end = result => {
      clearTimeout(timer); w.terminate(); s.abort = null
      if (result != null) resolve(result)
      else reject(Object.assign(Error(code), { code }))
    }
    const timer = setTimeout(() => end(), 180000)
    s.abort = () => end()
    w.onerror = w.onmessageerror = s.abort
    w.onmessage = ({ data }) => data.stage ? stage(data.stage) : end(data.result)
    w.postMessage({ url: s.url, method, args })
  })
}
const persist = s => guard(() => writeVault(s.id, s.vault), 'STORAGE')
const fresh = (seed, backup) => ({ data: { seed, backup, orders: [] } })
const exclusive = async (fn, quiet = false) => {
  while (busy) {
    if (quiet || !background) fail('BUSY')
    await busy.catch(noop)
  }
  background = quiet
  busy = guard(fn)
  try { return await busy } finally { busy = null }
}
function locked(s, fn) {
  const load = async () => {
    current(s)
    const vault = await guard(() => readVault(s.id), 'STORAGE')
    current(s)
    if (s.vault && vault?.data.seed !== s.vault.data.seed) { disconnect(); fail('STORAGE') }
    s.vault = vault
    return fn()
  }
  return globalThis.navigator?.locks ? navigator.locks.request(s.id, load) : load()
}
const action = (fn, quiet) => exclusive(async () => {
  const s = session
  current(s)
  return locked(s, async () => { await sync(s); current(s); return fn(s) })
}, quiet)
const storageKey = 'selora.sol.wallet'
export function disconnect() {
  const s = session
  session = null
  clearInterval(s?.timer)
  s?.abort?.(); s?.stop?.()
  try { localStorage.removeItem(storageKey) } catch {}
  delete A.error
  Object.assign(A, blank(), { on: false, address: null, wallet: null })
  emit()
}
async function attach(w, silent) {
  const provider = w?.provider, chain = cfg.chain ?? 'solana:mainnet'
  check(provider?.features?.['standard:connect'], 'WALLET')
  const { accounts } = await provider.features['standard:connect'].connect(silent ? { silent: true } : undefined)
  const account = accounts?.find(x => x.chains?.includes(chain))
  check(account, 'NETWORK')
  const info = await api('pool/info'), programId = address(info.programId)
  check(!cfg.programId || cfg.programId === programId, 'NETWORK')
  const id = await vaultId(chain, programId, address(account.address))
  const url = cfg.clientURL ? new URL(cfg.clientURL, import.meta.url).href :
    !cfg.client && new URL('../pool/client/index.mjs', import.meta.url).href
  if (url && globalThis.location) check(new URL(url).origin === location.origin, 'NETWORK')
  const client = cfg.client ?? await import(url)
  const transport = cfg.transport ?? await (await import('../pool/transport.mjs')).poolTransport({
    rpc: cfg.rpc ?? globalThis.window?.SELORA?.rpc, programId, chain, selfBudget: cfg.selfBudget,
    signature: cfg.signature, pollMs: cfg.poll, timeoutMs: cfg.timeout })
  check(transport.trees, 'NETWORK')
  if (session) disconnect()
  const s = session = { name: w.name, chain, provider, account, programId, id, client, url: url && String(url), transport }
  try {
    s.stop = provider.features['standard:events']?.on('change', ({ accounts: L }) => {
      if (s === session && L && !L.some(x => x.address === account.address && x.chains.includes(chain))) disconnect()
    })
    await locked(s, async () => {
      if (!s.vault) {
        check(!silent, 'STORAGE')
        const seed = await client.generateSeed()
        check(seed.split(' ').length === 24, 'SEED')
        s.vault = fresh(seed, false)
        await persist(s)
      }
      await sync(s)
    })
    current(s)
    try { localStorage.setItem(storageKey, w.name) } catch {}
    show(s)
    if (cfg.interval !== 0) {
      s.timer = setInterval(() => { if (!busy && !globalThis.document?.hidden) refresh(true).catch(noop) }, cfg.interval ?? 8000)
      s.timer.unref?.()
    }
  } catch (e) { if (session === s) disconnect(); throw e }
}
export const connect = w => exclusive(() => attach(w, false))
export async function resume() {
  let name
  try { name = localStorage.getItem(storageKey) } catch {}
  if (!name || session) return
  for (let i = 0; i < 2; i++) {
    const w = wallets().find(x => x.name === name && x.found)
    if (w && !session) return exclusive(() => attach(w, true)).catch(noop)
    if (!i) await new Promise(r => setTimeout(r, 600))
  }
}
const asset = (s, a) => s.assets.find(x => x.id === a || symbol(x) === a) ?? fail('ASSET')
function groups(s) {
  const reserved = new Set(s.vault.data.orders.flatMap(o => o.nfs))
  const lists = { bal: [], locked: [], reserved: [], pending: s.state.pending }
  for (const n of s.state.notes)
    lists[n.unlockDay > Math.floor(now() / 86400) ? 'locked' : reserved.has(hex(n.nf)) ? 'reserved' : 'bal'].push(n)
  return lists
}
function show(s) {
  current(s)
  const { done, act, last, meters } = s.state
  for (const [key, list] of Object.entries(groups(s))) {
    const sums = new Map()
    for (const n of list) sums.set(n.asset, (sums.get(n.asset) ?? 0n) + n.amount)
    A[key] = Object.fromEntries([...sums].map(([id, n]) => { const a = asset(s, id); return [symbol(a), units(n, a)] }))
  }
  const open = s.vault.data.orders.filter(o => o.view).map(o => ({ ...o.view, id: o.id }))
  delete A.error
  Object.assign(A, { on: true, address: s.account.address, wallet: s.name, open, done, act, leaves: last, meters })
  emit()
}
const total = list => list.reduce((sum, n) => sum + n.amount, 0n)
const available = (s, a) => groups(s).bal.filter(n => n.asset === a.id)
const u64 = n => { check(n > 0n && n < 2n ** 64n, 'AMOUNT'); return n }
function scale(x, d, truncate = false) {
  const m = /^(\d{1,80})(?:\.(\d{0,80}))?(?:e([+-]?\d{1,3}))?$/i.exec(String(x))
  check(m, 'AMOUNT')
  const digits = BigInt(m[1] + (m[2] ?? '')), power = d + Number(m[3] ?? 0) - (m[2]?.length ?? 0)
  if (power >= 0) return digits * 10n ** BigInt(power)
  const divisor = 10n ** BigInt(-power)
  check(truncate || !(digits % divisor), 'AMOUNT')
  return digits / divisor
}
function exact(s, a, x) {
  const max = total(available(s, a))
  return u64(typeof x === 'number' && x === units(max, a) ? max : scale(x, a.decimals))
}
function select(s, a, need) {
  const notes = available(s, a).sort((x, y) => Number(y.amount - x.amount))
  check(total(notes) >= need, 'BALANCE')
  const one = need && notes.findLast(n => n.amount >= need)
  if (one) return [one]
  const first = new Map()
  for (const n of notes) {
    const key = n.tree + '/' + n.unlockDay, head = first.get(key)
    if (!head) first.set(key, n)
    else if (head.amount + n.amount >= need && head.amount + n.amount - need < 2n ** 64n) return [head, n]
  }
  fail('MERGE')
}
async function sign(s, args) {
  const feature = s.provider.features['solana:signAndSendTransaction']
  check(feature && args.kind === 'deposit', 'WALLET')
  const transaction = await s.transport.build({ ...args, payer: s.account.address, programId: s.programId })
  current(s)
  const [result] = await feature.signAndSendTransaction({ account: s.account, chain: s.chain, transaction })
  check(result.signature instanceof Uint8Array && result.signature.length === 64, 'WALLET')
  return base58(result.signature)
}
async function settled(s, tx) {
  const end = Date.now() + (cfg.timeout ?? 120000)
  do {
    current(s)
    try {
      await sync(s)
      const state = s.state
      const seen = state.act.some(a => a.tx === tx)
      if (seen && !state.pending.some(n => s.vault.data.rows.some(r => r[3] === tx && r[0] === 1 && r[4] === n.tree && r[5] === n.index))) {
        show(s)
        return tx
      }
    } catch (e) { if (e.code !== 'SYNC') throw e }
    await sleep()
  } while (Date.now() < end)
  fail(A.error ?? 'TIMEOUT')
}
async function fund(s, n, lock, stage) {
  check(backedUp(), 'BACKUP')
  const i = s.info, a = asset(s, lock ? i.seloraAsset : 1), amount = u64(scale(n, a.decimals))
  check(!i.paused && i.depositsEnabled !== false, 'PAUSED')
  if (!lock) {
    check(amount >= BigInt(i.minDeposit), 'INVALID_AMOUNT')
    check(amount <= s.balance, 'BALANCE')
    const used = await s.transport.deposits?.(s.account.address) ?? 0
    check(amount + BigInt(used) <= BigInt(i.addressCap) && amount + BigInt(i.deposited ?? 0) <= BigInt(i.totalCap), 'CAP')
  }
  const d = await s.client.prepareDeposit(s.vault.data.seed, a.id, amount, lock)
  stage('sign')
  const tx = await sign(s, { kind: 'deposit', asset: a.id, amount, lock, part: hex(d.part), memo: hex(d.memo) })
  stage('settle')
  check(await s.transport.confirm(tx), 'TIMEOUT')
  await settled(s, tx)
  return { tx }
}
export const deposit = (n, stage = noop) => action(s => fund(s, n, false, stage))
export const lock = (n, stage = noop) => action(s => fund(s, n, true, stage))

const fee = (s, kind) => BigInt(s.info.relayFees?.[kind] ?? s.info.relayFee)
const relay = s => {
  check(s.info.relay?.ready, s.info.relay?.low ? 'RELAY_LOW' : 'RELAY_OFF')
  const executor = address(s.info.relay.address)
  check(executor !== s.account.address, 'EXECUTOR')
  return executor
}
async function prove(s, inputs, order, stage) {
  const x = await run(s, 'prove', { seed: s.vault.data.seed, programId: s.programId, feeBps: s.info.feeBps,
    inputs, leaves: s.state.leaves[inputs[0].tree], order }, step => { if (step === 'witness' || step === 'prove') stage(step) })
  current(s)
  const id = hex(await s.client.externalHash(s.programId, x.order, x.memos))
  check(id.length === 64, 'PROOF')
  const body = { publicInputs: hex(x.publicInputs), proof: hex(x.proof), order: hex(s.client.orderBytes(x.order)), memos: x.memos.map(hex) }
  return { body, id, x }
}
async function reserve(s, id, inputs, order, view, self = false) {
  const key = view ? hex(crypto.getRandomValues(new Uint8Array(32))) : undefined
  s.vault.data.orders.push({ id, nfs: inputs.map(n => hex(n.nf)), until: order.deadline ?? order.expiresAt, view, key, self })
  await persist(s)
  show(s)
  return key
}
async function release(s, id) {
  s.vault.data.orders = s.vault.data.orders.filter(o => o.id !== id)
  await persist(s)
  show(s)
}
async function submit(s, inputs, order, stage, view) {
  const { body, id } = await prove(s, inputs, order, stage)
  stage(view ? 'hold' : 'submit')
  const key = await reserve(s, id, inputs, order, view)
  current(s)
  let r
  try {
    r = await api('relay/' + order.kind, body, key)
    check(r.id === id, 'RPC_UNAVAILABLE')
  } catch (e) {
    // 请求有可能已被接收。超时后不生成第二份证明，也不切到自提。
    if (!['RPC_UNAVAILABLE', 'DUPLICATE'].includes(e.code)) await release(s, id)
    throw e
  }
  const end = Date.now() + (cfg.timeout ?? 120000)
  if (!view) stage('settle')
  do {
    current(s)
    if (failed(r)) {
      await release(s, id)
      fail(codes.has(r.code) ? r.code : 'REVERT')
    }
    if (view && r.status === 'held') return { open: true, id }
    if (r.status === 'settled') return { id, tx: await settled(s, r.signature) }
    await sleep()
    r = await api('relay/' + id)
  } while (Date.now() < end)
  fail('TIMEOUT')
}
export const cancel = id => action(async s => {
  const job = s.vault.data.orders.find(o => o.id === id)
  check(job?.key, 'NOT_HELD')
  // 接单响应丢失后，本机已有撤单凭据，但链上的根可能还未固定。
  const end = Date.now() + (cfg.timeout ?? 120000)
  let state = await api('relay/' + id)
  while (state.status === 'queued' && Date.now() < end) {
    await sleep()
    current(s)
    state = await api('relay/' + id)
  }
  check(state.status === 'held', 'NOT_HELD')
  const r = await api('relay/' + id + '/cancel', { cancelKey: job.key })
  check(r.status === 'cancelled', 'NOT_HELD')
  await release(s, id)
})
const price = (a, p) => scale(p, 30, true) / 10n ** BigInt(a.decimals + 9)
export const place = (o, m, stage = noop) => action(async s => {
  const buy = o.side === 'buy', market = o.type === 'market', t = asset(s, address(m.address)), sol = asset(s, 1)
  check(['buy', 'sell'].includes(o.side) && ['market', 'limit', 'stop'].includes(o.type) &&
    t.id !== 1 && (!o.token || o.token === m.address) && (market || ['lte', 'gte'].includes(o.op)), 'INVALID_INPUT')
  const input = buy ? sol : t, output = buy ? t : sol
  const amountIn = exact(s, input, o.amount), inputs = select(s, input, amountIn)
  const executor = relay(s), relayFee = fee(s, market ? 'trade' : 'held'), slip = Math.round((o.slip ?? 1) * 100)
  check(slip >= 0 && slip < 10000, 'INVALID_INPUT')
  const deadline = market ? now() + 300 : Math.floor(o.exp / 1000)
  check(Number.isSafeInteger(deadline) && deadline > now(), 'EXPIRED')
  const after = n => n - n * BigInt(s.info.feeBps) / 10000n - relayFee
  const swap = buy ? after(amountIn) : amountIn
  check(swap > 0n, 'AMOUNT')
  let triggerPrice = 0n, minOut
  if (!market) {
    triggerPrice = o.triggerPrice != null ? BigInt(o.triggerPrice) : await guard(() =>
      price(t, m.priceSol) * scale(o.at, 18, true) / scale(m.marketCapUsd, 18, true), 'QUOTE')
    check(triggerPrice > 0n && triggerPrice < 2n ** 128n, 'QUOTE')
  }
  if (o.minOut != null) minOut = scale(o.minOut, 0)
  else {
    const gross = market ? await guard(async () => {
      const quote = cfg.quote ?? (await import('./api.js')).quote
      return scale((await quote(m, o.side, units(swap, input))).amountOut, output.decimals, true)
    }, 'QUOTE') : buy ? swap * 10n ** 12n / triggerPrice : swap * triggerPrice / 10n ** 12n
    minOut = (buy ? gross : after(gross)) * BigInt(10000 - slip) / 10000n
  }
  check(minOut > 0n && minOut < 2n ** 64n, 'MINIMUM')
  const venue = t.venue ?? ({ 'Bonding curve': 1, PumpSwap: 2, Raydium: 3 }[m.venue] ?? m.venue)
  const pair = m.pool ?? m.pair, pool = address(t.pool ?? pair)
  check([1, 2, 3].includes(venue) && (!pair || pool === pair) && pool !== s.account.address, 'INVALID_ROUTE')
  const order = { kind: 'trade', assetIn: input.id, amountIn, assetOut: output.id, minOut, deadline,
    venue, pool, triggerKind: market ? 0 : o.op === 'lte' ? 1 : 2, triggerPrice, executor, relayFee }
  const r = await submit(s, inputs, order, stage, market ? null : { ...o, token: m.address })
  return r.open ? r : A.done.find(d => d.tx === r.tx) ?? fail('SYNC')
})

export const openMeter = ({ lamports, payee, unitLamports, expiresAt }, stage = noop) => action(async s => {
  const credit = u64(scale(lamports, 0)), unit = u64(scale(unitLamports, 0))
  const count = Number(credit / unit)
  check(credit % unit === 0n && count > 0 && count <= 4096, 'UNITS')
  check(Number.isSafeInteger(expiresAt) && expiresAt > now(), 'EXPIRED')
  check(address(payee) !== s.account.address, 'ADDRESS')
  const executor = relay(s), relayFee = fee(s, 'meter'), amount = u64(credit + relayFee)
  const inputs = select(s, asset(s, 1), amount), m = await s.client.meter(count)
  const order = { kind: 'meter', amount, root: m.root, units: count, unitLamports: unit, payee, expiresAt, executor, relayFee }
  const { tx } = await submit(s, inputs, order, stage)
  return { tx, root: hex(m.root), units: count, unitLamports: String(unit), expiresAt, reveal: k => hex(m.reveal(k)) }
})
export const dayProof = (tier, day) => action(async s => {
  const minimum = u64(scale(tier?.amount ?? tier?.threshold ?? tier, 0))
  check(Number.isInteger(day) && day === Math.floor(now() / 86400), 'EXPIRED')
  const note = s.state.notes.find(n => n.asset === s.info.seloraAsset && n.amount >= minimum && n.unlockDay > day)
  check(note, 'BALANCE')
  const r = await run(s, 'proveDay', { seed: s.vault.data.seed, note, leaves: s.state.leaves[note.tree], tier: minimum, day })
  current(s)
  return { proof: hex(r.proof), publicInputs: hex(r.publicInputs) }
})
async function selfSubmit(s, inputs, order, stage) {
  check(s.transport.self, 'RELAY_OFF')
  const { id, body, x } = await prove(s, inputs, order, stage)
  const parts = await s.client.split(x.proof, x.publicInputs)
  check(parts.begin.length && parts.queries.length, 'PROOF')
  const { transport, programId, account, provider } = s
  const v = s.vault.data
  ;(v.payers ??= []).push(id)
  await reserve(s, id, inputs, order, null, true)
  stage('sign')
  current(s)
  let sent = false
  try {
    const wallet = await transport.self({ account, provider, programId, body, id })
    const payer = address(wallet.payer)
    check(payer !== account.address, 'ADDRESS')
    const part = async (kind, data, index) => {
      const args = { kind, payer, programId, body, id, index, data }
      for (let i = 0; i < 6; i++) {
        current(s)
        try {
          if (kind === 'finish') sent = true
          const tx = await wallet.send(args)
          if (await transport.confirm(tx)) return tx
        } catch (e) {
          if (!['RPC_UNAVAILABLE', 'TIMEOUT', 'BLOCKHASH_EXPIRED'].includes(e.code)) throw e
        }
        // 仅对幂等分片补发。finish 状态未知时保留占用，绝不签第二笔。
        const status = await transport.status(id, payer)
        if (kind === 'finish') return status?.signature ?? fail('TIMEOUT')
        if (status?.[kind === 'query' ? 'queries' : 'begin']?.includes(index)) return
        await sleep()
      }
      fail('TIMEOUT')
    }
    for (const [i, bytes] of parts.begin.entries()) await part('begin', bytes, i)
    const results = await Promise.allSettled(parts.queries.map((data, i) => part('query', data, i)))
    const bad = results.find(x => x.status === 'rejected')
    if (bad) throw bad.reason
    stage('settle')
    const tx = await part('finish', new Uint8Array(), 0)
    try { await wallet.close(); v.payers = v.payers.filter(p => p !== id); await persist(s) } catch {}
    return { tx: await settled(s, tx), self: true, relayFee: '0', received: String(order.amount), refundPending: !!v.payers?.includes(id) }
  } catch (e) {
    if (!sent || ['REJECTED', 'REVERT'].includes(e.code)) await release(s, id)
    throw e
  }
}
export const recoverPayers = () => action(async s => {
  const v = s.vault.data
  for (const id of v.payers ?? []) {
    check(!v.orders.some(o => o.id === id), 'BUSY')
    await s.transport.recover({ account: s.account, id })
    v.payers = v.payers.filter(x => x !== id)
    await persist(s)
  }
})
async function exit(s, key, n, to, stage, merge) {
  const a = asset(s, key), need = merge ? 0n : exact(s, a, n), inputs = select(s, a, need)
  if (!merge) check(address(to) !== s.account.address && to !== s.programId, 'ADDRESS')
  const base = { kind: 'exit', asset: a.id, deadline: now() + 300 }
  const self = () => selfSubmit(s, inputs, { ...base, amount: need, recipient: to, executor: zero, relayFee: 0n }, stage)
  if (!merge && !s.info.relay?.ready) return self()
  const executor = relay(s)
  let relayFee = fee(s, 'exit')
  if (a.id !== 1 && a.exitFee != null) relayFee = BigInt(a.exitFee)
  else if (a.id !== 1 && relayFee) {
    const p = a.price != null ? BigInt(a.price) : price(a, (cfg.markets ?? ui)?.by.get(a.mint)?.priceSol)
    check(p > 0n, 'QUOTE')
    relayFee = (relayFee * 10n ** 12n + p - 1n) / p
  }
  const amount = merge ? relayFee + 1n : need
  check(merge ? total(inputs) > amount : amount > relayFee, 'RELAY_FEE')
  const order = { ...base, amount, recipient: merge ? executor : to, executor, relayFee }
  try {
    const { tx } = await submit(s, inputs, order, stage)
    return { tx, self: false, relayFee: String(relayFee), received: String(amount - relayFee) }
  } catch (e) {
    if (!merge && ['RELAY_LOW', 'RELAY_OFF'].includes(e.code) && !s.vault.data.orders.some(o => o.nfs.includes(hex(inputs[0].nf)))) return self()
    throw e
  }
}
export const withdraw = (a, n, to, stage = noop) => action(s => exit(s, a, n, to, stage, false))
export const merge = (a, stage = noop) => action(s => exit(s, a, null, null, stage, true))
export const refresh = quiet => action(show, quiet === true)
export const setBackedUp = () => action(async s => { s.vault.data.backup = true; await persist(s); show(s) })
export const restore = words => action(async s => {
  const seed = (Array.isArray(words) ? words.join(' ') : String(words)).trim().split(/\s+/).join(' ')
  check(seed.split(' ').length === 24, 'SEED')
  await guard(() => s.client.keys(seed), 'SEED')
  const old = s.vault, v = old.data
  if (seed !== v.seed) {
    check(!(v.orders.length || v.payers?.length || s.state.notes.length || s.state.pending.length || s.state.meters.length), 'BUSY')
    s.vault = fresh(seed, true)
  } else v.backup = true
  try { await sync(s); await persist(s); show(s) } catch (e) { s.vault = old; throw e }
})

async function history(prev = []) {
  const start = Math.max(prev.length - 64, 0), rows = prev.slice(0, start)
  let page
  do {
    const from = rows.length
    page = await api('pool/events?from=' + from)
    check(page.from === from && Array.isArray(page.items) && page.next === from + page.items.length &&
      Number.isSafeInteger(page.total) && page.total >= page.next && (page.items.length || page.next === page.total))
    for (const r of page.items) {
      check(Array.isArray(r) && r[1] >= (rows.at(-1)?.[1] ?? 0))
      if (start && rows.length < prev.length && JSON.stringify(r) !== JSON.stringify(prev[rows.length])) return history()
      rows.push(r)
    }
  } while (rows.length < page.total)
  return rows
}
const failed = r => ['expired', 'cancelled', 'failed'].includes(r.status)
async function update(s, full) {
  const v = s.vault.data, rows = await history(full ? [] : v.rows)
  const [info, trees, balance] = await Promise.all([api('pool/info'), s.transport.trees(), s.transport.balance(s.account.address)])
  current(s)
  check(info.programId === s.programId && info.trees.length === trees.length)
  for (const t of trees) {
    const x = info.trees.find(a => a.treeId === t.treeId)
    check(x && x.count === t.count && x.inserted === t.inserted && x.root === hex(t.root))
  }
  const assets = info.assets.slice()
  if (!assets.some(a => a.id === 1)) assets.push({ id: 1, decimals: 9 })
  check(assets.every(a => Number.isInteger(a.id) && a.id > 0 && Number.isInteger(a.decimals) && a.decimals >= 0 && a.decimals <= 255))
  check(assets.find(a => a.id === 1).decimals === 9 && new Set(assets.map(a => a.id)).size === assets.length)
  const same = v.rows && JSON.stringify(v.rows) === JSON.stringify(rows)
  const tag = JSON.stringify([info.trees, assets]), cached = !full && same && s.tag === tag && s.seed === v.seed
  const state = cached ? s.state : await run(s, 'scan', { seed: v.seed, rows, trees: info.trees, assets })
  const orders = []
  for (const job of v.orders) {
    if (job.nfs.some(n => state.used.has(n))) continue
    if (job.self) { if (now() <= job.until) orders.push(job); continue }
    const r = await api('relay/' + job.id).catch(e => e.code === 'NOT_FOUND' && now() > job.until ? { status: 'expired' } : null)
    if (!r || !failed(r)) orders.push(job)
  }
  current(s)
  const dirty = !same || orders.length !== v.orders.length
  Object.assign(v, { rows, orders })
  if (dirty) await persist(s)
  Object.assign(s, { state, info, assets, tag, seed: v.seed, balance: BigInt(balance) })
}
async function sync(s) {
  try {
    try { await update(s, false) }
    catch (e) {
      if (!(s.vault.data.rows?.length > 64) || e.code === 'STORAGE') throw e
      await update(s, true)
    }
  } catch (e) {
    if (s === session && A.on) { Object.assign(A, blank(), { error: 'SYNC' }); emit() }
    fail(e.code === 'STORAGE' ? 'STORAGE' : 'SYNC')
  }
}
