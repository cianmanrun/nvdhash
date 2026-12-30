import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { getAddressCodec } from '@solana/addresses'
import { inspect, localServer } from '../inspect.mjs'
import { createRun } from '../../app/js/agent/index.js'
import seeds from '../seeds.json' with { type: 'json' }
import { AMM, PUMP, SOL, ata, derive, now } from './chain.mjs'
import { network } from './net.mjs'

const codec = getAddressCodec(), decode = (b, i) => codec.decode(b, i)
const bytes = x => x?.data?.[1] === 'base64' ? Buffer.from(x.data[0], 'base64') : null
const raw = (x, d) => {
  const [a, b = ''] = x.split('.')
  return BigInt(a + b.padEnd(d, '0'))
}
const ratio = (n, d) => +(100 * Number(n) / Number(d)).toFixed(8)
const values = obj => Object.fromEntries(Object.entries(obj).map(([k, x]) => [k, x.value]))
const link = (id, type = 'account') => id ? '[' + id + '](https://solscan.io/' + type + '/' + id + ')' : 'null'
function delta(tx, mint, owner) {
  if (!tx?.meta || tx.meta.err) return null
  const sum = xs => xs.filter(x => x.mint === mint && x.owner === owner).reduce((a, x) => a + BigInt(x.uiTokenAmount.amount), 0n)
  return sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances)
}
async function loop(x) {
  let turns = 0
  const run = createRun({ get: async path => {
    assert.equal(path, '/api/inspect/' + x.mint)
    return x
  }, ask: ({ messages }) => {
    if (!turns++) return { toolCalls: [{ name: 'inspect_token', arguments: { mint: x.mint } }] }
    const data = JSON.parse(messages.at(-1).content)
    assert.equal(data.issuance.supply.value, x.issuance.supply.value)
    assert.equal(data.liquidity.solReserve.value, x.liquidity.solReserve.value)
    assert.equal(data.holders.top10Pct.value, x.holders.top10Pct.value)
    if (x.issuance.creator.value) assert.ok(!JSON.stringify(data).includes(x.issuance.creator.value))
    return { text: 'Supply (inspect_token.issuance.supply) ' + data.issuance.supply.value }
  } })
  const r = await run({ messages: [{ role: 'user', content: 'Supply for ' + x.mint + '?' }] })
  assert.equal(r.steps.length, 1)
  assert.equal(r.order, null)
}

