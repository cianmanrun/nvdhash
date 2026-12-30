import { cfg, load, save } from './ui.js'
import { activeWallet } from './acct.js'
import { signMessage, signTransactions, sendAndConfirm, tradeRpc } from './wallet-tx.js'

const fail = (code = 'failed', fields) => Object.assign(Error(code), { code, ...fields })
const check = ok => { if (!ok) throw fail() }
const address = value => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
const pack = bytes => btoa(String.fromCharCode(...bytes))
const kit = () => import('../vendor/pad-launch.js')
const open = new Set(), attempts = new Map(), own = new Map(), fresh = new WeakMap()
const noChange = () => true

function session(current, admin = false) {
  const wallet = activeWallet?.(), payer = wallet?.account.address
  const guard = () => {
    if (!wallet || !current() || wallet !== activeWallet() || cfg.draft || (admin && payer !== cfg.platform)) throw fail('rejected')
  }
  guard()
  return { wallet, payer, guard }
}
async function api(path, body, authorization) {
  const res = await fetch('/api/' + path, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { ...body && { 'Content-Type': 'application/json' }, ...authorization && { Authorization: authorization } },
    ...body && { method: 'POST', body: JSON.stringify(body) }
  })
  const data = await res.json()
  if (!res.ok || data?.error && !(path === 'admin/migrations' && typeof data.error === 'string')) {
    if (res.status === 403) login = null
    throw fail(data?.error?.code === 'PENDING' ? 'pending' : 'failed')
  }
  return data
}

// 只签本站管理页的短期凭证。切换 Wallet Standard 会话后不再复用。
let login
async function authorize({ wallet, payer, guard }) {
  guard()
  if (login?.wallet === wallet && login.until > Date.now()) return login.header
  const { nonce, message, expires } = await api('admin/challenge')
  guard()
  check(/^[a-f0-9]{48}$/.test(nonce) && Number.isSafeInteger(expires) &&
    message === ['Selora /admin', location.origin, payer, nonce, expires].join('\n'))
  const sig = await signMessage(new TextEncoder().encode(message))
  guard()
  const header = 'Selora ' + nonce + '.' + pack(sig)
  login = { wallet, header, until: Date.now() + 840000 }
  return header
}

// 定时更新只用已有的授权，不在后台唤起钱包签名。
export async function migrationStatus(current = noChange) {
  const { wallet, guard } = session(current, true)
  if (login?.wallet !== wallet || login.until <= Date.now()) throw fail('expired')
  const { items, ...migrationPayer } = await api('admin/migrations', null, login.header)
  guard()
  check(Array.isArray(items) && items.every(m => m && Array.isArray(m.expenses)))
  return { migrations: items, migrationPayer }
}

export async function adminData(current = noChange) {
  const user = session(current, true), auth = await authorize(user)
  const report = await migrationStatus(current).catch(() => ({ migrations: [], migrationPayer: { error: 'RPC_UNAVAILABLE' } }))
  user.guard()
  let ledger = await api('admin/ledger', null, auth)
  const receipts = []
  for (const model of ledger.items) {
    user.guard()
    const id = key('claim', model.mint, user.payer)
    if (!open.has(id) && read(id)) {
      try {
        const result = await recover(id, model.mint)
        if (result) receipts.push({ ...result, model })
      } catch (e) {
        if (!e.signature) throw e
        receipts.push({ signature:e.signature, model, unconfirmed:true })
      }
    }
  }
  if (receipts.some(r => r.credit != null)) ledger = await api('admin/ledger', null, auth)
  const revenue = [], errors = [], totals = { ledger: ledger.totals, revenue: {} }
  let after
  do {
    user.guard()
    const page = await api('admin/revenue' + (after ? '?after=' + after : ''), null, auth)
    revenue.push(...page.items)
    errors.push(...page.errors)
    for (const k of ['curve', 'pool', 'graduation', 'total'])
      totals.revenue[k] = String(BigInt(totals.revenue[k] || 0) + BigInt(page.totals[k]))
    check(!page.next || (address(page.next) && (!after || page.next > after)))
    after = page.next
  } while (after)
  user.guard()
  return { ...report, revenue, errors, ledger: ledger.items, totals, receipts }
}

const key = (kind, mint, payer) => ['selora', kind, mint, payer].join('.')
const read = id => {
  try { return JSON.parse(load(id)) || attempts.get(id) } catch { return attempts.get(id) }
}
function remember(id, value) {
  if (value) attempts.set(id, value)
  else attempts.delete(id)
  save(id, value ? JSON.stringify(value) : '')
}
export function ownMigration(mint, signature) {
  return !!signature && (own.get(mint) === signature || signature === load('selora.migration.' + mint))
}
async function receipt(mint, tx, previous) {
  const query = new URLSearchParams({ mint, tx })
  if (previous) {
    query.set('blockhash', previous.blockhash)
    query.set('until', previous.until)
  }
  return api('receipt?' + query)
}
export async function claimCredit(mint, signature, current = noChange) {
  const { payer } = session(current, true), id = key('claim', mint, payer)
  if (read(id)?.signature === signature) {
    const state = await recover(id, mint, true)
    return state.credit
  }
  return (await receipt(mint, signature)).credit
}

