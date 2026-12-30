import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import seeds from '../seeds.json' with { type: 'json' }
import { network } from './net.mjs'
import { now, ui } from './chain.mjs'

// 按已保存的查币快照单独抽取卖出签名，避免把逐笔历史开销加给普通用户。
export async function sales(save = false, reportText) {
  const md = reportText ?? await readFile(new URL('reconciliation.md', import.meta.url), 'utf8')
  const stamp = now(), times = [], out = []
  const net = network({}, { fetch(url, init) {
    if (init.method === 'POST') times.push(performance.now())
    return fetch(url, init)
  } }, new AbortController().signal)
  for (const { a: mint, s } of seeds.slice(0, 5)) {
    const part = md.split('## ' + s + ' · ')[1].split('\n## ')[0]
    const creator = part.match(/\| 创建者 \| \[(\w+)\]/)[1]
    const amount = part.match(/\| 创建者卖出枚数 \| (\S+) \|/)[1]
    if (amount === 'null') continue
    const d = Number(part.match(/\| 小数位 \| (\d+) /)[1])
    const tape = await net.json('https://frontend-api-v3.pump.fun/trades/solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/' + mint + '?limit=100&wallets=' + creator)
    const txs = new Map()
    for (const t of tape.trades) {
      if (t.trader?.address !== creator || t.kind !== 'swap' || t.side !== 'sell' || t.baseAmount?.decimals !== d) continue
      assert.match(t.txId, /^[1-9A-HJ-NP-Za-km-z]{80,90}$/)
      txs.set(t.txId, (txs.get(t.txId) ?? 0n) + BigInt(t.baseAmount.raw))
    }
    const total = [...txs.values()].reduce((n, v) => n + v, 0n)
    const rows = []
    let matched = 0, debits = 0n, missed = 0, blocks = 0
    async function verify(tx, n) {
      let data
      try { data = await net.rpc('getTransaction', [tx, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized' }]) }
      catch { data = null }
      const slot = Number(tape.trades.find(t => t.txId === tx)?.blockId)
      if (!data && Number.isSafeInteger(slot) && slot > 0 && blocks < 4) {
        blocks++
        const b = await net.rpc('getBlock', [slot, { encoding: 'jsonParsed', transactionDetails: 'accounts', rewards: false,
          maxSupportedTransactionVersion: 1, commitment: 'finalized' }]).catch(() => null)
        const t = b?.transactions?.find(t => t.transaction.signatures[0] === tx)
        if (t) data = { ...t, slot }
      }
      const sum = items => items.filter(x => x.mint === mint && x.owner === creator).reduce((a, x) => a + BigInt(x.uiTokenAmount.amount), 0n)
      let diff = null
      if (data?.meta && !data.meta.err && data.transaction.signatures[0] === tx) {
        diff = sum(data.meta.preTokenBalances) - sum(data.meta.postTokenBalances)
        debits += diff
        if (n === diff) matched++
      } else missed++
      rows.push('| [' + tx + '](https://solscan.io/tx/' + tx + ') | ' + (data?.slot ?? 'null') + ' | ' + n + ' | ' + (diff ?? 'null') + ' | ' +
        (diff == null ? '缺记录' : diff === n ? '一致' : '净额不同') + ' |')
    }
    const queue = [...txs]
    // 最多四个在途请求。发起时间串行预约，限制公共历史节点压力。
    const pending = new Set()
    for (const [tx, n] of queue) {
      if (pending.size >= 4) await Promise.race(pending)
      const task = verify(tx, n).finally(() => pending.delete(task))
      pending.add(task)
      await wait(1150)
    }
    await Promise.all(pending)
    console.log(s, txs.size, matched, missed, amount, ui(total, d), String(debits))
    out.push('## ' + s, '查币快照 ' + amount + ' 枚，复读成交合计 ' + ui(total, d) + ' 枚。' + matched + '/' + txs.size +
      ' 笔链上净减少与该笔卖出数量一致，缺记录 ' + missed + ' 笔。已读交易净减少合计 ' +
      (debits < 0n ? '-' + ui(-debits, d) : ui(debits, d)) + ' 枚。',
    '| 交易 | slot | 卖出原子单位 | 链上净减少 | 核对 |\n|---|---|---|---|---|\n' + rows.join('\n'))
  }
  const gap = Math.floor(Math.min(...times.slice(1).map((t, i) => t - times[i])))
  assert.ok(gap >= 500)
  const report = ['# 创建者卖出对账', '时间 ' + stamp + '。公共主网 RPC 共 ' + times.length + ' 次，最小间隔 ' + gap + ' ms。',
    '逐笔比较 Pump 最近 100 条记录中标记为卖出的成交与同一交易内该创建者的代币余额净减少。转账和同笔其他操作也会影响净额。缺失、净额不同和没有卖出证据均不推断为零。', ...out].join('\n\n') + '\n'
  if (save) await writeFile(new URL('sales.md', import.meta.url), report)
  else console.log(report)
}

if (import.meta.main) await sales(process.argv.includes('--save'))
