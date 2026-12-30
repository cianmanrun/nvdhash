import { t, $, $$, cfg, dialog, shut, link, toast, esc, short } from '../ui.js'
import { A } from '../acct.js'
import { COST, models } from '../pad.js'
import { fees } from '../fees.js'
import { steps, createFlow, verifyPin, machineClass, estimate, resumeForm } from './core.js'
import { createResume, pendingLaunches } from './resume.js'

export const flowMore = k => t('flow.flowMore.' + k) ?? t('flowMore.' + k)
export const creatorMore = k => t('creator.creatorMore.' + k) ?? t('creatorMore.' + k)

const sol = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 9 }) + ' SOL'
const prepaid = ({ prepay, prepayLamports }) => {
  const label = prepay?.gb ? t('launch.prepayV', { d: prepay.days }).replace('{gb}', prepay.gb) + ' · ' : ''
  return label + sol(Number(prepayLamports) / 1e9)
}

export function watchPending(root) {
  if (cfg.pages) return { refresh() {}, off() {} }
  const box = $('[data-pending]', root)
  let ac, close, disposed
  async function refresh(focus = false) {
    if (disposed) return
    ac?.abort()
    box.innerHTML = ''
    const owner = A.on && A.address
    if (cfg.draft ? new URLSearchParams(location.search).get('pending') !== '1' : !owner) return
    ac = new AbortController()
    const { signal } = ac, current = () => !signal.aborted && (cfg.draft || A.on && A.address === owner)
    try {
      const items = cfg.draft ? (await models()).slice(0, 1).map(m => ({ ...m, initialBuySol: 1,
        prepayLamports: (fees.prepay?.days || 0) * (fees.prepay?.lamportsPerGbDay || 0) })) : await pendingLaunches(owner, { signal })
      if (!current()) return
      box.innerHTML = items.map((item, i) => `<section class="card creator-empty">
        <p>${t('launch.resume')}<br><b>${esc(item.name)} · $${esc(item.symbol)}</b>${cfg.draft ? '' : ' · ' + esc(short(item.mint))}
        <br>${t('launch.s5')} ${esc(sol(item.initialBuySol))}${item.stagedWsol ? ' (WSOL)' : ''}
        ${+item.prepayLamports ? ' · ' + t('launch.prepay') + ' ' + esc(prepaid(item)) : ''}</p>
        <button class="ghost" type="button" data-continue="${i}">${t('launch.resumeGo')}</button></section>`).join('')
      $$('[data-continue]', box).forEach(b => b.onclick = () => {
        if (!current() || close) return
        close = openFlow({ item: items[b.dataset.continue], onClose: () => { close = null; refresh() } })
      })
    } catch {
      if (!current()) return
      box.innerHTML = `<section class="card creator-empty"><p role="alert">${creatorMore('loadError')}</p>
        <button class="ghost" type="button" data-reload>${t('review.retry')}</button></section>`
      $('[data-reload]', box).onclick = () => refresh()
    }
    if (focus && current()) box.scrollIntoView?.({ block: 'center' })
  }
  const reset = () => { close?.(); close = null; refresh() }
  document.addEventListener('account', reset)
  refresh()
  return { refresh, off() { disposed = true; ac?.abort(); close?.(); document.removeEventListener('account', reset) } }
}

export function summary(root, items) {
  const ac = new AbortController(), { signal } = ac
  const status = $('[data-proof]', root), price = $('[data-cost]', root)
  const show = k => {
    if (signal.aborted) return
    status.textContent = t('ask.hw.' + k)
    status.dataset.proof = k
  }
  if (!items.length) show('na')
  else if (cfg.draft) show('ok')
  else {
    show('wait')
    Promise.allSettled(items.map(pin => verifyPin(pin, { signal }))).then(results =>
      show(results.every(r => r.status === 'fulfilled') ? 'ok' : 'bad'))
  }
  let timer, last, fetchPrice, quote
  const render = value => {
    quote = value
    price.textContent = items.length ? '≈ ' + sol(value?.cost ?? COST) : '—'
    const prepay = $('[data-prepay]', root)
    if (prepay) prepay.textContent = value ? prepaid(value) : '—'
    $('[data-total]', root).textContent = value ? '≈ ' + sol(value.total) : '—'
  }
  const update = (info, buy, fileBytes = info?.bytes) => {
    const params = info?.params, owner = A.on ? A.address : '', id = [params, fileBytes, buy, owner].join(':')
    if (id === last) return
    last = id
    clearTimeout(timer)
    render(null)
    fetchPrice = null
    if (!items.length || !params || buy && !/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(buy)) return
    let request
    const read = () => request ||= estimate(params, buy, owner, { signal, fileBytes, draft: cfg.draft }).then(value => {
      if (fetchPrice === read && !signal.aborted) { render(value); return value }
    }).catch(() => { request = null })
    fetchPrice = read
    if (cfg.draft) read()
    else timer = setTimeout(read, 250)
  }
  const resume = async (pick, selected) => {
    if (items.length && !cfg.draft && A.on && pick.info)
      return resumeForm(items.filter(m => machineClass(m) === selected), A.address, pick).catch(() => null)
  }
  return { update, resume, render, price: () => quote || fetchPrice?.(), off: () => { clearTimeout(timer); ac.abort() } }
}

