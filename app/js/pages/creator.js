import { $, $$, cfg, t, link, coin, esc, marketValue, toast } from '../ui.js'
import { A } from '../acct.js'
import { fingerprint } from '../tensors.js'
import { inspect } from '../gguf.js'
import { claim } from '../flow/claim.js'
import { creatorMore, openFlow, previewFlow, watchPending } from '../flow/launch.js'

const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const num = n => /^\d{1,20}$/.test(n) ? BigInt(n).toLocaleString('en-US') : '—'
const positive = n => /^\d{1,20}$/.test(n) && BigInt(n) > 0n
const canClaim = m => positive(m.creatorFees?.lamports) || positive(m.creatorFees?.baseUnits)
const launch = () => link('/launch', t('creator.launch'), 'buy')
const blank = body => `<div class="card creator-empty">${body}</div>`
const decimal = (n, d) => {
  const s = String(n).padStart(d + 1, '0')
  return s.slice(0, -d) + ('.' + s.slice(-d)).replace(/\.?0+$/, '')
}
function amount(m) {
  const { lamports, baseUnits } = m.creatorFees || {}
  const sol = /^\d{1,20}$/.test(lamports) ? decimal(lamports, 9) + ' SOL' : '—'
  return sol + (positive(baseUnits) ? `<br>${decimal(baseUnits, 6)} ${esc(m.symbol)}` : '')
}

async function read(owner, state, signal) {
  if (cfg.draft && state === 'empty') return []
  if (cfg.draft && state === 'error') throw Error()
  const url = cfg.draft ? 'data/models.json' : '/api/creator/' + encodeURIComponent(owner)
  const r = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
  if (!r.ok) throw Error()
  const data = await r.json()
  if (cfg.draft) return data.items.slice(0, 2).map((m, i) => ({ ...m,
    creatorFees: { lamports: i || state === 'claimed' || state === 'claimEmpty' ? '0' : String(Math.round(m.fees.creatorSol * 1e9)) } }))
  if (data.wallet !== owner || !Array.isArray(data.items) ||
    data.items.some(m => m.creator !== owner || !address.test(m.mint))) throw Error()
  return data.items
}

function dashboard(items) {
  if (!items.length) return blank(`<p>${t('creator.empty')}</p>${launch()}`)
  const cols = t('creator.cols')
  return `<div class="card creator-list"><table class="dt"><thead><tr>${cols.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead>
  <tbody>${items.map((m, i) => {
    const image = m.image === '/api/image/' + m.mint || /^https:\/\//.test(m.image) ||
      cfg.draft && /^img\/[\w./-]+$/.test(m.image) ? m.image : null
    const name = `${coin({ image })}<span><b>$${esc(m.symbol)}</b><small>${esc(m.name)}</small></span>`
    const cells = [num(m.params), marketValue(m.marketCapUsd, m.marketCapSol), amount(m), num(m.calls24h)]
    return `<tr><td>${link('/model/' + encodeURIComponent(m.mint), name, 'creator-model')}</td>
    ${cells.map((v, j) => `<td data-label="${esc(cols[j + 1])}">${v}</td>`).join('')}
    <td><div class="creator-actions"><button class="buy" data-claim="${i}"${canClaim(m) ? '' : ' disabled'}>${t('creator.claim')}</button>
    <button class="ghost" data-version="${i}">${t('creator.newVersion')}</button></div></td></tr>`
  }).join('')}</tbody></table><p class="hint" role="status">${t('creator.versionNote')}</p>
  <p class="err" role="alert"></p><input type="file" accept=".gguf" hidden data-file></div>`
}

export async function inspectVersion(file, model) {
  const info = await inspect(file).catch(e => {
    if (e.code === 'FORMAT' || e.code === 'VERSION') throw e
    throw Object.assign(Error(), { code: 'file' })
  })
  if (String(info.params) !== String(model.supply ?? model.params)) throw Object.assign(Error(), { code: 'versionBad' })
  return info
}

