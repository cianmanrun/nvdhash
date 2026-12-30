import { sessions } from './sessions.js'
import { statusPath } from './broadcast.js'
import { BLOCK, hex, sha } from '../../vendor/machine/wire.js'

export const steps = ['verify', 'upload', 'card', 'prepare', 'sign', 'confirm']
const fail = code => Object.assign(Error(code), { code })
const mintRE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const from64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const local = ['localhost', '127.0.0.1', '[::1]']
const receipts = new WeakMap()
const sessionKey = (owner, previous, machine, params, file) =>
  JSON.stringify([owner, previous, machine, String(params), file.name, file.size, file.lastModified])

// 只在同一钱包重新选定原件后恢复公开资料。权重本身始终从 File 读取。
export async function resumeForm(items, owner, { file, info }, store = sessions) {
  for (const m of items) {
    if (m.mint) continue
    const key = sessionKey(owner, '', m.publicKey, info.params, file)
    const state = await store.get(key)
    if (!state) continue
    if (state.manifest.expires <= Date.now() / 1000) await store.delete(key)
    else if (state.manifest.machine === m.publicKey && state.manifest.owner === owner) return state.form
  }
}

async function machineClient() {
  const [verify, upload, wire] = await Promise.all([
    import('../../vendor/machine/verify.js'), import('../../vendor/machine/upload.js'), import('../../vendor/machine/wire.js')
  ])
  return { attest: verify.attest, preflight: upload.preflight, upload: upload.upload, cancel: upload.cancel, verifyCard: wire.verifyCard }
}

export async function api(path, { base = '', signal, body, timeout = 30000 } = {}) {
  const deadline = AbortSignal.timeout(timeout)
  const res = await fetch(base + '/api/' + path, {
    cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    ...body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  })
  const data = await res.json()
  if (!res.ok) throw Object.assign(fail(data?.error?.code || 'other'), { status: res.status })
  return data
}

export const machineClass = m => m.platform === 'tdx-vm' ? 'gpu' : 'cpu'

// 摘要逐台验，包括已分配给某个 mint、不能接收新发行的机器。
export async function verifyPin(pin, { base, signal, client } = {}) {
  signal?.throwIfAborted()
  const url = new URL(pin.address), vm = pin.platform === 'tdx-vm'
  if (url.username || url.password || !mintRE.test(pin.publicKey)) throw fail('attest')
  if (vm && (pin.gpu !== 'nvidia' || pin.simulator || pin.address !== url.origin)) throw fail('attest')
  if (pin.simulator === true) {
    if (!local.includes(url.hostname) || !local.includes(new URL(base || location.href).hostname)) throw fail('attest')
  } else if (url.protocol !== 'https:') throw fail('attest')
  const { attest } = client || await machineClient()
  const peer = await attest(url.origin, pin)
  if (peer.machine !== pin.publicKey || vm && (peer.platform !== pin.platform || peer.gpu !== pin.gpu)) throw fail('attest')
  return { ...peer, address: url.origin, policy: pin }
}

export async function verifyMachine({ base, signal, client, model, items, machineClass: selected } = {}) {
  items ??= (await api(model ? 'machines' : 'machines?purpose=launch', { base, signal })).items
  const original = model?.card?.machine ?? model?.machine
  selected ??= items.some(m => machineClass(m) === 'cpu') ? 'cpu' : 'gpu'
  const choices = items.filter(m => model
    ? m.publicKey === original && (!m.mint || m.mint === model.mint)
    : !m.mint && machineClass(m) === selected)
  if (!choices.length) throw fail('machine')
  for (const m of choices) {
    try { return await verifyPin(m, { base, signal, client }) }
    catch { signal?.throwIfAborted() }
  }
  throw fail('attest')
}

export async function estimate(params, buy, owner, opt = {}) {
  const q = new URLSearchParams({ params: String(params), initialBuySol: buy || '0' })
  if (owner) q.set('creator', owner)
  if (opt.fileBytes != null) q.set('fileBytes', String(opt.fileBytes))
  if (opt.commitment) q.set('commitment', opt.commitment)
  const e = opt.draft
    ? await (await import('../../vendor/pad-launch.js')).createLaunch({}).estimate(String(params), { fileBytes: opt.fileBytes, initialBuySol: buy || '0' })
    : await api('launch/estimate?' + q, opt)
  const { prepay, totalLamports, initialBuyLamports, requiredLamports, prepayLamports } = e
  const cost = totalLamports - initialBuyLamports - prepayLamports
  if (![totalLamports, initialBuyLamports, requiredLamports, prepayLamports, cost].every(n => /^\d+$/.test(n) && Number.isSafeInteger(+n)) ||
      +initialBuyLamports !== Math.round(Number(buy || 0) * 1e9) || +requiredLamports < +totalLamports || +prepay?.lamports !== +prepayLamports ||
      (+prepayLamports && (![prepay.gb, prepay.days, prepay.lamportsPerGbDay].every(n => Number.isSafeInteger(n) && n > 0) ||
        prepay.gb * prepay.days * prepay.lamportsPerGbDay !== +prepayLamports))) throw fail('other')
  return { cost: cost / 1e9, required: BigInt(requiredLamports), prepay, total: totalLamports / 1e9,
    ...e.networkLamports != null && { networkLamports: e.networkLamports },
    prepayLamports: String(prepayLamports), totalLamports: String(totalLamports) }
}

