import { activeWallet, draftWallet } from './acct.js'
import { broadcastAndConfirm } from './flow/broadcast.js'

const kit = () => import('../vendor/pad-launch.js')
const error = (code, signature) => Object.assign(Error(code), { code, signature })
const check = ok => { if (!ok) throw error('failed') }
const equal = (a, b) => a.length === b?.length && a.every((x, i) => x === b[i])
const classify = e => {
  const detail = String(e?.code || e) + ' ' + (e?.message || '')
  if (/4001|reject|declin|cancel|denied/i.test(detail)) return 'rejected'
  if (/slippage/i.test(detail)) return 'slippage'
  if (/timeout|timed out|abort/i.test(detail)) return 'timeout'
  return 'failed'
}
async function verify(address, message, signature) {
  const bytes = (await kit()).getBase58Encoder().encode(address)
  const key = await crypto.subtle.importKey('raw', bytes, 'Ed25519', false, ['verify'])
  check(signature?.length === 64 && await crypto.subtle.verify('Ed25519', key, signature, message))
}
async function sign(feature, fn) {
  const session = activeWallet()
  try {
    const wallet = session?.provider.features['solana:' + feature]
    check(wallet?.[feature])
    const result = await fn(wallet, session.account)
    check(session === activeWallet())
    return result
  } catch (e) { throw error(classify(e)) }
}

export async function signMessage(bytes) {
  if (draftWallet) return draftWallet.signMessage(bytes)
  const message = new Uint8Array(bytes)
  return sign('signMessage', async (wallet, account) => {
    const [r] = await wallet.signMessage({ account, message: message.slice() })
    check(!r.signedMessage || equal(message, r.signedMessage))
    await verify(account.address, message, r.signature)
    return new Uint8Array(r.signature)
  })
}
export async function signTransactions(list) {
  if (draftWallet) return draftWallet.signTransactions(list)
  return sign('signTransaction', async (wallet, account) => {
    const { getTransactionDecoder, getTransactionEncoder, getCompiledTransactionMessageDecoder, readBudget } = await kit()
    const decode = bytes => getTransactionDecoder().decode(bytes)
    const original = list.map(bytes => decode(new Uint8Array(bytes)))
    check(original.length && original.every(t => Object.hasOwn(t.signatures, account.address)))
    for (const tx of original) readBudget(getCompiledTransactionMessageDecoder().decode(tx.messageBytes))
    const result = await wallet.signTransaction(...list.map(tx => ({ account, chain: 'solana:mainnet', transaction: new Uint8Array(tx) })))
    check(result.length === list.length)
    return Promise.all(original.map(async (tx, i) => {
      const signed = decode(result[i].signedTransaction)
      check(equal(tx.messageBytes, signed.messageBytes))
      // 扩展可能清空其他签名槽。只从回包取当前钱包的签名，临时密钥签名沿用原件。
      const signatures = { ...tx.signatures, [account.address]: signed.signatures[account.address] }
      await Promise.all(Object.entries(signatures).map(([address, sig]) => verify(address, tx.messageBytes, sig)))
      return getTransactionEncoder().encode({ ...tx, signatures })
    }))
  })
}

async function api(path, body, timeout = 15000) {
  const response = await fetch('/api/' + path, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
    ...body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  })
  const data = await response.json()
  if (!response.ok || data?.error) throw error(classify(data?.error || 'failed'))
  return data
}
export const tradeRpc = (mint, owner) => async (method, params) => {
  const { result } = await api('trade-rpc', { method, params, mint, owner })
  return result
}

export async function sendAndConfirm(tx, opt = {}) {
  if (draftWallet) return draftWallet.sendAndConfirm(tx, opt)
  return broadcastAndConfirm(tx, opt)
}
