// 网站和试水脚本共用。后端负责按原字节定时重播。
const error = (code, signature) => Object.assign(Error(code), { code, signature })

async function request(base, path, signal, body) {
  const deadline = AbortSignal.timeout(15000)
  const response = await fetch(base + '/api/' + path, {
    cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    ...body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  })
  const data = await response.json()
  if (response.ok && !data?.error) return data
  const code = data?.error?.code
  if (response.status === 409 && ['MIGRATED', 'PENDING'].includes(code)) throw error(code.toLowerCase())
  if (response.status === 503 && code === 'BUSY') throw error('busy')
  if (response.status < 500 && response.status !== 408) throw error(code === 'SLIPPAGE' ? 'slippage' : 'failed')
  throw error('unknown')
}

export function statusPath(signature, { blockhash, lastValidBlockHeight }) {
  const path = 'status/' + encodeURIComponent(signature)
  if (!lastValidBlockHeight) return path
  return path + '?' + new URLSearchParams({ lastValidBlockHeight, ...blockhash && { blockhash } })
}

export async function broadcastAndConfirm(tx, opt = {}) {
  const { base = '', signal, pollMs = 1400, timeoutMs = 90000, lastValidBlockHeight } = opt
  const { getBase58Decoder, getTransactionDecoder, getCompiledTransactionMessageDecoder } = await import('../../vendor/pad-launch.js')
  const decoded = getTransactionDecoder().decode(tx)
  const blockhash = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes).lifetimeToken
  const signature = getBase58Decoder().decode(Object.values(decoded.signatures)[0])
  const path = statusPath(signature, { blockhash, lastValidBlockHeight })
  if (signal?.aborted) throw error('rejected')
  opt.guard?.()
  const body = { tx: btoa(String.fromCharCode(...tx)), ...lastValidBlockHeight && { lastValidBlockHeight: Number(lastValidBlockHeight) } }
  let accepted = false
  try {
    const result = await request(base, 'send', signal, body)
    accepted = result?.signature === signature
  } catch (e) {
    if (['migrated', 'pending', 'busy', 'failed', 'slippage'].includes(e?.code)) throw e
  }
  opt.onBroadcast?.(signature, accepted)
  // 时间只限制连续无法核实的等待。只要节点仍能证明有效，就继续等链高。
  let deadline = Date.now() + timeoutMs, retried = false
  while (!signal?.aborted) {
    const state = await request(base, path, signal).catch(() => null)
    if (['confirmed', 'finalized'].includes(state?.status)) {
      if (state.err) throw error(state.err === 'SLIPPAGE' ? 'slippage' : 'failed', signature)
      return signature
    }
    if (lastValidBlockHeight && state?.status === 'expired' && state.err === null) throw error('expired', signature)
    // /send 可能在抵达服务前中断。核实服务端无该签名记录后只补交一次原请求。
    if (!accepted && !retried && lastValidBlockHeight && state?.unbound === true && state.status === null && !signal?.aborted) {
      retried = true
      const retry = await request(base, 'send', signal, body).catch(() => null)
      if (retry?.signature === signature) opt.onBroadcast?.(signature, true)
    }
    if (lastValidBlockHeight && state?.valid === true) deadline = Date.now() + timeoutMs
    const remaining = deadline - Date.now()
    if (remaining <= 0 || signal?.aborted) break
    await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, remaining)))
  }
  // 无发行有效高度的交易仍由原来的交易、迁移及领费界面处理不确定结果。
  throw error(lastValidBlockHeight ? 'unknown' : 'timeout', signature)
}