export async function checkFunding(owner, required, opt = {}) {
  if (!mintRE.test(owner) || typeof required !== 'bigint' || required <= 0n) throw fail('other')
  const {lamports} = await api('balance/' + owner, opt)
  if (typeof lamports !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(lamports)) throw fail('other')
  const available = BigInt(lamports)
  if (available < required) throw Object.assign(fail('balance'), { available, required })
}

// 机器客户端会验证签收，但不导出摘要。按相同块边界重算，内存里只多留每块的 32 字节摘要。
async function proofFor(file, session, record, signal) {
  if (!session || record.id !== session.id || session.manifest.size !== file.size || !record.accepted) throw fail('card')
  const hashes = new Uint8Array(Math.ceil(file.size / BLOCK) * 32)
  for (let pos = 0; pos < file.size; pos += BLOCK) {
    signal.throwIfAborted()
    hashes.set(await sha(await file.slice(pos, pos + BLOCK).arrayBuffer()), pos / BLOCK * 32)
  }
  const { machine, owner, client, nonce, size, params, previous, expires } = session.manifest
  return { manifest: { machine, owner, client, nonce, size, params, previous, expires },
    sum: hex(await sha(hashes)), accepted: record.accepted }
}

export async function metadata(form) {
  const { name, symbol, about, buy, image } = form
  let encoded = image
  if (typeof image !== 'string') {
    const bytes = new Uint8Array(await image.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768))
    encoded = btoa(s)
  }
  const links = Object.fromEntries(['hf', 'gh', 'x', 'site'].map(k => [k, form[k]?.trim() || '']))
  return { name: name.trim(), symbol, about: about.trim(), image: encoded, links, initialBuySol: buy || '0' }
}

function reason(e, step) {
  if (['expired', 'unknown'].includes(e.code)) return e.code
  if (e.code === 'rejected' || e.code === 'REJECTED' || e.code === 4001) return 'rejected'
  if (e.code === 'machine') return 'machine'
  if (step === 'verify' || e.code === 'attest' || /attestation/i.test(e.message)) return 'attest'
  if (e.code === 'model_too_large' || e.status === 413 || e.code === 'size') return 'size'
  if (['INVALID_GGUF', 'incorrect_params', 'incorrect_digest', 'model_load_failed', 'inference_unavailable', 'load'].includes(e.code)) return 'load'
  if (e.code === 'duplicate_model') return 'duplicateUpload'
  if (['card', 'INVALID_CARD', 'INVALID_SIGNATURE'].includes(e.code) || /certificate/i.test(e.message)) return 'card'
  if (e.code === 'balance') return 'balance'
  if (step === 'upload') return 'upload'
  if (step === 'confirm' || step === 'sign' && ['timeout', 'failed', 'slippage'].includes(e.code)) return 'confirm'
  return 'other'
}

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
  const stop = () => { clearTimeout(timer); reject(signal.reason) }
  signal.addEventListener('abort', stop, { once: true })
})

