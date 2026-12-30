import { t, esc, cfg, $, $$, coin, usd, toast } from '../ui.js'
import { A, draftWallet } from '../acct.js'
import { signTransactions, sendAndConfirm, tradeRpc } from '../wallet-tx.js'

const label = (k, vars) => t('model.' + k, vars)
const sideOf = buy => buy ? 'buy' : 'sell'
const route = m => m.curve.graduated ? 'damm-v2' : 'dbc'
const asset = (m, sol) => sol ? '<img class="coin" src="img/brands/sol.png" alt="">SOL' : coin(m) + esc(m.symbol)
const choices = buy => (buy ? [.1, .5, 1, 5] : [25, 50, 75, 100]).map(n =>
  '<button data-quick="' + n + '">' + (buy ? n + ' SOL' : n === 100 ? label('max') : n + '%') + '</button>').join('')
export function swapHTML(m, migration) {
  const box = from => {
    const name = label(from ? 'selling' : 'buying')
    return '<div class="swap-box" data-' + (from ? 'from' : 'to') + '>' +
      '<div class="swap-label"><span>' + name + '</span><span data-balance></span></div>' +
      '<div class="swap-amount">' + (from
        ? '<input data-amount inputmode="decimal" autocomplete="off" maxlength="32" aria-label="' + name + '" placeholder="0.00">'
        : '<output data-out aria-label="' + name + '">0.00</output>') +
      '<b data-asset>' + asset(m, from) + '</b></div><small data-usd>—</small>' +
      (from ? '<div class="chips" data-quick-list>' + choices(true) + '</div>' : '') + '</div>'
  }
  return '<section class="card swap" data-swap data-side="buy" data-state="idle"><h2>' + label('swap') + '</h2>' +
    (migration === 'done' ? `<p class="migrate-result" data-migrate-result data-state="${migration}" role="status">${label('migrate.' + migration)}</p>` : '') +
    box(true) + '<button class="swap-flip" data-flip aria-label="' + label('flip') + '">↓</button>' + box(false) +
    '<div class="swap-slip"><span>' + label('slip') + '</span><div class="chips">' +
    [.5, 1, 3].map(n => '<button data-slip="' + n + '" aria-pressed="' + (n === .5) + '">' + n + '%</button>').join('') +
    '<label><input data-custom inputmode="decimal" maxlength="5" aria-label="' + label('custom') + '" placeholder="' + label('custom') + '">%</label></div></div>' +
    '<dl class="kv">' + ['min', 'impact', 'fee', 'route'].map(k => '<div><dt>' + label(k) + '</dt><dd data-' + k + '>—</dd></div>').join('') +
    '</dl><button class="buy" data-submit>' + label('connect') + '</button><p role="status" data-result></p></section>'
}

