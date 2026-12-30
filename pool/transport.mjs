import { base58, message, transaction } from './wire.mjs'
import { vaultId } from './vault.mjs'

const conf = { commitment: 'confirmed' }, system = '1'.repeat(32)
const b64 = bytes => btoa(String.fromCharCode(...bytes))
const fail = code => { throw Object.assign(Error(code), { code }) }
const check = (ok, code = 'RPC_UNAVAILABLE') => { if (!ok) fail(code) }
const amount = x => {
  check((Number.isSafeInteger(x) || typeof x === 'bigint') && x >= 0)
  return BigInt(x)
}
export async function poolTransport({ rpc, programId, chain, selfBudget, signature, pollMs, timeoutMs }) {
  if (typeof rpc === 'string') {
    const endpoint = rpc
    let id = 0
    rpc = async (method, params) => {
      const r = await fetch(endpoint, { method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
      check(r.ok)
      const data = await r.json()
      check(!data.error && Object.hasOwn(data, 'result'))
      return data.result
    }
  }
  check(typeof rpc === 'function', 'NETWORK')
  const { createProgram } = await import('./program.mjs')
  const program = createProgram({ rpc, programId, signature })
  const budget = async () => {
    const [session, page, reserve] = await Promise.all([6744, 24, 0].map(async size =>
      amount(await rpc('getMinimumBalanceForRentExemption', [size, conf]))))
    // 两个新桶、分片、退款与补发的垫资，剩余款项随 Session 租金一并退回。
    return session + 2n * page + reserve + 5000n * 64n
  }
  return { ...createTransport({ ...program, chain, pollMs, timeoutMs, selfBudget: selfBudget ?? budget }), deposits: program.deposits }
}
function transfer(payer, to, n, blockhash) {
  const data = new Uint8Array(12)
  data[0] = 2
  new DataView(data.buffer).setBigUint64(4, n, true)
  const keys = [{ pubkey: payer, isSigner: true, isWritable: true }, { pubkey: to, isWritable: true }]
  return message({ payer, blockhash, version: 'legacy', instructions: [{ programId: system, keys, data }] })
}

// 付款人必须先持久化再请求钱包注资。库里保留不可导出的 CryptoKey，不存订单或钱包地址。
async function record(id, value) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('selora.sol.payers', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('keys')
    req.onblocked = req.onerror = reject
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction('keys', value === undefined ? 'readonly' : 'readwrite', { durability: 'strict' })
        const store = tx.objectStore('keys')
        const op = value === undefined ? store.get(id) : value === null ? store.delete(id) :
          value.funding ? store.put(value, id) : store.add(value, id)
        tx.oncomplete = () => resolve(op.result)
        tx.onabort = tx.onerror = reject
      } catch (e) { reject(e) } finally { db.close() }
    }
  }).catch(() => fail('STORAGE'))
}

