// 钱包连接由全站共享，发射台按 mint 单独读取余额。旧隐私池入口保持关闭。
import { save, load } from './ui.js'
const empty = () => ({ on: false, address: null, wallet: null, bal: {}, open: [], done: [], act: [], leaves: [] }), say = () => document.dispatchEvent(new CustomEvent('account'))
const closed = async () => { throw Object.assign(Error('CLOSED'), { code: 'CLOSED' }) }
export const A = empty(), solBal = () => 0, held = () => 0, value = () => 0, walletBal = () => 0, phrase = () => [], backedUp = () => true
export { closed as place, closed as cancel, closed as deposit, closed as withdraw, closed as setBackedUp, closed as restore, closed as refresh, closed as merge }
const known = [['Phantom', 'https://phantom.com/download'], ['Solflare', 'https://www.solflare.com/download/'], ['Backpack', 'https://backpack.app/downloads']], seen = new Set()
const registry = { register: (...L) => { L.forEach((w) => seen.add(w)); return () => L.forEach((w) => seen.delete(w)) } }
addEventListener('wallet-standard:register-wallet', (e) => typeof e.detail === 'function' && e.detail(registry))
dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: registry }))
export function wallets() {
  const E = [...seen].filter((w) => w.chains?.some((c) => c.startsWith('solana:')) && w.features?.['standard:connect']), icon = (w) => /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(w.icon || '') ? w.icon : ''
  const L = known.map(([name, url]) => { const w = E.find((x) => x.name.toLowerCase() === name.toLowerCase()); return { name, url, icon: `img/brands/${name.toLowerCase()}.png`, provider: w, found: !!w } })
  for (const w of E) if (!L.some((x) => x.provider === w)) L.push({ name: w.name, icon: icon(w), provider: w, found: true })
  return L.sort((a, b) => b.found - a.found)
}
let stop, session, request = 0
export const activeWallet = () => session
async function attach(w, silent) {
  const id = ++request
  let timer
  const {accounts = []} = await Promise.race([
    w.provider.features['standard:connect'].connect(silent ? { silent: true } : undefined),
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(Error('Wallet timed out'), {code:'WALLET'})), silent ? 6000 : 60000) })
  ]).finally(() => clearTimeout(timer))
  if (id !== request) return
  const a = accounts.find((x) => x.chains?.includes('solana:mainnet') && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x.address))
  if (!a) throw Object.assign(Error('NETWORK'), { code: 'NETWORK' })
  stop?.()
  stop = w.provider.features['standard:events']?.on('change', ({ accounts: L }) => {
    if (L && !L.some(x => x.address === A.address && x.chains?.includes('solana:mainnet'))) disconnect()
  })
  session = { provider: w.provider, account: a }
  Object.assign(A, empty(), { on: true, address: a.address, wallet: w.name }); save('tensum.wallet', w.name); say()
}
export const connect = (w) => attach(w)
export function disconnect() {
  const provider = session?.provider
  Promise.resolve().then(() => provider?.features?.['standard:disconnect']?.disconnect()).catch(() => {})
  ++request; stop?.(); stop = session = null; Object.assign(A, empty()); save('tensum.wallet', ''); say() }
export const resume = () => { const n = load('tensum.wallet'), go = () => { const w = n && wallets().find((x) => x.found && x.name === n); if (w && !A.on && !request) attach(w, true).catch(() => {}) }; go(); setTimeout(go, 600) }
