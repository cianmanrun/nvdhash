import * as a from '../../../app/js/pool-account.js'
import * as client from '../../../app/pool/client/index.mjs'
import { base58, decodeTransaction, transaction } from '../../../app/pool/wire.mjs'
import { createTransport } from '../../../app/pool/transport.mjs'
import { instructions } from './instructions.mjs'

const random = () => base58(crypto.getRandomValues(new Uint8Array(32)))
const check = (v, code) => { if (!v) throw Error(code) }
async function expect(fn, code) {
  try { await fn() } catch (e) { if (e.code === code) return; throw e }
  throw Error(code)
}
const wait = () => new Promise(r => setTimeout(r, 400))
async function until(fn) {
  for (let i = 0; i < 40; i++) {
    try { if (await fn()) return } catch (e) { if (e.code !== 'SYNC') throw e }
    await wait()
  }
  throw Error('POLL')
}
async function checkVault(words) {
  const open = indexedDB.open('selora.sol.pool', 1)
  const db = await new Promise((yes, no) => { open.onsuccess = () => yes(open.result); open.onerror = no })
  try {
    const read = db.transaction('vault').objectStore('vault').getAll()
    const values = await new Promise((yes, no) => { read.onsuccess = () => yes(read.result); read.onerror = no })
    const [v] = values
    check(values.length === 1 && v.key.extractable === false && v.key.algorithm.name === 'AES-GCM' &&
      !new TextDecoder().decode(v.box).includes(words.join(' ')) && v.iv.length === 12, 'VAULT')
  } finally { db.close() }
}
export async function journey(origin) {
  const timing = {}, stages = [], signers = [], pair = await crypto.subtle.generateKey('Ed25519', false, ['sign','verify'])
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), address = base58(publicKey)
  let secrets = [], scanned = 0
  async function request(path, options) {
    const raw = path + JSON.stringify(options?.headers ?? {}) + (options?.body ?? '')
    check(!secrets.some(x => raw.includes(x)), 'PRIVACY')
    scanned++
    return fetch(origin + path, options)
  }
  const call = async (name, ...args) => {
    const r = await request('/test/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
    check(r.ok, 'FIXTURE_' + name)
    return r.json()
  }
  const rpc = (method, params) => call('rpc', method, params)
  const programId = await call('fund', address)
  const chains = ['solana:mainnet'], account = { address, chains, publicKey }
  const provider = { name: 'Local', chains, features: {
    'standard:connect': { connect: async () => ({ accounts: [account] }) },
    'solana:signAndSendTransaction': { async signAndSendTransaction({ account: user, chain, transaction: raw }) {
      const { payer, message, instructions: list } = decodeTransaction(raw)
      check(user === account && chain === chains[0] && payer === address && list[0].data[0] === 2, 'WALLET')
      signers.push(list[0].programId === programId ? 'deposit' : 'fund')
      const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, message))
      const id = await rpc('sendTransaction', [btoa(String.fromCharCode(...transaction(message, signature))), { encoding: 'base64' }])
      check(id === base58(signature), 'SIGNATURE')
      return [{ signature }]
    } }
  } }
  let checked
  const transport = createTransport({ rpc, programId, trees: () => call('trees'), status: (...args) => call('status', ...args),
    selfBudget: 1000000n, async instructions(args) {
      // 自提不会把证明交给代发。这里独立核对完整证明和逐片内容。
      if (args.kind === 'begin' && args.index === 0) {
        const { proof, publicInputs } = args.body
        check(await client.verify(proof, publicInputs), 'SELF_PROOF')
        checked = client.split(proof, publicInputs)
      }
      if (['begin','query'].includes(args.kind)) {
        const part = checked[args.kind === 'begin' ? 'begin' : 'queries'][args.index]
        check(part.length === args.data.length && part.every((b, i) => b === args.data[i]), 'SELF_PIECE')
      }
      return instructions(args)
    } })
  a.configurePool({ transport, programId, fetch: request, interval: 0, timeout: 18000 })
  const connect = () => a.connect({ name: provider.name, provider })
  async function timed(name, fn) {
    const start = performance.now(), result = await fn()
    timing[name] = Math.round(performance.now() - start)
    return result
  }
  try {
    await connect()
    const words = a.phrase(), phrase = words.join(' ')
    check(words.length === 24 && !a.backedUp(), 'WORDS')
    secrets = [phrase, encodeURIComponent(phrase), words.join('+'), JSON.stringify(words), btoa(phrase),
      Array.from(new TextEncoder().encode(phrase), b => b.toString(16).padStart(2, '0')).join('')]
    await expect(() => a.deposit(1), 'BACKUP')
    await a.setBackedUp()
    await timed('deposit', () => a.deposit(1))
    check(a.solBal() === 1, 'DEPOSIT')
    await call('tamper', true)
    await expect(a.refresh, 'SYNC')
    check(a.solBal() === 0 && a.A.error === 'SYNC', 'SYNC')
    await call('tamper', false)
    await a.refresh()
    const info = await (await request('/api/pool/info')).json(), mint = info.assets[1].mint
    const trade = (side, type, amount) => a.place({ side, type, amount, minOut: '1', op: 'lte',
      triggerPrice: '800000000000', exp: Date.now() + 300000 }, { address: mint }, k => stages.push(k))
    const buy = await timed('buy', () => trade('buy', 'market', .2))
    check(buy.got > 0 && a.solBal() === .8 && stages.join() === 'witness,prove,submit,settle', 'BUY')
    const held = await timed('hold', () => trade('buy', 'limit', .1))
    check(held.open && a.A.reserved.sol === .8 && a.solBal() === 0, 'HOLD')
    await call('spot', '800000000000')
    await timed('trigger', () => until(async () => {
      await a.refresh()
      return !a.A.open.length && a.A.done.length === 2 && a.solBal() === .7
    }))
    await call('spot', '1000000000000')
    const remove = await trade('buy', 'limit', .1)
    await checkVault(words)
    a.disconnect()
    await connect()
    check(a.A.open[0]?.id === remove.id, 'RECONNECT')
    await a.cancel(remove.id)
    check(!a.A.open.length && a.solBal() === .7, 'CANCEL')
    const sell = await timed('sell', () => trade('sell', 'market', a.held(mint)))
    check(sell.got > 0 && !a.held(mint), 'SELL')
    const payee = random()
    const m = await timed('meter', () => a.openMeter({ payee, lamports: 500000, unitLamports: 1000,
      expiresAt: Math.floor(Date.now() / 1000) + 300 }))
    check(m.units === 500 && a.A.meters[0]?.lamports === '500000', 'METER')
    const before = Math.round(a.solBal() * 1e9)
    const refund = await call('close', m.root, 2, m.reveal(2), payee)
    await until(async () => { await a.refresh(); return !a.A.meters.length })
    check(refund === '498000' && Math.round(a.solBal() * 1e9) === before + 498000, 'REFUND')
    await a.lock(5)
    check(a.A.locked[mint] === 5 && !a.held(mint), 'LOCK')
    const day = await timed('day', () => a.dayProof('5000000', Math.floor(Date.now() / 86400000)))
    check(await client.verifyDay(day.proof, day.publicInputs), 'DAY')
    const recipient = random()
    await expect(() => a.withdraw('sol', .03, address), 'ADDRESS')
    const exit = await timed('exit', () => a.withdraw('sol', .03, recipient))
    check(!exit.self && exit.received === await call('paid', recipient) &&
      BigInt(exit.received) === 30000000n - BigInt(info.relayFees.exit), 'EXIT')
    const to = random(), walletBefore = (await rpc('getBalance', [address])).value
    await call('off')
    const own = await timed('self', () => a.withdraw('sol', .03, to))
    const cost = walletBefore - (await rpc('getBalance', [address])).value
    check(own.self && !own.refundPending && checked && cost === 200000 && await call('paid', to) === '30000000', 'SELF')
    check(signers.join() === 'deposit,deposit,fund', 'SIGNERS')
    const remaining = a.solBal()
    check(remaining > 0 && a.A.act.filter(x => x.kind === 'withdraw').length === 2, 'HISTORY')
    a.disconnect()
    await new Promise((yes, no) => {
      const d = indexedDB.deleteDatabase('selora.sol.pool')
      d.onerror = d.onblocked = no
      d.onsuccess = yes
    })
    await connect()
    check(!a.solBal() && !a.backedUp(), 'CLEAR')
    await timed('restore', () => a.restore(words))
    check(a.solBal() === remaining && a.A.done.length === 3 && a.A.locked[mint] === 5 && a.backedUp(), 'RESTORE')
    return { ms: timing, scanned, refund, exit: exit.received, selfCost: cost, remaining, fills: a.A.done.length }
  } finally { a.disconnect() }
}