export function createTransport({ rpc, programId, instructions, trees, status, selfBudget,
  chain = 'solana:mainnet', pollMs = 400, timeoutMs = 90000, units, priority, heapSize = 262144, loadedAccountsDataSizeLimit }) {
  async function call(method, ...params) {
    try { return await rpc(method, params) } catch { fail('RPC_UNAVAILABLE') }
  }
  const balance = async payer => amount((await call('getBalance', payer, conf))?.value)
  const fee = async msg => amount((await call('getFeeForMessage', b64(msg), conf))?.value)
  async function latest() {
    const block = (await call('getLatestBlockhash', conf))?.value
    check(block?.blockhash && Number.isSafeInteger(block.lastValidBlockHeight))
    return block
  }
  async function confirmed(signature) {
    const r = await call('getSignatureStatuses', [signature], { searchTransactionHistory: true })
    check(r?.value?.length === 1)
    const s = r.value[0]
    if (!s || !['confirmed', 'finalized'].includes(s.confirmationStatus)) return false
    check(s.err === null, 'REVERT')
    return true
  }
  async function confirm(signature) {
    const end = Date.now() + timeoutMs
    do {
      if (await confirmed(signature)) return true
      await new Promise(r => setTimeout(r, pollMs))
    } while (Date.now() < end)
    return false
  }
  const wait = async sig => check(await confirm(sig), 'TIMEOUT')
  async function buildMessage(args) {
    check(!args.programId || args.programId === programId, 'NETWORK')
    check(['deposit', 'begin', 'query', 'finish', 'close'].includes(args.kind), 'INVALID_INPUT')
    const list = await instructions({ ...args, programId })
    check(list?.length && list.every(x => x.programId === programId), 'INVALID_INPUT')
    const { blockhash } = await latest()
    const deposit = args.kind === 'deposit'
    const opts = deposit ? { version: 'legacy' } : { units, priority, heapSize, loadedAccountsDataSizeLimit }
    // 含自我 CPI 及 append 的存入超过 legacy 的默认 CU 预算。
    if (deposit && list[0].keys[6]?.pubkey === programId && list.some(x => x.data[0] === 10)) {
      const data = Uint8Array.of(2, 0, 0, 0, 0)
      new DataView(data.buffer).setUint32(1, 1400000, true)
      return message({ payer: args.payer, blockhash, ...opts, instructions: [
        { programId: 'ComputeBudget111111111111111111111111111111', keys: [], data }, ...list] })
    }
    return message({ payer: args.payer, blockhash, instructions: list, ...opts })
  }
  const build = async args => transaction(await buildMessage(args))
  const keyId = (account, id) => vaultId(chain, programId, account.address + '/' + id)
  async function broadcast(saved, msg) {
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', saved.key, msg))
    const tx = base58(sig)
    try {
      const sent = await call('sendTransaction', b64(transaction(msg, sig)), {
        encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 0 })
      check(sent === tx)
    } catch (e) {
      if (!await confirmed(tx)) throw e
    }
    return tx
  }
  async function recover({ account, id }) {
    const k = await keyId(account, id), saved = await record(k)
    if (!saved) return
    const { payer } = saved
    // 中断时租金可能仍在 Session。先收回租金，避免销毁付款密钥后退款无人可领。
    const state = await status(id, payer)
    check(state && (state.signature || Array.isArray(state.begin)))
    if (!state.signature && state.begin.length) {
      const msg = await buildMessage({ kind: 'close', id, payer, programId })
      await wait(await broadcast(saved, msg))
    }
    let n = await balance(payer)
    // 钱包有可能已经广播却没有返回签名。等原 blockhash 过期后再核对一次余额。
    if (!n) {
      const height = await call('getBlockHeight', { commitment: 'finalized' })
      check(Number.isSafeInteger(height) && height > saved.until, 'TIMEOUT')
      n = await balance(payer)
      if (!n) { await record(k, null); return }
    }
    const { blockhash } = await latest()
    const refund = value => transfer(payer, account.address, value, blockhash)
    const cost = await fee(refund(n))
    check(n > cost, 'BALANCE')
    const tx = await broadcast(saved, refund(n - cost))
    await wait(tx)
    await record(k, null)
    return tx
  }
  async function self({ account, provider, programId: program = programId, body, id }) {
    check(program === programId && account?.address && id, 'NETWORK')
    check(selfBudget != null, 'RELAY_OFF')
    const k = await keyId(account, id)
    let saved = await record(k)
    if (!saved) {
      const wallet = provider?.features?.['solana:signAndSendTransaction']
      check(wallet?.signAndSendTransaction && account.chains?.includes(chain), 'WALLET')
      const n = amount(typeof selfBudget === 'function' ? await selfBudget({ programId, body, id }) : selfBudget)
      check(n > 0n && n < 1n << 64n, 'BALANCE')
      const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])
      const payer = base58(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
      const { blockhash, lastValidBlockHeight } = await latest()
      const msg = transfer(account.address, payer, n, blockhash)
      check(await balance(account.address) >= n + await fee(msg), 'BALANCE')
      saved = { payer, key: pair.privateKey, until: lastValidBlockHeight }
      await record(k, saved)
      let reply
      try {
        reply = await wallet.signAndSendTransaction({ account, chain, transaction: transaction(msg) })
      } catch (e) {
        if (e?.code === 4001) { await record(k, null); fail('REJECTED') }
        fail('WALLET')
      }
      const sig = reply?.[0]?.signature
      check(sig instanceof Uint8Array && sig.length === 64, 'WALLET')
      saved.funding = base58(sig)
      await record(k, saved)
    }
    if (saved.funding) await wait(saved.funding)
    const { payer } = saved
    check(await balance(payer) > 0n, saved.funding ? 'BALANCE' : 'TIMEOUT')
    const send = async args => {
      check(['begin', 'query', 'finish'].includes(args.kind) && args.id === id && args.payer === payer, 'INVALID_INPUT')
      const msg = await buildMessage({ ...args, body, payer })
      return broadcast(saved, msg)
    }
    return { payer, send, close: () => recover({ account, id }) }
  }
  return { balance, trees, build, confirm, status, self, recover }
}
