import { cfg, S } from './ui.js'
import { copy } from './copy.js'
import { COST } from './pad.js'

// 静态草稿没有配置服务，使用随钱包模块一起构建的同一份公开参数。
export const fees = cfg.fee ?? (cfg.pages || cfg.draft ? (await import('../vendor/pad-launch.js')).launchFees : {})
const pct = (n, min) => n.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: 5 }) + '%'
export function feeRows(lang = S.lang, { trading, migration, prepay } = fees) {
  const labels = copy[lang].fees, rows = []
  const add = (key, value) => rows.push([key, labels[key], value])
  if (trading) {
    add('trading', pct(trading.totalPct, 2))
    add('protocol', pct(trading.protocolPct, 2))
    add('creator', pct(trading.creatorPct, 3))
    add('platform', pct(trading.platformPct, 3))
  }
  if (migration) add('migration', migration.platformPct === 100
    ? labels.migrationV.replace('{n}', migration.feePct) : migration.feePct + '%')
  if (prepay) add('prepay', labels.prepayV.replace('{n}', prepay.lamportsPerGbDay / 1e9).replace('{d}', prepay.days))
  add('cost', labels.costV.replace('{n}', COST))
  return rows
}
