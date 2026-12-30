import { $, $$, cfg, esc, short, t, toast } from '../ui.js'
import { machines } from '../pad.js'
import { ledgerHTML } from './ledger.js'
import { verifiedVM, vmChecks } from './attestation.js'
import { attest } from '../../vendor/machine/verify.js'
import { chat } from '../../vendor/machine/chat.js'

const label = (key, vars) => t('model.' + key, vars)
const number = n => /^\d{1,20}$/.test(n) ? BigInt(n).toLocaleString('en-US') : '—'
const date = at => +at > 0 && +at < 1e11 ? new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—'
const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`
const copy = (v, name, text) => !v ? '—' :
  `<button type="button" class="code" data-machine-copy="${esc(v)}" title="${esc(v)}" aria-label="${esc(name)}">${esc(text || short(String(v)))}</button>`
function target(m) {
  try {
    const u = new URL(m.endpoint)
    if (u.protocol === 'https:' && u.origin + '/v1/chat/completions' === m.endpoint && Array.isArray(m.machines) && m.machines.length) return u
  } catch {}
}

export function machineHTML(m) {
  const versions = Array.isArray(m.versions) ? m.versions : []
  const endpoint = target(m)
  const match = label(m.verified === true ? 'match' : 'matchUnknown')
  return `<section class="card model-machine">
    <h2>${label('cert')}</h2>
    <div class="machine-count"><b>${number(m.params)}</b><span>${label('params')}</span></div>
    <p class="machine-match" data-match="${m.verified === true}">${match}</p>
    <dl class="kv">
      ${row(label('commitment'), copy(m.commitment, label('copyCommitment')))}
      ${row(label('machine'), copy(m.machine || m.card?.machine, label('copyMachine')))}
      ${row(label('signed'), date(m.card?.at))}
    </dl>
    <details class="machine-versions"><summary>${label('versions')} (${versions.length})</summary><dl class="kv">${versions.map((v, i) => {
      const title = label('version', { n: i + 1 })
      const link = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(v.tx) ?
        `<a class="tx" href="https://solscan.io/tx/${esc(v.tx)}" target="_blank" rel="noopener noreferrer" title="${label('view')}">${title}</a>` : title
      return row(link, copy(v.commitment, title + ' · ' + label('copyCommitment')) + '<br>' + date(v.at))
    }).reverse().join('')}</dl></details>
    <button type="button" class="ghost" data-machine-verify aria-live="polite" ${endpoint ? '' : 'disabled'}>${label('verify')}</button>
    <div data-vm-hw hidden></div>
    <dl class="kv">
      ${row(label('endpoint'), endpoint ? copy(m.endpoint, label('copyEndpoint'), endpoint.host + '/…') : '—')}
      <div><dt>${label('calls')}</dt><dd data-machine-calls>${number(m.calls24h)}</dd></div>
      ${row(label('machines'), number(m.machines?.length))}
    </dl>
    ${ledgerHTML(m)}
    <form class="machine-ask" autocomplete="off" novalidate>
      <h3>${label('ask')}</h3>
      <div class="machine-input fld"><input name="prompt" maxlength="4096" spellcheck="false" autocomplete="off" aria-label="${label('askPh')}" placeholder="${label('askPh')}"><button class="buy" type="submit" disabled>${label('send')}</button></div>
      <div class="machine-answer" data-machine-answer></div><p data-machine-status role="status"></p>
    </form>
  </section>`
}

export function mountMachine(root, m) {
  const box = $('.model-machine', root), form = $('.machine-ask', box), input = form.elements.prompt
  const button = $('[type=submit]', form), verify = $('[data-machine-verify]', box)
  const panel = $('[data-vm-hw]', box)
  const status = $('[data-machine-status]', box), answer = $('[data-machine-answer]', box)
  const params = new URLSearchParams(cfg.draft ? location.search : '')
  const endpoint = target(m), offline = !endpoint || params.get('chat') === 'offline'
  const demoText = cfg.draft ? String(m.answer || '') : ''
  const lifetime = new AbortController(), { signal } = lifetime
  const state = (node, key) => { node.dataset.state = key; node.textContent = key ? label(key) : '' }
  let active, checking, trusted
  function controls() {
    input.disabled = offline
    input.readOnly = !!active
    button.disabled = offline || !active && !input.value.trim()
    button.textContent = active ? t('ask.stop') : label('send')
    verify.disabled = offline || !!checking || !!active
  }
  for (const btn of $$('[data-machine-copy]', box)) btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(btn.dataset.machineCopy)
      if (!signal.aborted) toast(t('lobby.copied'))
    } catch {
      // 剪贴板权限被拒时，保留完整值供手动选取。
      btn.textContent = btn.dataset.machineCopy
      const range = document.createRange(), sel = getSelection()
      range.selectNodeContents(btn); sel.removeAllRanges(); sel.addRange(range)
    }
  }, { signal })

  async function policy() {
    const items = await machines()
    return Array.isArray(items) && items.find(p => p?.address === endpoint.origin && m.machines.includes(p.publicKey) &&
      (!p.mint || p.mint === m.mint) && !p.simulator)
  }
  function displayVM(pin, peer) {
    if (pin?.platform !== 'tdx-vm') {
      if (panel) { panel.hidden = true; panel.textContent = '' }
      return
    }
    const rows = verifiedVM(peer) ? vmChecks.map(({ key, ok }) =>
      `<div data-check="${key}"><dt>${t('ask.hw.k.' + key)}</dt><dd class="${ok ? 'up' : 'soft'}">${t(ok ? 'ask.hw.y' : 'ask.hw.na')}</dd></div>`
    ).join('') : ''
    panel.innerHTML = `<strong>${t('ask.hw.h')}</strong><dl class="kv" data-checks>${rows}</dl><p class="soft" data-vm-note>${t('ask.hw.vmNote')}</p>`
    panel.hidden = false
  }
  // 提问前先说明 VM 的证明范围。实际验机时重新取名单，不沿用预览结果。
  if (!cfg.draft && !offline) policy().then(pin => {
    if (!signal.aborted && !verify.dataset.state) displayVM(pin)
  })
  async function check() {
    if (cfg.draft) {
      await new Promise(resolve => setTimeout(resolve, 420))
      return params.get('attest') !== 'unverified'
    }
    const pin = await policy()
    if (signal.aborted) return null
    displayVM(pin)
    if (!pin || m.verified !== true || !/^[0-9a-f]{64}$/.test(m.commitment)) return null
    const peer = await attest(pin.address, pin)
    if (signal.aborted || peer.machine !== pin.publicKey || (pin.platform === 'tdx-vm') !== (peer.platform === 'tdx-vm')) return null
    if (pin.platform === 'tdx-vm' && (!verifiedVM(peer) || peer.gpu !== pin.gpu)) return null
    displayVM(pin, peer)
    return { ...peer, address: pin.address, policy: pin }
  }
  function verifyHardware() {
    if (checking) return checking
    state(verify, 'verifying')
    const checks = $('[data-checks]', box)
    if (checks) checks.textContent = ''
    trusted = null
    checking = check().catch(() => null).then(peer => {
      checking = null
      if (signal.aborted) return null
      trusted = peer
      state(verify, peer ? 'verified' : 'unverified')
      controls()
      return peer
    })
    controls()
    return checking
  }
  verify.addEventListener('click', verifyHardware, { signal })
  input.addEventListener('input', controls, { signal })
  form.addEventListener('submit', async e => {
    e.preventDefault()
    if (active) return active.abort()
    const prompt = input.value.trim()
    if (offline || !prompt) return
    active = new AbortController()
    const request = AbortSignal.any([active.signal, AbortSignal.timeout(190000)])
    answer.textContent = ''
    state(status, '')
    controls()
    try {
      // 机器可因扩容而变化，回执必须由当前在线且经过硬件核对的公钥签发。
      const peer = trusted || await Promise.race([verifyHardware(), new Promise((_, reject) =>
        request.addEventListener('abort', () => reject(request.reason), { once: true }))])
      request.throwIfAborted()
      if (!peer) return
      if (cfg.draft) {
        for (const part of demoText.match(/[\s\S]{1,8}/gu) || []) {
          await new Promise(resolve => setTimeout(resolve, 35))
          request.throwIfAborted()
          answer.textContent += part
        }
        if (!demoText) return state(status, 'askErr')
      } else {
        const result = await chat(endpoint.origin, { model: m.commitment, messages: [{ role: 'user', content: prompt }] }, {
          machine: peer.machine, commitment: m.commitment, signal: request,
          onDelta: delta => { request.throwIfAborted(); answer.textContent += delta }
        })
        request.throwIfAborted()
        answer.textContent = result.text
      }
      state(status, 'receipt')
      input.value = ''
    } catch (err) {
      const partial = answer.textContent.length > 0
      answer.textContent = ''
      if (!active.signal.aborted) state(status, err.status === 429 ? 'limit' :
        [404, 502, 503, 504].includes(err.status) ? 'offline' :
        partial || /receipt|incomplete/i.test(err.message) ? 'receiptBad' : 'askErr')
    } finally {
      active = null
      controls()
    }
  }, { signal })

  const preview = params.get('chat'), att = params.get('attest')
  if (offline) state(status, 'offline')
  else {
    if (['receipt', 'receiptBad', 'askErr', 'limit'].includes(preview)) state(status, preview)
    if (preview === 'receipt') answer.textContent = demoText
    if (['verifying', 'verified', 'unverified'].includes(att)) state(verify, att)
  }
  controls()
  return () => { lifetime.abort(); active?.abort(); input.value = answer.textContent = '' }
}