// 从输入一直到签名前都用最小单位整数，拒绝额外小数位。
export function units(s, decimals) {
  s = String(s).trim()
  if (s.length > 32 || !/^(?:\d+\.?\d*|\.\d+)$/.test(s)) return null
  const [whole, part = ''] = s.split('.')
  if (part.length > decimals) return null
  const n = BigInt(whole + part.padEnd(decimals, '0'))
  return n < 1n << 64n ? n : null
}
export function decimal(n, decimals) {
  const s = String(n).padStart(decimals + 1, '0')
  return s.slice(0, -decimals) + ('.' + s.slice(-decimals)).replace(/\.?0+$/, '')
}
async function get(path, signal) {
  const response = await fetch('/api/' + path, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
  if (!response.ok) throw Error()
  return response.json()
}
function sample(m, buy, n) {
  const x = m.liquidityUsd / (2 * m.solUsd), y = x / m.priceSol, fee = m.curve.feeBps / 10000
  const used = buy && !m.curve.graduated ? Math.min(+n, (m.curve.graduationSol - m.curve.raisedSol) / (1 - fee)) : +n
  const out = buy ? y * used * (1 - fee) / (x + used * (1 - fee)) : x * used * (1 - fee) / (y + used)
  return { amountIn: used.toFixed(buy ? 9 : 6), amountOut: out.toFixed(buy ? 6 : 9),
    feeSol: ((buy ? used : out / (1 - fee)) * fee).toFixed(9), venue: route(m),
    priceImpact: Math.max(0, 1 - out / (buy ? used / m.priceSol : used * m.priceSol)) }
}
export async function quoteSwap(m, buy, amount, bps, signal) {
  const n = decimal(amount, buy ? 9 : 6), side = sideOf(buy)
  const q = cfg.draft ? sample(m, buy, n) : await get('quote?' + new URLSearchParams({ mint: m.mint, side, amount: n }), signal)
  const amountIn = units(q.amountIn, buy ? 9 : 6), amountOut = units(q.amountOut, buy ? 6 : 9)
  const fee = units(q.feeSol, 9), impact = Number(q.priceImpact)
  if (!amountIn || amountIn > amount || !amountOut || fee == null || !Number.isFinite(impact) ||
    !['dbc', 'damm-v2'].includes(q.venue) || !cfg.draft && (q.address !== m.mint || q.side !== side)) throw Error()
  const minOut = amountOut * BigInt(10000 - bps) / 10000n
  if (minOut <= 0n) throw Error()
  return { amountIn, amountOut, minOut, fee, impact, venue: q.venue, side, bps }
}
export async function prepareSwap(m, owner, q) {
  const { createLaunch, getTransactionEncoder } = await import('../../vendor/pad-launch.js')
  const client = createLaunch({ mint: m.mint, rpc: tradeRpc(m.mint, owner), pool: m.dbc, config: m.config })
  const { quote, transactions } = await client[q.side]({ owner, amount: q.amountIn, slippageBps: q.bps })
  // 重读链上池时不能静默降低用户看过的最低到账量，跨池也要先更新界面。
  if (quote.venue !== q.venue || quote.amountIn !== q.amountIn || quote.minOut < q.minOut || quote.fee > q.fee)
    throw Object.assign(Error(), { code: 'slippage' })
  return transactions.map(tx => getTransactionEncoder().encode(tx))
}

export function mountSwap(root, m, { refresh } = {}) {
  const el = root.matches('[data-swap]') ? root : $('[data-swap]', root)
  const find = s => $(s, el), input = find('[data-amount]'), custom = find('[data-custom]')
  const submit = find('[data-submit]'), result = find('[data-result]'), quick = find('[data-quick-list]')
  const controller = new AbortController(), { signal } = controller
  const params = new URLSearchParams(cfg.draft ? location.search : '')
  const preview = params.get('state'), draft = cfg.draft && preview !== 'connect'
  let buy = params.get('side') !== 'sell', bps = 50, balance, q, timer, request = 0, balanceId = 0
  let state = 'idle', error = '', tx = '', fixed = ['signing', 'sending', 'done', 'failed', 'slip', 'onchainFailed', 'onchainSlip', 'timeout'].includes(preview)
  let balanceFailed = false
  const connected = () => draft || A.on
  const busy = () => state === 'signing' || state === 'sending'
  const limit = () => buy ? balance?.sol : balance?.token
  const amount = () => units(input.value, buy ? 9 : 6)
  const text = (selector, value) => { find(selector).textContent = value }
  const low = () => balance && q && (q.amountIn > limit() || balance.sol <= (buy ? q.amountIn : 0n))
  function failure(code, signature) {
    tx = signature || ''
    state = tx && code === 'timeout' ? 'timeout' : 'failed'
    if (tx) error = label('errMore.' + (state === 'timeout' ? 'timeout' : code === 'slippage' ? 'onchainSlip' : 'onchainFailed'))
    else error = label('err.' + (code === 'rejected' ? 'rejected' : code === 'slippage' ? 'slip' : 'failed'))
  }
  function direction() {
    el.dataset.side = sideOf(buy)
    find('[data-from] [data-asset]').innerHTML = asset(m, buy)
    find('[data-to] [data-asset]').innerHTML = asset(m, !buy)
    quick.innerHTML = choices(buy)
  }
  function draw() {
    el.dataset.state = state
    const out = q ? decimal(q.amountOut, buy ? 6 : 9) : ''
    text('[data-out]', out || '0.00')
    for (const from of [true, false]) {
      const sol = from === buy, prefix = from ? '[data-from] ' : '[data-to] '
      const rate = sol ? m.solUsd : m.priceUsd, value = from ? input.value : out
      const bal = balance ? decimal(sol ? balance.sol : balance.token, sol ? 9 : 6) : '—'
      text(prefix + '[data-balance]', label('balance') + ' ' + bal)
      text(prefix + '[data-usd]', value && +rate > 0 ? usd(+value * rate) : '—')
    }
    text('[data-min]', q ? decimal(q.minOut, buy ? 6 : 9) + ' ' + (buy ? m.symbol : 'SOL') : '—')
    text('[data-fee]', q ? decimal(q.fee, 9) + ' SOL' : '—')
    text('[data-impact]', q ? (q.impact * 100).toFixed(2) + '%' : '—')
    text('[data-route]', label((q?.venue || route(m)) === 'dbc' ? 'routeCurve' : 'routePool'))
    for (const b of $$('button:not([data-submit]),input', el)) b.disabled = busy() || (!buy && !balance && b.hasAttribute('data-quick'))
    for (const b of $$('[data-slip]', el)) b.setAttribute('aria-pressed', !custom.value && +b.dataset.slip * 100 === bps)
    const problem = error || (state === 'ready' && low() ? label('err.low') : balanceFailed && state !== 'done' ? label('errMore.balance') : '')
    submit.disabled = busy() || connected() && (!balance || !q || low() || state === 'done' || state === 'timeout')
    submit.textContent = label(busy() ? (state === 'signing' ? 'sign' : 'sending') : !connected() ? 'connect' : sideOf(buy), { s: '$' + m.symbol })
    result.className = problem ? 'err' : ''
    result.textContent = problem || (state === 'done' ? label('done') : '')
    if (tx) {
      const a = document.createElement('a')
      a.href = 'https://solscan.io/tx/' + encodeURIComponent(tx)
      a.target = '_blank'; a.rel = 'noopener'; a.textContent = label('view')
      result.append(' ', a)
    }
  }
  async function balances() {
    const id = ++balanceId
    balanceFailed = false
    if (!connected()) { balance = null; draw(); return }
    try {
      const data = cfg.draft ? m.draftBalance : await get('balance/' + encodeURIComponent(A.address) + '?mint=' + encodeURIComponent(m.mint), signal)
      if (signal.aborted || id !== balanceId) return
      balance = { sol: BigInt(data.lamports), token: BigInt(data.amount) }
    } catch {
      if (signal.aborted || id !== balanceId) return
      balance = null
      balanceFailed = true
    }
    draw()
  }
  function schedule(delay = 250) {
    const id = ++request, n = amount()
    clearTimeout(timer)
    if (balanceFailed) balances()
    q = null; tx = ''; state = 'idle'; error = ''
    const invalidSlip = bps == null || bps < 10 || bps > 5000
    if (invalidSlip || !n) {
      if (invalidSlip) error = label('errMore.slippageInput')
      else if (input.value) error = label('err.amount')
      draw(); return
    }
    state = 'quoting'; draw()
    timer = setTimeout(async () => {
      try {
        const next = await quoteSwap(m, buy, n, bps, signal)
        if (id !== request || signal.aborted) return
        q = next
        if (q.amountIn < n) input.value = decimal(q.amountIn, buy ? 9 : 6)
        state = fixed ? preview : 'ready'
        if (fixed) {
          const signature = '1'.repeat(64)
          if (state === 'done') tx = signature
          if (state === 'timeout' || state === 'failed') failure(state, state === 'timeout' ? signature : '')
          if (state === 'slip' || state === 'onchainSlip') failure('slippage', state === 'onchainSlip' ? signature : '')
          if (state === 'onchainFailed') failure('failed', signature)
        }
        fixed = false
      } catch {
        if (id !== request || signal.aborted) return
        state = 'failed'; error = label('err.quote')
      }
      draw()
    }, delay)
  }
  async function execute() {
    if (busy() || submit.disabled) return
    if (!connected()) { $('[data-wallet]')?.click(); return }
    const owner = A.address, current = q
    const valid = () => !signal.aborted && (draft || A.address === owner) && current === q
    state = 'signing'; tx = ''; error = ''; draw()
    try {
      const list = cfg.draft ? [new Uint8Array()] : await prepareSwap(m, owner, current)
      if (!valid()) return
      const [signed] = await signTransactions(list)
      if (!valid()) return
      state = 'sending'; draw()
      const signature = await sendAndConfirm(signed, { signal })
      if (!valid()) return
      tx = signature; state = 'done'; toast(label('done'))
      let trade
      if (cfg.draft) {
        balance.sol += buy ? -q.amountIn : q.amountOut
        balance.token += buy ? q.amountOut : -q.amountIn
        const sol = Number(buy ? q.amountIn : q.amountOut) / 1e9, amount = Number(buy ? q.amountOut : q.amountIn) / 1e6
        trade = { tx, time: Math.floor(Date.now() / 1000), side: q.side, sol, amount, priceUsd: sol * m.solUsd / amount, trader: owner || draftWallet.address }
      } else balances()
      Promise.resolve().then(() => refresh?.(trade)).catch(() => {})
    } catch (e) {
      if (!valid()) return
      failure(e.code, state === 'sending' ? e.signature : '')
      if (e.code === 'slippage' && !tx) { schedule(0); error = label('err.slip') }
    }
    draw()
  }
  function account() {
    if (draft) return
    balance = null; fixed = false
    schedule(0); balances()
  }
  input.oninput = () => { fixed = false; schedule() }
  custom.oninput = () => {
    const n = units(custom.value, 2)
    bps = !custom.value ? 50 : n == null ? null : Number(n)
    fixed = false; schedule()
  }
  el.onclick = e => {
    const b = e.target.closest('button')
    if (!b || busy() || b.disabled) return
    fixed = false
    if (b === submit) return execute()
    if (b.hasAttribute('data-flip')) { buy = !buy; input.value = ''; direction() }
    else if (b.dataset.quick) input.value = buy ? b.dataset.quick : decimal(balance.token * BigInt(b.dataset.quick) / 100n, 6)
    else if (b.dataset.slip) { bps = +b.dataset.slip * 100; custom.value = '' }
    else return
    schedule()
  }
  document.addEventListener('account', account, { signal })
  direction()
  if (cfg.draft) input.value = buy ? '1' : '1000'
  balances(); schedule(0)
  return {
    update(next) {
      const changed = route(m) !== route(next) || m.curve.pool !== next.curve.pool || m.priceSol !== next.priceSol
      m = next
      if (changed && !busy() && state !== 'done' && !tx) schedule(state === 'quoting' ? 250 : 0)
      else draw()
    },
    destroy() { clearTimeout(timer); controller.abort(); el.onclick = input.oninput = custom.oninput = null }
  }
}