// 单独请求原始账户，避免把同一解码器的两次输出当成独立对账。
async function audit(x, trace, net) {
  const { mint } = x, i = values(x.issuance), h = values(x.holders), l = values(x.liquidity), o = values(x.launch), p = values(x.history)
  for (const group of [x.issuance, x.holders, x.liquidity, x.launch, x.history]) {
    assert.ok(Object.values(group).every(f => f.source && f.at && Object.hasOwn(f, 'value')))
  }
  await loop(x)
  const [metadata, bonding] = await derive(mint)
  const poolRead = trace.find(t => t.method === 'getMultipleAccounts' && t.params[0][0] === l.pool && !t.params[1].dataSlice)
  const top = h.top20 || [], previous = p.previous || [], sales = h.soldCoverage.txs
  const ids = [mint, metadata, bonding, ...(poolRead?.params[0] || []),
    ...await Promise.all(top.map(r => ata(mint, r.owner, i.program))), ...previous.map(r => r.mint)]
  const query = (method, params) => net.rpc(method, params).catch(() => null)
  const [r, sale, priorPrices] = await Promise.all([
    query('getMultipleAccounts', [ids, { encoding: 'base64', commitment: 'confirmed' }]),
    sales.length ? query('getTransaction', [sales[0], { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]) : null,
    previous.length ? net.json('https://datapi.jup.ag/v1/assets/search?query=' + previous.map(x => x.mint).join(',')).catch(() => null) : []
  ])
  assert.ok(r?.value, 'No independent account snapshot for ' + mint)
  const [m, meta, curve] = r.value, b = bytes(m), supply = b.readBigUInt64LE(36), d = b[44]
  const mintRead = trace.find(t => t.method === 'getMultipleAccounts' && t.params[0][0] === mint && !t.params[1].dataSlice)?.res
  const issuedAtRead = BigInt(mintRead.value[0].data.parsed.info.supply)
  assert.equal(mintRead.context.slot, x.issuance.supply.at)
  const lines = [], row = (...values) => lines.push('| ' + values.map(v => v ?? 'null').join(' | ') + ' |')
  const check = (name, v, ref) => {
    row(name, v, ref, v === ref ? '一致' : '差异')
    assert.equal(v, ref, name + ' for ' + mint)
  }
  lines.push('原始账户复读 slot ' + r.context.slot + '。发行快照 slot ' + x.issuance.supply.at + '，储备快照 slot ' + x.liquidity.solReserve.at + '。', '')
  row('字段', 'inspect', '参照', '结论')
  row('---', '---', '---', '---')
  const tx = trace.find(t => t.method === 'getTransaction' && t.params[0] === i.creation?.tx)?.res
  const date = tx?.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null
  const keys = tx?.transaction.message.accountKeys.map(k => k.pubkey) || []
  row('创建交易', link(i.creation?.tx, 'tx'), tx?.slot, tx ? '已读链' : '未取到')
  row('创建时间', i.createdAt, date, date === i.createdAt && date ? '一致' : '索引或缺失')
  row('创建者', link(i.creator), keys.includes(i.creator) ? '创建交易包含该地址' : null, i.creation?.creator === i.creator && i.creator ? '已解创建指令' : '未独立核准')
  check('发行平台', i.platform, curve?.owner === PUMP ? 'pump.fun' : null)
  check('供应原子单位（同 slot）', raw(i.supply, d).toString(), String(issuedAtRead))
  row('供应原子单位（独立复读）', String(issuedAtRead), String(supply), issuedAtRead === supply ? '一致' : '跨 slot 变化 ' + (supply - issuedAtRead))
  check('小数位', i.decimals, d)
  check('Token 程序', i.program, m.owner)
  for (const [k, offset] of [['mintAuthority', 0], ['freezeAuthority', 46]]) {
    check(k, i[k], b.readUInt32LE(offset) ? decode(b, offset + 4) : null)
    check(k + 'Enabled', i[k + 'Enabled'], !!b.readUInt32LE(offset))
  }
  const extensions = []
  let mutable = null
  for (let k = 166; k + 4 <= b.length;) {
    const t = b.readUInt16LE(k), len = b.readUInt16LE(k + 2)
    if (!t) break
    extensions.push(({ 18: 'metadataPointer', 19: 'tokenMetadata' })[t] || t)
    if (t === 19) mutable = !b.subarray(k + 4, k + 36).equals(Buffer.alloc(32))
    k += len + 4
  }
  const md = bytes(meta)
  if (md && !extensions.includes('tokenMetadata')) {
    let k = 65
    for (let j = 0; j < 3; j++) k += md.readUInt32LE(k) + 4
    k += 2
    const size = md[k] === 1 ? md.readUInt32LE(k + 1) * 34 + 4 : 0
    mutable = !!md[k + size + 2]
  }
  check('扩展', JSON.stringify(i.extensions), JSON.stringify(extensions))
  check('元数据可改', i.metadataMutable, mutable)
  const off = 3 + (poolRead?.params[0].length || 0)
  let same = 0, sum = 0n
  const detail = []
  for (let k = 0; k < top.length; k++) {
    const a = bytes(r.value[off + k]), owner = top[k].owner
    const n = a && decode(a, 0) === mint && decode(a, 32) === owner ? a.readBigUInt64LE(64) : null
    if (n === raw(top[k].amount, d)) same++
    if (k < 10) sum += n ?? 0n
    detail.push([k + 1, link(owner), raw(top[k].amount, d), n, n === raw(top[k].amount, d) ? '一致' : '有差异或非 ATA'])
  }
  row('前 20 持仓', top.length, same + ' 个 ATA 数量相同', '见明细')
  row('持仓筛选', h.coverage.sampled + ' 名候选', h.coverage.excluded.length + ' 个已识别地址排除', '金库检查 slot ' + h.coverage.vaultSlot)
  row('前 10 占比 %', h.top10Pct, top.length >= 10 ? ratio(sum, issuedAtRead) : null, '独立 ATA 合计除以查询时供应')
  row('持有人数', h.count, trace.find(t => t.asset)?.asset?.holderCount, 'Jupiter 两个索引，未全链枚举')
  const creator = trace.find(t => t.method === 'getTokenAccountsByOwner')?.res
  const held = creator?.value.reduce((n, t) => n + BigInt(t.account.data.parsed.info.tokenAmount.amount), 0n)
  check('创建者持有原子单位', h.creatorBalance == null ? null : String(raw(h.creatorBalance, d)), held == null ? null : String(held))
  const saleDelta = delta(sale, mint, i.creator)
  row('创建者卖出枚数', h.creatorSold, sales.length + ' 笔，首笔链上余额差 ' + (saleDelta == null ? 'null' : Number(saleDelta) / 10 ** d), '索引样本，非全量')
  if (poolRead?.res) {
    const [state, left, right, lp] = poolRead.res.value, z = bytes(state)
    const base = BigInt(left.data.parsed.info.tokenAmount.amount), shift = z.length >= 261 ? BigInt.asIntN(128, BigInt('0x' + Buffer.from(z.slice(245, 261)).reverse().toString('hex'))) : 0n
    const sol = BigInt(right.data.parsed.info.tokenAmount.amount) + shift
    check('池子', l.pool, r.value[3]?.owner === AMM && decode(z, 43) === mint && decode(z, 75) === SOL ? poolRead.params[0][0] : null)
    check('池型', l.venue, state.owner === AMM ? 'PumpSwap' : null)
    check('有效代币储备原子单位', String(raw(l.tokenReserve, d)), String(base))
    check('有效 SOL 储备 lamports', String(raw(l.solReserve, 9)), String(sol))
    check('LP mint', l.lpMint, decode(z, 107))
    const issued = z.readBigUInt64LE(203), lpSupply = BigInt(lp.data.parsed.info.supply)
    check('LP 全部销毁', l.lpBurned, lpSupply === 0n)
    check('LP 销毁比例 %', l.lpBurnedPct, ratio(issued - lpSupply, issued))
    for (const n of [1, 10, 100]) {
      const q = Number(sol) / 1e9, out = Number(base) * n / (q + n)
      check('买入 ' + n + ' SOL 价格影响 %', l.buyImpactPct[n], +(100 * (1 - out / (n * Number(base) / q))).toFixed(8))
    }
  } else row('池子、LP、有效储备与价格影响', null, null, '无快照')
  const ev = o.evidence || [], amounts = ev.map(e => delta(trace.find(t => t.method === 'getTransaction' && t.params[0] === e.tx)?.res, mint, e.user))
  row('开盘买方数', o.buyers, ev.length ? new Set(ev.map(e => e.user)).size : null, '读到 ' + o.coverage.sampledTx + ' 笔，窗口 ' + (o.coverage.startSlot ?? '未知'))
  row('开盘买入占现供应 %', o.supplyPct, ev.length ? ratio(ev.reduce((s, e) => s + BigInt(e.raw), 0n), issuedAtRead) : null,
    ev.length ? amounts.filter((v, j) => String(v) === ev[j].raw).length + '/' + ev.length + ' 笔余额增量相符' : '无可核样本')
  row('同源资金', o.funding?.shared.length, o.funding?.paths.length, 'Jupiter 路径，无法据此认定同一人')
  row('历史币数', p.previous?.length, r.value.slice(off + top.length).filter(x => bytes(x)?.[45] === 1).length, '见下方历史币 mint 和市值')
  lines.push('', '持仓按原子单位对照。索引按持有人聚合，独立读数只含 ATA，期间转账也可能造成差异。', '')
  row('排名', '公开持有人', '索引', '链上 ATA', '核对')
  row('---', '---', '---', '---', '---')
  for (const item of detail) row(...item)
  if (ev.length) {
    lines.push('')
    row('开盘买入', 'slot', '原子单位', '链上净增')
    row('---', '---', '---', '---')
    ev.forEach((e, j) => row(link(e.tx, 'tx'), e.slot, e.raw, amounts[j]))
  }
  if (sales.length) lines.push('', '卖出抽样 ' + link(sales[0], 'tx'))
  if (previous.length) {
    lines.push('')
    row('以前发行的 mint', '链上账户', 'Pump USD', 'Jupiter USD')
    row('---', '---', '---', '---')
    previous.forEach((q, j) => row(link(q.mint), bytes(r.value[off + top.length + j])?.[45] === 1 ? '已初始化' : null, q.marketCapUsd, priorPrices?.find?.(a => a.id === q.mint)?.mcap))
  }
  return lines.join('\n')
}

export async function live(save = false) {
  const times = [], calls = [], start = performance.now()
  const stamp = now()
  async function check({ a, s }, k) {
    const trace = []
    const net = network({}, { fetch: (url, init) => {
      if (init.method === 'POST') times.push(performance.now())
      return fetch(url, init)
    } }, new AbortController().signal)
    const service = inspect({}, {
      async rpc(method, params) {
        const entry = { method, params }
        trace.push(entry)
        try { return entry.res = await net.rpc(method, params) }
        catch (e) { console.warn(s, method, e.name === 'TimeoutError' ? 'timeout' : e.message); throw e }
      },
      async json(url) {
        const entry = {}
        trace.push(entry)
        const result = await net.json(url)
        if (url.includes('assets/search')) entry.asset = result.find(x => x.id === a)
        return result
      }
    })
    const server = localServer(service)
    server.listen(41191 + k, '127.0.0.1')
    await once(server, 'listening')
    const read = async () => {
      const res = await fetch('http://127.0.0.1:' + (41191 + k) + '/api/inspect/' + a)
      assert.equal(res.status, 200)
      return res.json()
    }
    try {
      const x = await read(), cold = trace.length, count = trace.filter(t => t.method).length
      assert.deepEqual(await read(), x)
      assert.equal(trace.length, cold)
      calls[k] = { 币: s, RPC: count, 行情: cold - count, 热查: trace.length - cold, 前十占比: x.holders.top10Pct.value, 开盘买方: x.launch.buyers.value }
      const report = await audit(x, trace, net)
      return '## ' + s + ' · ' + link(a, 'token') + '\n\n' + report
    } finally { service.stop(); server.close() }
  }
  const checks = await Promise.allSettled(seeds.slice(0, 5).map(check))
  for (const [k, x] of checks.entries()) if (x.status === 'rejected') console.error(seeds[k].s, x.reason)
  console.table(calls)
  assert.ok(checks.every(x => x.status === 'fulfilled'), 'Incomplete mainnet reconciliation')
  const gap = Math.min(...times.slice(1).map((v, i) => v - times[i]))
  assert.ok(gap >= 500)
  const summary = '时间 ' + stamp + '。含对账共 ' + times.length + ' 次只读公共主网 RPC，最小间隔 ' + Math.floor(gap) + ' ms，耗时 ' + Math.ceil((performance.now() - start) / 1000) + ' 秒。'
  console.log(summary)
  const report = ['# 任务 17 · 五币逐字段对账', summary,
    '冷查次数不含额外对账。每个币随后立即重复查询一次。池子以同一 slot 的金库与池账户复算，买入价格影响不含费用。创建者卖出与开盘交易均为样本。历史市值属于公开行情，链上只核 mint 存在性，两个来源的市值口径和时间可能不同。null 表示未取得，权限以 Enabled 为准。',
    '| 币 | 冷查 RPC | 冷查行情 | 热查新增 |\n|---|---|---|---|\n' + calls.map(c => '| ' + [c.币, c.RPC, c.行情, c.热查].join(' | ') + ' |').join('\n'),
    ...checks.map(x => x.value)].join('\n\n') + '\n'
  if (save) await writeFile(new URL('reconciliation.md', import.meta.url), report)
  else console.log(report)
  return report
}

if (import.meta.main) await live(process.argv.includes('--save'))
