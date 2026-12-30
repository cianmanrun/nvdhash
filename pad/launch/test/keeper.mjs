// 只读官方主网 keeper 最近至多 20 条签名。重跑复用首次快照，含原始交易和配置。
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {
  DYNAMIC_BONDING_CURVE_PROGRAM_ADDRESS as DBC, MIGRATION_DAMM_V2_DISCRIMINATOR as MIGRATE, NATIVE_MINT,
  getPoolConfigDecoder, getConfigWithTransferHookDecoder, POOL_CONFIG_DISCRIMINATOR, CONFIG_WITH_TRANSFER_HOOK_DISCRIMINATOR
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {prefix, unpack} from '../common.mjs'

const keeper = '9rpVELNUXLoMjAcc19UCVLJ73xjXNoYKENvRMHcci2V2'
const rpc = 'https://api.mainnet-beta.solana.com', commitment = 'finalized'
const file = new URL('../fixtures/keeper.json', import.meta.url)
const state = existsSync(file) ? JSON.parse(readFileSync(file)) : {keeper, rpc, commitment, transactions:{}, configs:{}}
function save() {
  const text = JSON.stringify(state) + '\n'
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text)
}
let next = 0
async function read(method, params, retry = true) {
  await sleep(Math.max(0, next - Date.now()))
  next = Date.now() + 1200
  const r = await fetch(rpc, {method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0', id:1, method, params}), signal:AbortSignal.timeout(18000)})
  if (r.status === 429 && retry) {
    await sleep(15000)
    return read(method, params, false)
  }
  if (!r.ok) throw Error(`${method}: HTTP ${r.status}`)
  const {error, result} = await r.json()
  if (error) throw Error(error.message)
  return result
}

function decode({owner, data}) {
  if (owner !== DBC) throw Error('The config owner is invalid.')
  const bytes = Buffer.from(data[0], 'base64')
  if (prefix(bytes, POOL_CONFIG_DISCRIMINATOR)) return getPoolConfigDecoder().decode(bytes)
  if (prefix(bytes, CONFIG_WITH_TRANSFER_HOOK_DISCRIMINATOR)) return getConfigWithTransferHookDecoder().decode(bytes).config
  throw Error('The config discriminator is invalid.')
}

if (!state.signatures) {
  state.signatures = await read('getSignaturesForAddress', [keeper, {commitment, limit:20}])
  save()
}
const rows = []
for (const {signature, slot, err} of state.signatures) {
  if (err) continue
  if (!(signature in state.transactions)) {
    try {
      state.transactions[signature] = await read('getTransaction', [signature, {commitment, encoding:'json', maxSupportedTransactionVersion:0}])
      save()
    } catch (e) {
      if (!rows.length) throw e
      console.warn(e.message)
      break
    }
  }
  const raw = state.transactions[signature], tx = unpack(raw)
  if (!tx || tx.signature !== signature || raw.slot !== slot || !tx.signers.includes(keeper)) continue
  for (const ix of tx.outer) {
    if (ix.program !== DBC || !prefix(ix.data, MIGRATE) || ix.keys[19] !== keeper) continue
    const [pool,,config,,damm] = ix.keys
    rows.push({signature, slot, blockTime:raw.blockTime, pool, config, damm, mint:ix.keys[13], quote:ix.keys[14]})
  }
}
const pending = [...new Set(rows.map(r => r.config))].filter(k => !state.configs[k])
if (pending.length) {
  const {context, value} = await read('getMultipleAccounts', [pending, {commitment, encoding:'base64'}])
  pending.forEach((k,i) => {state.configs[k] = {slot:context.slot, owner:value[i]?.owner, data:value[i]?.data}})
  save()
}
for (const row of rows) {
  const c = decode(state.configs[row.config])
  if (row.quote !== c.quoteMint) throw Error('The quote mint differs from the migration config.')
  row.tokenType = c.tokenType
  row.migrationFeeOption = c.migrationFeeOption
  row.threshold = String(c.migrationQuoteThreshold)
  if (row.quote === NATIVE_MINT) row.sol = Number(c.migrationQuoteThreshold) / 1e9
}
state.migrations = rows
save()
console.log({signatures:state.signatures.length, transactions:Object.keys(state.transactions).length,
  migrations:rows.length, thresholdsSol:rows.map(row => row.sol).filter(Boolean)})