const examples = { verify: 'attest', upload: 'upload', card: 'load', prepare: 'balance', sign: 'rejected', confirm: 'confirm' }
export function previewFlow(model) {
  if (!cfg.draft) return
  const q = new URLSearchParams(location.search), step = q.get('step')
  if (step === 'run') return openFlow({ model })
  if (step !== 'done' && !steps.includes(step)) return
  const state = ['waiting', 'busy', 'done', 'error'].includes(q.get('state')) ? q.get('state') : 'busy'
  const why = q.get('error')
  if (step === 'prepare' && why === 'cost' && !model && fees.prepay) {
    const { days, lamportsPerGbDay } = fees.prepay, prepayLamports = days * lamportsPerGbDay
    return openFlow({}, { step, state: 'error', code: 'COST_CHANGED',
      quote: { cost: COST, prepay: { gb: 1, days }, prepayLamports, total: COST + prepayLamports / 1e9 } })
  }
  const error = Object.hasOwn(t('flow.err'), why) || ['duplicateUpload', 'card', 'machine', 'expired', 'unknown'].includes(why) ? why : examples[step]
  const sent = !model && step === 'sign' && state === 'error' && ['confirm', 'expired', 'unknown'].includes(error) ? 1 : 0
  return openFlow({ model }, { step, state, error, sent, pending: error === 'unknown', storage: why === 'storage' })
}