// 刷新或网络中断后，先查原签名。只有明确失败或定根过期，才允许再签。
async function recover(id, mint, report = false) {
  const old = read(id)
  if (!old) return
  const state = await receipt(mint, old.signature, old).catch(() => null)
  if (!state?.expired && !['confirmed', 'finalized'].includes(state?.status))
    throw fail('pending', { signature: old.signature })
  remember(id, null)
  if (report && (state.err || state.expired)) throw fail(state.expired ? 'expired' : 'failed', { signature: old.signature })
  if (!state.err && !state.expired) return { signature: old.signature, credit: state.credit }
}
async function exclusive(id, fn) {
  if (open.has(id)) throw fail('pending')
  open.add(id)
  try { return await fn() } finally { open.delete(id) }
}

// 领款只允许严格新建的 WSOL ATA 或本次临时账户，关户必须原路退给平台。
async function checkClaim(k, job, tx, keys, list) {
  const { payer, mint, dbc } = job, sol = 'So11111111111111111111111111111111111111112'
  const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', system = '11111111111111111111111111111111'
  const ata = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', signers = Object.keys(tx.signatures)
  const equal = (a,b) => a?.length === b.length && a.every((v,i) => v === b[i])
  const bytes = key => k.getBase58Encoder().encode(key)
  check([1,2].includes(signers.length) && new Set(keys).size === keys.length && mint !== sol &&
    [job.curve,job.pool,job.graduation,job.total].every(n => /^(0|[1-9]\d{0,19})$/.test(n)) &&
    BigInt(job.total) === BigInt(job.curve) + BigInt(job.pool) + BigInt(job.graduation) && BigInt(job.total) > 0n)
  const [base,wsol] = await Promise.all([mint,sol].map(async mint =>
    (await k.findAssociatedTokenPda({owner:payer, mint, tokenProgram}))[0]))
  const temp = signers[1], quote = temp || wsol
  const take = (program,accounts) => {
    const ix = list.shift()
    check(ix?.program === program && equal(ix.accounts,accounts))
    return ix.data
  }
  const create = (target,asset) => check(equal(take(ata,[payer,target,payer,asset,system,tokenProgram]),[0]))
  const createdBase = list[0]?.program === ata && list[0].accounts[1] === base
  if (createdBase) create(base,mint)
  if (!temp) create(wsol,sol)
  else {
    check(temp === keys[1] && temp !== wsol && temp !== base && tx.signatures[temp])
    const data = take(system,[payer,temp])
    check(data?.length === 52 && equal(data.subarray(20),bytes(tokenProgram)))
    const view = new DataView(data.buffer,data.byteOffset,data.length)
    check(view.getUint32(0,true) === 0 && view.getBigUint64(12,true) === 165n &&
      equal(take(tokenProgram,[temp,sol]),[18,...bytes(payer)]))
    const rent = await tradeRpc(mint,payer)('getMinimumBalanceForRentExemption',[165])
    check(/^[1-9]\d{0,15}$/.test(rent) && view.getBigUint64(4,true) === BigInt(rent))
    const key = await crypto.subtle.importKey('raw',bytes(temp),'Ed25519',false,['verify'])
    check(await crypto.subtle.verify('Ed25519',key,tx.signatures[temp],tx.messageBytes))
  }
  for (const kind of ['curve','pool','graduation']) {
    if (!BigInt(job[kind])) continue
    const pool = kind === 'pool', program = pool ? k.DAMM : k.DBC
    const ix = list.shift(), a = ix?.accounts
    check(ix?.program === program && a.every(Boolean) && a.at(-1) === program && (pool || a[2] === dbc))
    if (kind === 'graduation') {
      check(a.length === 10 && a[3] === quote && a[5] === sol && a[6] === payer && a[7] === tokenProgram &&
        equal(ix.data,[...k.WITHDRAW_MIGRATION_FEE_DISCRIMINATOR,0]))
    } else {
      const offset = pool ? 10 : 9
      check(a.length === offset + 5 && a[3] === base && a[4] === quote && a[7] === mint && a[8] === sol &&
        a[offset] === payer && a[offset+1] === tokenProgram && a[offset+2] === tokenProgram &&
        equal(ix.data,pool ? k.CLAIM_POSITION_FEE_DISCRIMINATOR : [...k.CLAIM_TRADING_FEE_DISCRIMINATOR,...Array(16).fill(255)]))
    }
  }
  const close = target => check(equal(take(tokenProgram,[target,payer,payer]),[9]))
  close(quote)
  if (createdBase) close(base)
  check(!list.length)
}

