import { api } from './core.js'

const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const signature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/
const fail = code => Object.assign(Error(code), { code })
const amount = n => /^\d{1,16}$/.test(n) && Number.isSafeInteger(+n)
const buy = n => Math.round(Number(n) * 1e9)

export async function pendingLaunches(owner, opt) {
  if (!address.test(owner)) throw fail('WALLET')
  const data = await api('launch/pending/' + owner, opt)
  if (data?.creator !== owner || !Array.isArray(data.items) || data.items.some(item =>
    item?.creator !== owner || ![item.mint, item.config, item.pool].every(a => address.test(a)) ||
    !['active', 'expired', 'failed', 'pending', 'landed'].includes(item.status) ||
    !amount(item.prepayLamports) || !/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(item.initialBuySol) || !amount(buy(item.initialBuySol)) ||
    typeof item.stagedWsol !== 'boolean' || item.tx != null && !signature.test(item.tx))) throw fail('other')
  return data.items
}

// 只接受原钱包和原 mint 的第二笔。钱包签名模块会复验并保留 mint 的部分签名。
export async function secondTransaction(item, result) {
  const { creator, mint, pool, config, stagedWsol, prepayLamports, initialBuySol } = item
  if (result?.mint !== mint || result.card?.owner !== creator || result.pool !== pool || result.config !== config ||
      result.stagedWsol !== stagedWsol || String(result.prepayLamports) !== String(prepayLamports) ||
      String(result.initialQuote?.amountIn ?? 0) !== String(buy(initialBuySol)) ||
      !amount(result.lastValidBlockHeight) || !+result.lastValidBlockHeight || !Array.isArray(result.transactions) || result.transactions.length !== 1)
    throw fail('other')
  const bytes = Uint8Array.from(atob(result.transactions[0]), c => c.charCodeAt(0))
  const { getTransactionDecoder, getCompiledTransactionMessageDecoder } = await import('../../vendor/pad-launch.js')
  const { signatures, messageBytes } = getTransactionDecoder().decode(bytes)
  if (getCompiledTransactionMessageDecoder().decode(messageBytes).lifetimeToken !== result.blockhash) throw fail('other')
  const keys = Object.keys(signatures)
  if (keys.length !== 2 || keys[0] !== creator || keys[1] !== mint || !signatures[mint] || signatures[creator]) throw fail('other')
  return bytes
}

export function createResume({ owner, item, attempted, signature: previous }, { current, onUpdate, base, wallet } = {}) {
  const controller = new AbortController(), { signal } = controller, opt = { base, signal }
  const { mint } = item
  const post = (path, body) => api('launch/' + path, { ...opt, body })
  const check = () => {
    signal.throwIfAborted()
    if (item.creator !== owner || current && current() !== owner) throw fail('WALLET')
  }
  let running, step, tx, uncertain = signature.test(previous) ? previous : null, recheck = !!attempted
  const update = (next, error) => {
    step = next
    if (!signal.aborted) onUpdate?.({ step, state: error ? 'error' : 'busy', sent: 1, code: error?.code,
      pending: !!uncertain, error: ['expired', 'unknown', 'rejected'].includes(error?.code) ? error.code : step === 'confirm' ? 'confirm' : 'other' })
  }
  async function run() {
    try {
      check()
      if (!tx) {
        update('prepare')
        if (recheck || item.status === 'pending' || item.status === 'landed' && !item.tx) {
          const fresh = (await pendingLaunches(owner, opt)).find(i => i.mint === mint)
          check()
          if (!fresh) {
            const model = await api('model/' + mint, opt)
            if (model.mint !== mint || model.creator !== owner) throw fail('other')
            return { mint }
          }
          if (fresh.config !== item.config || fresh.pool !== item.pool || fresh.stagedWsol !== item.stagedWsol ||
              String(fresh.prepayLamports) !== String(item.prepayLamports) || buy(fresh.initialBuySol) !== buy(item.initialBuySol))
            throw fail('other')
          item = fresh
        }
        recheck = true
        if (item.status === 'landed') tx = item.tx
        else if (item.status !== 'pending') {
          // 广播超时后只查原签名。只有后端证实之前的消息已过期或已失败才允许重签。
          if ((attempted || item.tx) && item.status === 'active') {
            uncertain ||= item.tx
            update('confirm')
            if (!uncertain) throw fail('PENDING')
            const result = await api('status/' + uncertain, opt)
            if (!result.err && ['confirmed', 'finalized'].includes(result.status)) tx = uncertain
          } else {
            const hint = item.tx || uncertain, replacing = attempted
            // 接口可能换好消息后丢失回包。下一次复查不得拿前一代签名去验证新消息。
            if (['expired', 'failed'].includes(item.status)) {
              attempted = false
              uncertain = null
            }
            const result = await post('resume', { mint, creator: owner, ...hint && { tx: hint } })
            if (replacing && result.reused !== false) throw fail('PENDING')
            const bytes = await secondTransaction(item, result)
            wallet ||= await import('../wallet-tx.js')
            check()
            uncertain = null
            attempted = false
            update('sign')
            const signed = await wallet.signTransactions([bytes])
            check()
            if (signed.length !== 1 || !signed[0]?.length) throw fail('other')
            try {
              attempted = true
              tx = await wallet.sendAndConfirm(signed[0], { signal, lastValidBlockHeight: result.lastValidBlockHeight })
            } catch (e) {
              if (signature.test(e.signature)) uncertain = e.code === 'expired' ? null : e.signature
              else attempted = false
              throw e
            }
          }
        }
      }
      check()
      update('confirm')
      if (!signature.test(tx)) throw fail('PENDING')
      const result = await post('confirm', { mint, tx })
      if (result.mint !== mint || result.tx !== tx) throw fail('confirm')
      return { mint, tx }
    } catch (e) {
      update(['PENDING', 'ALREADY_LAUNCHED'].includes(e.code) ? 'confirm' : step || 'prepare', e)
      throw e
    }
  }
  const abort = () => controller.abort()
  return { run: () => running ||= run().finally(() => { running = null }), abort, cancel: abort }
}