export default async function () {
  const html = `<div class="creator"><header><h1>${t('creator.h')}</h1><p class="sub">${t('creator.p')}</p></header>
    <div data-pending aria-live="polite"></div><div data-dashboard aria-live="polite"></div></div>`
  function mount(root) {
    const box = $('[data-dashboard]', root), query = new URLSearchParams(location.search)
    const pending = watchPending(root)
    let state = cfg.draft ? query.get('creator') : null, stop, close
    function clear() { stop?.abort(); close?.(); close = null }
    async function load() {
      clear()
      const owner = A.on && A.address
      if (cfg.draft ? state === 'off' : !owner) {
        box.innerHTML = blank(`<button class="buy" ${cfg.draft ? 'data-connect' : 'data-wallet'}>${t('creator.connect')}</button>`)
        if (cfg.draft) $('[data-connect]', box).onclick = () => { state = null; load() }
        return
      }
      if (cfg.pages) {
        box.innerHTML = blank('<p>View your launches, check available fees and manage model versions with this wallet on the Paramis server.</p><a class="buy" href="'+esc(cfg.lab)+'/creator">Open creator dashboard</a>')
        return
      }
      stop = new AbortController()
      const { signal } = stop, current = () => !signal.aborted && (cfg.draft || A.on && A.address === owner)
      box.innerHTML = blank('<p aria-busy="true">…</p>')
      let items, busy = false, timer, revision = 0
      const claimed = new Set()
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
      const show = () => {
        box.innerHTML = dashboard(items)
        if (!items.length) return
        const file = $('[data-file]', box), error = $('.err', box), status = key => { if (current()) $('.hint', box).textContent = t(key) }
        if (cfg.draft && state === 'versionBad') error.textContent = t('creator.versionBad')
        if (cfg.draft && state === 'claimed') status('creator.claimed')
        if (cfg.draft && state === 'claimError') error.textContent = creatorMore('claimError')
        if (cfg.draft && state === 'claimEmpty') $('.hint', box).textContent = creatorMore('claimEmpty')
        async function run(action) {
          if (busy || !current()) return
          busy = true
          error.textContent = ''
          const buttons = $$('button:not(:disabled)', box)
          buttons.forEach(b => b.disabled = true)
          try { await action(status) }
          catch (e) {
            const key = { versionBad: 'creator.versionBad', FORMAT: 'pad.err.FORMAT', VERSION: 'pad.err.VERSION', file: 'pad.err.other',
              rejected: 'model.err.rejected', timeout: 'flow.err.confirm', WALLET: 'err.WALLET' }[e?.code]
            if (current()) error.textContent = key ? t(key) : creatorMore('claimError')
          } finally {
            busy = false
            buttons.forEach(b => b.disabled = false)
            if (current() && error.isConnected) status('creator.versionNote')
          }
        }
        $$('[data-claim]', box).forEach(b => b.onclick = () => run(async status => {
          const model = items[b.dataset.claim]
          if (!canClaim(model)) return
          let success = true
          if (cfg.draft) {
            status('model.sign')
            await new Promise(resolve => setTimeout(resolve, 500))
            model.creatorFees = { lamports: '0' }
          } else success = await claim(model, owner, current, status, signal)
          if (!current()) return
          if (success) toast(t('creator.claimed'))
          else toast(creatorMore('claimEmpty'))
          if (cfg.draft) { state = 'claimed'; return show() }
          // 后端可缓存 15 秒，已领金额不再当作可领取。缓存过期后再确认一次。
          claimed.add(model.mint)
          model.creatorFees = null
          await refresh()
          if (current()) {
            clearTimeout(timer)
            timer = setTimeout(recheck, 16000)
          }
        }))
        $$('[data-version]', box).forEach(b => b.onclick = () => {
          if (busy || !current()) return
          const model = items[b.dataset.version]
          file.onchange = () => {
            const selected = file.files[0]
            file.value = ''
            if (selected) run(async () => {
              const info = await inspectVersion(selected, model)
              const digest = await fingerprint(selected,{signal})
              if (digest.params !== String(info.params)) throw Error('Unexpected parameter count')
              info.commitment = digest.commitment
              if (current()) close = openFlow({ file: selected, info, model })
            })
          }
          file.click()
        })
      }
      function recheck() {
        if (busy) { timer = setTimeout(recheck, 1000); return }
        claimed.clear()
        refresh(true)
      }
      async function refresh(background = false) {
        const id = ++revision
        try {
          const result = await read(owner, state, signal)
          if (!current() || id !== revision) return
          if (background && busy) { timer = setTimeout(recheck, 1000); return }
          for (const m of result) if (claimed.has(m.mint) && canClaim(m)) m.creatorFees = null
          items = result
          show()
        } catch {
          if (!current() || id !== revision) return
          const message = creatorMore('loadError')
          box.innerHTML = blank(`<p role="alert">${message}</p><button class="ghost" data-retry>${t('review.retry')}</button>${launch()}`)
          $('[data-retry]', box).onclick = () => { state = null; load() }
        }
      }
      await refresh()
      if (current() && cfg.draft && items?.length && query.has('step')) close = previewFlow(items[0])
    }
    document.addEventListener('account', load)
    load()
    return () => { clear(); pending.off(); document.removeEventListener('account', load) }
  }
  return { html, mount, title: t('title.creator') }
}