// 钱包签名前校验付款人、目标币、指令与签名槽。拒绝额外转账和更改计算费率。
async function wire(job, kind) {
  const k = await kit()
  check(job.transactions.length === 1 && Number.isSafeInteger(job.lastValidBlockHeight))
  const bytes = Uint8Array.from(atob(job.transactions[0]), c => c.charCodeAt(0))
  const tx = k.getTransactionDecoder().decode(bytes)
  const msg = k.getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  const keys = msg.staticAccounts, payer = job.payer
  check(bytes.length <= 1232 && msg.version === 0 && !msg.addressTableLookups?.length && keys[0] === payer &&
    !tx.signatures[payer] && msg.lifetimeToken === job.blockhash && bytes[0] === msg.header.numSignerAccounts)
  check(k.readBudget(msg)?.limit === k.units[kind])
  const list = msg.instructions.slice(2).map(ix => ({ program: keys[ix.programAddressIndex], data: ix.data,
    accounts: Array.from(ix.accountIndices || [], i => keys[i]) }))
  const tag = (data, d) => d.every((v, i) => data?.[i] === v)
  if (kind === 'migration') {
    const [move] = list, a = move?.accounts
    check(list.length === 1 && move.program === k.DBC &&
      tag(move.data, k.MIGRATION_DAMM_V2_DISCRIMINATOR) && move.data.length === 8 &&
      [2, 3].includes(bytes[0]) && a[0] === job.pool && a[2] === job.config && a[4] === job.dammPool &&
      a[12] === k.DAMM && a[13] === job.mint && a[19] === payer)
  } else await checkClaim(k,job,tx,keys,list)
  return bytes
}
async function submit(id, job, kind, guard) {
  const { mint, blockhash, lastValidBlockHeight: until } = job
  const bytes = await wire(job, kind)
  guard()
  const [signed] = await signTransactions([bytes])
  const signature = (await kit()).getBase58Decoder().decode(signed.slice(1, 65))
  guard()
  if (kind === 'migration') {
    own.set(mint, signature)
    save('selora.migration.' + mint, signature)
  }
  remember(id, { signature, blockhash, until })
  try { await sendAndConfirm(signed, { guard }) }
  catch (e) {
    if (e.code !== 'timeout') remember(id, null)
    throw e
  }
  remember(id, null)
  const result = await receipt(mint, signature).catch(() => null)
  return { signature, credit: result?.credit ?? null }
}

export async function prepareMigration(mint, current = noChange) {
  const {payer, guard} = session(current)
  const id = key('migration', mint, payer)
  if (open.has(id)) throw fail('pending')
  await recover(id, mint)
  guard()
  const job = await api('migrations/prepare', { mint, payer })
  guard()
  check(job.payer === payer && job.mint === mint && address(job.dammPool))
  if (job.status === 'migrated') return job
  check(job.status === 'awaiting_signature' && Number.isSafeInteger(job.costLamports) && job.costLamports > 0)
  job.costLamports = String(job.costLamports)
  fresh.set(job, Date.now())
  return job
}
export async function executeMigration(job, current = noChange) {
  const { payer, guard } = session(current)
  check(payer === job.payer && fresh.has(job))
  if (Date.now() - fresh.get(job) > 1500) {
    const next = await prepareMigration(job.mint, current)
    if (next.status === 'migrated') return 'taken'
    if (next.costLamports !== job.costLamports) throw fail('changed', { job: next })
    job = next
  }
  const id = key('migration', job.mint, payer)
  return exclusive(id, async () => {
    if (await recover(id, job.mint)) return 'done'
    try { await submit(id, job, 'migration', guard); return 'done' }
    catch (e) {
      if (e.code === 'migrated') return 'taken'
      if (e.code === 'failed' && (await api('migrations/prepare', { mint: job.mint, payer }).catch(() => null))?.status === 'migrated')
        return 'taken'
      throw e
    }
  })
}
export async function claimRevenue(mint, current = noChange) {
  const user = session(current, true), id = key('claim', mint, user.payer)
  return exclusive(id, async () => {
    const prev = await recover(id, mint)
    if (prev) return prev
    const auth = await authorize(user)
    const job = await api('admin/claim', { mint }, auth)
    user.guard()
    check(job.mint === mint && job.payer === user.payer)
    if (!job.transactions.length) return { signature: null, credit: '0' }
    return submit(id, job, 'claim', user.guard)
  })
}
