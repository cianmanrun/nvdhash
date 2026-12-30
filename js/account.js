import { cfg, S, save, load, short } from './ui.js'
import { quote } from './api.js'

// 草稿钱包不使用扩展，不广播。批签返回副本，保留已签部分。
export const draftWallet = {
  address: '7xKqVw3ZtNfR2mYbLp8HsDcG5uJe1AoXr6TkQn4M9fRd',
  async signMessage() { await wait(500); return new Uint8Array(64).fill(1) },
  async signTransactions(list) { await wait(500); return list.map(x => new Uint8Array(x)) },
  async sendAndConfirm() { await wait(500); return '1'.repeat(64) }
}
const b58 = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[b % 58]).join('')
const hex = (n) => '0x' + [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('')
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => new Date().toISOString(), past = (h) => new Date(Date.now() - h * 36e5).toISOString()
export const A = { on: false, address: null, wallet: null, bal: {}, open: [], done: [], act: [], leaves: [] }
const say = () => document.dispatchEvent(new CustomEvent('account'))
const keep = () => cfg.draft && save('selora.draft', JSON.stringify(A))
export const solBal = () => A.bal.sol || 0
export const held = (a) => A.bal[a] || 0
export const value = () => solBal() * S.sol + Object.entries(A.bal).reduce((s, [a, n]) => s + (a === 'sol' ? 0 : n * +(S.by.get(a)?.priceUsd || 0)), 0)

function seed() {
  const L = S.markets || [], a = L.find((m) => m.symbol === 'neet') || L[0], b = L.find((m) => m.symbol === 'QUANT') || L[1], c = L.find((m) => m.symbol === 'mihao') || L[2]
  if (![a, b, c].every(x => x?.address && +x.priceSol > 0)) return
  A.bal = { sol: 4.8, [a.address]: 2 / +a.priceSol, [b.address]: .8 / +b.priceSol }
  A.open = [{ id: hex(4), side: 'buy', token: a.address, amount: 1.5, unit: 'sol', type: 'limit', op: 'lte', at: Math.round(+a.marketCapUsd * .76 / 1e4) * 1e4, exp: Date.now() + 5.4 * 864e5 }, { id: hex(4), side: 'sell', token: b.address, amount: .8 / +b.priceSol, unit: 'token', type: 'stop', op: 'lte', at: Math.round(+b.marketCapUsd * .6 / 1e3) * 1e3, exp: Date.now() + .8 * 864e5 }]
  A.done = [{ side: 'buy', token: b.address, paid: .8, got: .8 / +b.priceSol, time: past(3.1), tx: b58(88), nf: hex(32) }, { side: 'buy', token: a.address, paid: 2, got: 2 / +a.priceSol, time: past(9.4), tx: b58(88), nf: hex(32) }, { side: 'sell', token: c.address, paid: 1.1 / +c.priceSol, got: 1.1, time: past(27), tx: b58(88), nf: hex(32) }]
  A.act = [{ kind: 'buy', token: b.address, sol: .8, time: past(3.1) }, { kind: 'buy', token: a.address, sol: 2, time: past(9.4) }, { kind: 'sell', token: c.address, sol: 1.1, time: past(27) }, { kind: 'deposit', sol: 5, time: past(52) }]
  A.leaves = Array.from({ length: 9 }, (_, i) => ({ i: 1284 - i, c: hex(32), time: past(.02 + i * i * .06) }))
}
export async function connect(w) { await wait(420); A.address = draftWallet.address; if (!A.act.length) seed(); A.on = true; A.wallet = w.name; keep(); say() }
export function disconnect() { A.on = false; A.address = A.wallet = null; keep(); say() }
export function resume() {
  if (!cfg.draft) return
  if (new URLSearchParams(location.search).get('wallet') === 'platform') {
    cfg.platform = draftWallet.address
    Object.assign(A, { on: true, address: draftWallet.address, wallet: 'Phantom' })
    return say()
  }
  try { const o = JSON.parse(load('selora.draft')); if (o?.on) { Object.assign(A, o); say() } } catch {}
}

const leaf = () => A.leaves.unshift({ i: (A.leaves[0]?.i || 1283) + 1, c: hex(32), time: now() })
export async function place(o, m, stage) {
  stage('witness'); await wait(260); stage('prove'); await wait(1050); stage(o.type === 'market' ? 'submit' : 'hold'); await wait(480)
  const k = m.address
  if (o.type !== 'market') { A.open.unshift({ ...o, id: hex(4) }); keep(); say(); return { open: true } }
  stage('settle'); await wait(900)
  const fee = cfg.feeBps / 1e4, q = await quote(m, o.side, o.side === 'buy' ? o.amount * (1 - fee) - cfg.relaySol : o.amount), r = { side: o.side, token: m.address, paid: o.amount, got: o.side === 'buy' ? +q.amountOut : +q.amountOut * (1 - fee) - cfg.relaySol, time: now(), tx: b58(88), nf: hex(32) }
  if (o.side === 'buy') { A.bal.sol -= o.amount; A.bal[k] = (A.bal[k] || 0) + r.got } else { A.bal[k] -= o.amount; if (A.bal[k] * +m.priceUsd < .01) delete A.bal[k]; A.bal.sol = solBal() + r.got }
  A.done.unshift(r); A.act.unshift({ kind: o.side, token: m.address, sol: o.side === 'buy' ? o.amount : r.got, time: r.time }); leaf(); leaf(); keep(); say(); return r
}
export function cancel(id) { A.open = A.open.filter((o) => o.id !== id); keep(); say() }
export async function deposit(n, stage) { stage('sign'); await wait(700); stage('settle'); await wait(800); A.bal.sol = solBal() + n; A.act.unshift({ kind: 'deposit', sol: n, time: now() }); leaf(); keep(); say() }
export async function withdraw(a, n, to, stage) { stage('prove'); await wait(1100); stage('settle'); await wait(800); A.bal[a] -= n; if (a !== 'sol' && A.bal[a] <= 0) delete A.bal[a]; A.act.unshift({ kind: 'withdraw', token: a === 'sol' ? null : a, sol: a === 'sol' ? n : null, amount: n, to: short(to), time: now() }); leaf(); keep(); say() }
export const phrase = () => Array.from({length:24}, (_, i) => 'demo-' + (i + 1))
export const walletBal = () => 12.6
export const backedUp = () => !!A.backed
export function setBackedUp() { A.backed = true; keep() }
export async function restore(words) { await wait(700); if (words.length !== 24 || words.some((w) => !/^[a-z]{3,8}$/.test(w))) throw Object.assign(Error(), { code: 'PHRASE' }); A.backed = true; keep(); say() }

// 钱包：Wallet Standard 报上来的才算检测到，其余给安装链接
const known = [['Phantom', 'https://phantom.com/download'], ['Solflare', 'https://www.solflare.com/download/'], ['Backpack', 'https://backpack.app/downloads']], seen = new Set()
const registry = { register: (...L) => { L.forEach((w) => seen.add(w)); return () => L.forEach((w) => seen.delete(w)) } }
addEventListener('wallet-standard:register-wallet', (e) => typeof e.detail === 'function' && e.detail(registry))
dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: registry }))
export function wallets() {
  const E = [...seen].filter((w) => w.chains?.some((c) => c.startsWith('solana:')) && w.features?.['standard:connect']), icon = (w) => /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(w.icon || '') ? w.icon : ''
  const L = known.map(([name, url]) => { const w = E.find((x) => x.name.toLowerCase() === name.toLowerCase()); return { name, url, icon: `img/brands/${name.toLowerCase()}.png`, provider: w, found: !!w || cfg.draft && name === 'Phantom' } })
  for (const w of E) if (!L.some((x) => x.provider === w)) L.push({ name: w.name, icon: icon(w), provider: w, found: true })
  return L.sort((a, b) => b.found - a.found)
}