export function openFlow(input, preview) {
  const version = input.model, owner = A.address
  const rows = steps.map((s, i) => `<li data-step="${s}"><span class="flow-num">${i + 1}</span><div>${version && s === 'prepare' ? creatorMore('versionPrepare') : t('flow.steps.' + s)}
    ${s === 'upload' ? '<div data-meter hidden><progress max="100"></progress><small></small></div>' : ''}
    ${s === 'sign' ? '<small data-index></small>' : ''}</div></li>`).join('')
  const d = dialog(`<div class="dl" data-flow><header><h2 id="flow-title">${version ? creatorMore('versionH') : t('flow.h')}</h2>
    <button class="x" data-exit aria-label="${t('review.close')}"></button></header>
    <p class="soft hint" data-keep>${t(version ? 'creator.versionNote' : 'flow.keep')}</p><ol aria-live="polite">${rows}</ol>
    <p class="hint" data-storage role="status" hidden>${flowMore('storage')}</p>
    <dl class="kv" data-revised aria-live="polite"></dl>
    <p class="err" role="alert"></p><div class="flow-actions"><button class="ghost" data-cancel>${t('flow.cancel')}</button>
    <button class="buy" data-retry hidden></button></div></div>`, 'flow-modal')
  d.dataset.busy = '1'
  d.setAttribute('aria-labelledby', 'flow-title')
  const retry = $('[data-retry]', d), meter = $('[data-meter]', d), error = $('.err', d)
  const actions = $('.flow-actions', d), lis = $$('[data-step]', d)
  const initialURL = location.href
  const capture = { capture: true }
  let closed = false, ended = false, timer, flow, recovery, failedAt = input.item ? steps.indexOf('sign') : 0

  function draw({ step, state, error: why, code, received, total, speed, index, count, sent, pending, storage, quote, prepared, signature }) {
    if (closed) return
    if (code === 'LAUNCH_INCOMPLETE' && input.onIncomplete) {
      cleanup()
      input.onIncomplete()
      return
    }
    if (code === 'COST_CHANGED' && quote) {
      input.onPrice?.(quote)
      const rows = [['cost', sol(quote.cost)], ['prepay', prepaid(quote)], ['total', sol(quote.total)]]
      $('[data-revised]', d).innerHTML = rows.map(([key, value]) =>
        `<div><dt>${t('launch.' + key)}</dt><dd>${esc(value)}</dd></div>`).join('')
    }
    const at = step === 'done' ? steps.length : steps.indexOf(step)
    lis.forEach((li, i) => {
      li.dataset.state = i < at ? 'done' : i === at ? state : 'waiting'
      if (i === at) li.setAttribute('aria-current', 'step')
      else li.removeAttribute('aria-current')
    })
    const bad = state === 'error'
    meter.hidden = step !== 'upload' || state === 'waiting' || !total
    if (!meter.hidden) {
      const n = Math.floor(received * 100 / total)
      $('progress', meter).value = n
      $('small', meter).textContent = t('flow.uploadPct', { n }) + (speed ? ' · ' + (speed / 1e6).toFixed(1) + ' MB/s' : '')
    }
    $('[data-index]', d).textContent = step === 'sign' && (index || sent || input.item) ? ' · ' + (index || (sent || 1) + 1) + '/' + (count || 2) : ''
    $('[data-storage]', d).hidden = !storage || step !== 'upload'
    const second = !version && step === 'sign' && sent === 1 && !pending && code !== 'WALLET'
    if (bad && second && prepared) {
      recovery = { owner, attempted: !!signature, signature,
        item: { ...prepared, creator: owner, initialBuySol: input.form.buy || '0', status: 'pending' } }
    }
    error.textContent = !bad || code === 'COST_CHANGED' && quote ? '' : code === 'VERSION_MISMATCH' || code === 'incorrect_supply' ? t('creator.versionBad') :
      code === 'WALLET' ? t('err.WALLET') : why === 'unknown' ? t('flow.err.unknown') ?? t('flow.err.confirm') :
      why === 'expired' ? t('flow.err.expired') ?? (second ? flowMore('partial') : t('flow.err.confirm')) :
      second ? flowMore('partial') : why === 'machine' ? t('launch.err.machine') :
      why === 'duplicateUpload' || why === 'card' ? flowMore(why) : t('flow.err.' + why)
    retry.hidden = !bad || why === 'exists'
    if (bad) {
      failedAt = at
      retry.textContent = code === 'COST_CHANGED' ? t('model.sign') : second ? flowMore('retrySecond') : t(why === 'upload' && !storage ? 'flow.resume' : 'review.retry')
    }
  }
  function finish({ mint, existing }, frozen = false) {
    if (closed) return
    ended = true
    if (!existing) draw({ step: 'done', state: 'done' })
    $('[data-keep]', d).textContent = existing ? t('flow.err.exists') : version ? creatorMore('versionDone') : t('flow.done')
    actions.innerHTML = link('/model/' + encodeURIComponent(mint), t('flow.open'), 'buy')
    if (existing) toast(t('flow.err.exists'))
    if (!frozen) timer = setTimeout(() => { if (!closed) $('a', actions).click() }, existing ? 0 : 2000)
  }
  function demo(at = 0, n = 0) {
    if (closed) return
    if (at >= steps.length) return finish({ mint: input.item?.mint || version?.mint || 'd1' })
    const step = steps[at], upload = step === 'upload'
    draw({ step, state: 'busy', received: n, total: 100, speed: 24500000 })
    timer = setTimeout(() => upload && n < 100 ? demo(at, n + 10) : demo(at + 1), upload ? 150 : 850)
  }
  function start() {
    retry.hidden = true
    if (cfg.draft) return demo(failedAt)
    const deps = { current: () => A.on && A.address, onUpdate: draw }
    if (recovery) {
      flow.abort()
      flow = createResume(recovery, deps)
      recovery = null
    }
    flow ||= (input.item ? createResume : createFlow)({ ...input, owner }, deps)
    flow.run().then(result => finish(result), () => { /* 失败步骤及可用操作由 draw 呈现。 */ })
  }
  function cleanup(notify = false) {
    if (closed) return
    closed = true
    clearTimeout(timer)
    const stopped = ended ? flow?.abort() : flow?.cancel()
    Promise.resolve(stopped).catch(e => {
      toast(t(e?.code === 'rejected' ? 'flow.err.rejected' : 'flow.err.upload'))
    }).then(() => { if (notify) input.onClose?.() })
    removeEventListener('beforeunload', unload)
    removeEventListener('pagehide', hide)
    removeEventListener('popstate', back, capture)
    document.removeEventListener('click', navigate, capture)
    shut(d)
  }
  const leave = () => ended || window.confirm(version ? creatorMore('versionLeave') : flowMore('leave'))
  const hide = () => cleanup(true)
  function unload(e) {
    if (!ended) { e.preventDefault(); e.returnValue = true }
  }
  function back(e) {
    if (leave()) return cleanup()
    e.stopImmediatePropagation()
    history.pushState(null, '', initialURL)
  }
  function navigate(e) {
    if (!e.target.closest('[data-go]') || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (leave()) return cleanup()
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  addEventListener('beforeunload', unload)
  addEventListener('pagehide', hide)
  addEventListener('popstate', back, capture)
  document.addEventListener('click', navigate, capture)
  d.addEventListener('cancel', () => { if (leave()) cleanup(true) })
  d.addEventListener('click', e => {
    const cancel = !!e.target.closest('[data-cancel]')
    if ((cancel || e.target === d || e.target.closest('[data-exit]')) && leave()) cleanup(true)
  })
  retry.onclick = start
  if (cfg.draft && preview) {
    if (preview.step === 'done') finish({ mint: version?.mint || 'd1' }, true)
    else draw({ ...preview, received: preview.state === 'done' ? 100 : 54, total: 100, speed: 24500000 })
  } else start()
  return () => cleanup()
}
