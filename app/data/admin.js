// 草稿只在当前页面模拟迁移记录、领费和入账，不读钱包。
import draft from './models.json' with { type: 'json' }

const [one, two, three] = draft.items.slice(0, 3).map(({ mint, name, symbol }) => ({ mint, name, symbol }))
const wait = () => new Promise(resolve => setTimeout(resolve, 550))
const sum = (...values) => String(values.reduce((a, b) => a + BigInt(b), 0n))
const totals = (rows, keys) => Object.fromEntries(keys.map(k => [k, sum(...rows.map(r => r[k]))]))
function budget(model, graduation, spent) {
  const { ledger } = draft.items.find(m => m.mint === model.mint)
  const prepay = ledger.find(r => r.kind === 'prepay')?.lamports ?? '0'
  const income = sum(prepay, graduation), balance = sum(income, -BigInt(spent))
  return { ...model, prepay, graduation, spent, income, balance, advance: balance.startsWith('-') ? balance.slice(1) : '0' }
}
function fees(model, curve, pool, graduation) {
  return { ...model, curve, pool, graduation, total: sum(curve, pool, graduation) }
}

export function preview(mode) {
  const empty = mode === 'empty', low = mode === 'insufficient', disabled = mode === 'disabled'
  const error = disabled ? 'DISABLED' : mode === 'unavailable' ? 'PAYER_UNAVAILABLE' : mode === 'rpc' ? 'RPC_UNAVAILABLE' : null
  const migrationPayer = { enabled: !disabled, error, payer: disabled ? null : '2'.repeat(44),
    balanceLamports: error ? null : low ? '10000000' : '99000000', shortfallLamports: low ? '2376850' : '0' }
  const paid = { signature: '3'.repeat(88), costLamports: '12047250', status: 'confirmed' }
  const retry = { signature: '4'.repeat(88), costLamports: '22000', status: 'failed' }
  const status = ['insufficient','retrying','sending'].includes(mode) ? mode : ['done','external'].includes(mode) ? 'migrated' : 'pending'
  const expenses = mode === 'done' ? [retry, paid] : mode === 'retrying' ? [retry] :
    mode === 'sending' ? [{ signature: '5'.repeat(88), costLamports: null, status: 'pending' }] : []
  const migrations = empty ? [] : [
    { ...two, status, expenses, shortfallLamports: migrationPayer.shortfallLamports },
    { ...one, status: 'migrated', expenses: [{ ...paid, signature: '6'.repeat(88) }] }
  ]
  const revenue = empty ? [] : [fees(one, '485000', '14889990', '0'), fees(two, '425858587', '0', '4250000000')]
  const ledger = empty ? [] : [budget(one, '4250000000', '4052632'),
    budget(two, '0', '52203390'), budget(three, '0', '156610170')]
  const initial = { receipts: [] }
  function claim(mint) {
    const [row] = revenue.splice(revenue.findIndex(m => m.mint === mint), 1)
    const i = ledger.findIndex(m => m.mint === mint), m = ledger[i]
    const credit = mode === 'pending' && mint === two.mint ? null : row.graduation
    if (credit) ledger[i] = budget(m, sum(m.graduation, credit), m.spent)
    return { signature: 'draft', credit }
  }
  if (mode === 'claiming') initial.progress = { a: 1, b: 2, model: one }
  if (mode === 'claimEmpty') {
    revenue.shift()
    initial.receipts.push({ model: one, signature: null, credit: null })
  }
  if (['claimed', 'pending', 'claimError'].includes(mode)) {
    initial.receipts.push({ model: one, ...claim(one.mint) })
    if (mode === 'claimError') initial.claimError = { model: two, key: 'creatorMore.claimError' }
    else initial.receipts.push({ model: two, ...claim(two.mint) })
  }
  return {
    initial,
    async adminData() {
      const state = mode
      mode = null
      if (state === 'error') throw Error()
      return { migrationPayer, migrations: [...migrations], revenue: [...revenue], ledger: [...ledger],
        errors: state === 'partial' ? [three] : [],
        totals: { revenue: totals(revenue, ['curve', 'pool', 'graduation', 'total']),
          ledger: totals(ledger, ['prepay', 'graduation', 'income', 'spent', 'balance', 'advance']) } }
    },
    async claimCredit(mint) {
      const i = ledger.findIndex(m => m.mint === mint), m = ledger[i]
      ledger[i] = budget(m, '4250000000', m.spent)
      return '4250000000'
    },
    async claimRevenue(mint) { await wait(); return claim(mint) }
  }
}