// 上传认领签一条消息。首笔确认后才向恢复接口取第二笔，分别请求钱包批准。
export function createFlow({ owner, file, info, form, model, quote, machineClass }, deps = {}) {
  const { base = '', onUpdate = () => {}, pollMs = 1800, maxPoll = 20, store = sessions } = deps
  const controller = new AbortController(), { signal } = controller, opt = { base, signal }
  const previous = model?.commitment || '', params = String(info.params), route = model ? 'version/' : 'launch/'
  let wallet = deps.wallet, client = deps.client, peer, key, session, receipt, prepared, poolTx, signed, tx, sent = 0, running
  let step, pending, progress = {}, storage = false, uploadProof, canceling, sealed
  const check = () => {
    signal.throwIfAborted()
    if (deps.current && deps.current() !== owner) throw fail('WALLET')
  }
  const update = (next, state = 'busy', extra) => {
    step = next
    if (!signal.aborted) onUpdate({ step, state, sent, storage, ...step === 'upload' && progress, ...extra })
  }
  // 浏览器禁用存储或空间不足时，允许本次上传继续，但不能承诺刷新后可续传。
  async function persist(method, value) {
    try { return await store[method](key, value) }
    catch {
      if (!storage) { storage = true; update(step) }
    }
  }
  const post = (path, body) => api(route + path, { ...opt, body })

  async function transfer() {
    update('verify')
    peer = await verifyMachine({ ...opt, client, model, machineClass })
    client ||= await machineClient()
    check()
    if (model && (!previous || String(model.params) !== params || model.creator !== owner)) throw fail('VERSION_MISMATCH')
    key = sessionKey(owner, previous, peer.machine, params, file)
    const cached = receipts.get(file)?.get(key)
    receipt = cached?.receipt
    uploadProof = cached?.uploadProof
    sealed = !!receipt
    update('upload')
    if (!receipt) {
      session = await persist('get')
      if (session && (session.manifest.expires <= Date.now() / 1000 || session.box !== peer.box)) {
        await persist('delete')
        session = null
      }
      // 机器已为续传会话预留空间，不能以剩余容量二次拒绝已预留的文件。
      const meta = await client.preflight(peer.address, file, signal)
      if (!session && !meta.fits) throw fail('size')
      if (meta.params !== params) throw fail('load')
      check()
      wallet ||= await import('../wallet-tx.js')
      let start = performance.now()
      receipt = await client.upload(peer.address, file, {
        policy: peer.policy, owner, previous, session, signal,
        signMessage: async bytes => {
          check()
          const signature = await wallet.signMessage(bytes)
          check()
          start = performance.now()
          return signature
        },
        onSession: async state => {
          check()
          if (state.manifest.machine !== peer.machine || state.box !== peer.box) throw fail('attest')
          session = state
          await persist('set', { ...state, form })
          check()
        },
        onRecovery: async record => {
          sealed = true
          if (!model) uploadProof = await proofFor(file, session, record, signal)
        },
        onProgress: (received, total) => {
          check()
          progress = { received, total, speed: received * 1000 / Math.max(1, performance.now() - start) }
          update('upload')
          if (received === total) update('card')
        }
      })
    }
    if (step !== 'card') update('card')
    const card = await client.verifyCard(receipt, peer.machine).catch(() => { throw fail('card') })
    if (card.owner !== owner || card.params !== params || card.machine !== peer.machine || (info.commitment && card.commitment !== info.commitment)) throw fail('card')
    if (!receipts.has(file)) receipts.set(file, new Map())
    receipts.get(file).set(key, { receipt, uploadProof })
    if (session) await persist('delete')
    session = null
    check()
  }

  async function poolTransaction() {
    const { secondTransaction } = await import('./resume.js')
    const item = { ...prepared, creator: owner, initialBuySol: form.buy || '0' }
    for (let i = 0; ; i++) {
      check()
      try {
        const p = await post('resume', { mint: item.mint, creator: owner })
        if (p.card?.signature !== receipt.signature || p.card.commitment !== receipt.card.commitment ||
            p.uri !== item.uri || p.blockhash === item.blockhash || +p.lastValidBlockHeight <= +item.lastValidBlockHeight ||
            p.networkLamports !== item.networkLamports) throw fail('other')
        return { ...p, bytes: await secondTransaction(item, p) }
      } catch (e) {
        // 首笔确认和地址历史可见之间偶有延迟。只重读未交付或已封存的消息。
        if (e.code !== 'PENDING' || i >= 2) throw e
        await pause(pollMs, signal)
      }
    }
  }
  async function submit() {
    if (sent && !poolTx) poolTx = await poolTransaction()
    const current = poolTx || prepared
    check()
    if (pending) {
      const result = await api(statusPath(pending, current), opt).catch(() => null)
      if (result?.unbound === true && result.status === null && signed) {
        // 仅在用户重查且服务端没有收到首个请求时补交同一字节。
        pending = null
        check()
        return wallet.sendAndConfirm(signed, { signal, lastValidBlockHeight: current.lastValidBlockHeight })
      }
      if (result?.status === 'expired' && result.err === null)
        throw Object.assign(fail('expired'), { signature: pending })
      if (!['confirmed', 'finalized'].includes(result?.status))
        throw Object.assign(fail('unknown'), { signature: pending })
      const signature = pending
      pending = null
      if (result.err) throw Object.assign(fail('failed'), { signature })
      return signature
    }
    if (!signed) {
      const list = await wallet.signTransactions([current.bytes || from64(current.transactions[0])])
      if (list?.length !== 1 || !(list[0] instanceof Uint8Array) || !list[0].length) throw fail('failed')
      signed = list[0]
    }
    check()
    return wallet.sendAndConfirm(signed, { signal, lastValidBlockHeight: current.lastValidBlockHeight })
  }
  async function run() {
    try {
      check()
      if (!prepared) {
        if (!receipt || step !== 'prepare') await transfer()
        update('prepare')
        if (!model) {
          const cost = await estimate(params, form.buy, owner, { ...opt, fileBytes: file.size, commitment: receipt.card.commitment })
          if (+cost.prepayLamports && !uploadProof) throw fail('card')
          const changed = quote && (quote.totalLamports !== cost.totalLamports || quote.prepayLamports !== cost.prepayLamports ||
            quote.prepay?.gb !== cost.prepay.gb || quote.prepay?.days !== cost.prepay.days)
          quote = cost
          if (changed) throw Object.assign(fail('COST_CHANGED'), { quote })
          await checkFunding(owner, cost.required, opt)
        }
        const details = model ? { mint: model.mint } : await metadata(form)
        check()
        const expectedFees = !model && quote.networkLamports != null
          ? { network: quote.networkLamports, prepay: +quote.prepayLamports } : undefined
        const p = await post('prepare', { card: receipt, ...details, ...!model && { split: true, uploadProof, expectedFees } }).catch(async error => {
          if (model || error.code !== 'COST_CHANGED') throw error
          quote = await estimate(params, form.buy, owner, { ...opt, fileBytes: file.size, commitment: receipt.card.commitment })
          throw Object.assign(error, { quote })
        })
        if (!mintRE.test(p.mint)) throw fail('other')
        if (p.existing === true) return { mint: p.mint, existing: true }
        if ((model ? p.mint !== model.mint : p.split !== true) || !Array.isArray(p.transactions) || p.transactions.length !== 1 ||
            !mintRE.test(p.blockhash) || !Number.isSafeInteger(+p.lastValidBlockHeight) || +p.lastValidBlockHeight <= 0) throw fail('other')
        if (p.card && (p.card.signature !== receipt.signature || p.card.owner !== owner ||
            p.card.commitment !== receipt.card.commitment || p.card.params !== params)) throw fail('card')
        if (!model && (String(p.prepayLamports) !== quote.prepayLamports ||
            p.networkLamports !== quote.networkLamports)) {
          const latest = await estimate(params, form.buy, owner, { ...opt, fileBytes: file.size, commitment: receipt.card.commitment })
          quote = latest
          throw Object.assign(fail('COST_CHANGED'), { quote })
        }
        prepared = p
      }
      const { mint } = prepared, count = model ? 1 : 2
      while (sent < count) {
        update('sign', 'busy', { index: sent + 1, count })
        wallet ||= await import('../wallet-tx.js')
        try { tx = await submit() }
        catch (e) {
          if (['timeout', 'unknown'].includes(e.code) && e.signature) pending = e.signature
          if (e.code === 'expired' || e.signature && ['failed', 'slippage'].includes(e.code)) {
            pending = signed = poolTx = null
            if (!sent) prepared = null
          }
          throw e
        }
        if (!tx) throw fail('failed')
        signed = null
        sent++
      }
      update('confirm')
      const { card } = receipt
      for (let i = 0; i < maxPoll; i++) {
        signal.throwIfAborted()
        try {
          const result = await post('confirm', { mint, tx, commitment: card.commitment })
          if (result.mint !== mint || result.tx && result.tx !== tx || result.commitment && result.commitment !== card.commitment) throw fail('confirm')
          update('done', 'done')
          return { mint, card, tx }
        } catch (e) {
          if (e.status !== 409 || e.code !== 'PENDING') throw e
          if (i + 1 < maxPoll) await pause(pollMs, signal)
        }
      }
      // 链上已经确认，仅余网站索引，重试不能再次调用钱包。
      throw fail('PENDING')
    } catch (e) {
      const second = !model && sent === 1 && prepared
      const { mint, pool, config, stagedWsol, prepayLamports } = second || {}
      if (!signal.aborted) update(step || 'verify', 'error', {
        error: reason(e, step), code: e.code, pending: !!pending, quote: e.quote,
        ...second && { prepared: { mint, pool, config, stagedWsol, prepayLamports }, signature: e.signature }
      })
      throw e
    }
  }
  async function cancel() {
    controller.abort()
    await running?.catch(() => {})
    if (!session || sealed) return
    const ensureOwner = () => { if (deps.current && deps.current() !== owner) throw fail('WALLET') }
    ensureOwner()
    wallet ||= await import('../wallet-tx.js')
    await client.cancel(peer.address, {
      session, owner, policy: peer.policy, signal: AbortSignal.timeout(90000),
      signMessage: async bytes => {
        ensureOwner()
        const signed = await wallet.signMessage(bytes)
        ensureOwner()
        return signed
      }
    })
    await store.delete(key)
    session = null
  }
  return {
    run: () => running ||= run().finally(() => { running = null }),
    abort: () => controller.abort(),
    cancel: () => canceling ||= cancel().finally(() => { canceling = null })
  }
}
