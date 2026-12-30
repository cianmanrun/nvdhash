// node app-test/draft-data.mjs [UTC 时间]。数据来源见 draft-sources.md，离线生成。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { accessSync, writeFileSync } from 'node:fs'
import { base58 } from '../app/pool/wire.mjs'
import config from '../pad/config.json' with { type: 'json' }
import fleet from '../app/data/machines.json' with { type: 'json' }

const { genesis, curve, fee, decimals } = config
const { startMarketCapSol: start, graduationSol: goal } = curve
const solUsd = 190, end = Math.floor((process.argv[2] ? Date.parse(process.argv[2]) : Date.now()) / 300000) * 300
assert.ok(Number.isFinite(end), '请提供 ISO 8601 时间')
const asOf = new Date(end * 1000).toISOString()
const output = (name, data, indent) => writeFileSync(new URL('../app/data/' + name + '.json', import.meta.url), JSON.stringify(data, null, indent) + '\n')

// 名称、符号、参数、公开仓库、上线小时、曲线进度或毕业后美元市值、24 小时美元成交额与涨幅
const catalog = [
  [genesis.name, genesis.symbol, genesis.params, '', 720, 184000, 96000, 12.4],
  ['Granite 4.0 1B', 'GRAN', '1631750144', 'ibm-granite/granite-4.0-1b', 221, 0.74, 28400, -6.1],
  ['OLMo 2 1B', 'OLMO', '1484916736', 'allenai/OLMo-2-0425-1B', 74, 0.41, 9100, 3.2],
  ['Qwen3 0.6B', 'QWEN', '751632384', 'Qwen/Qwen3-0.6B', 38, 0.19, 31200, 48],
  ['SmolLM2 1.7B Instruct', 'SMOL', '1711376384', 'HuggingFaceTB/SmolLM2-1.7B-Instruct', 441, 144863, 52831, 19.8],
  ['Mistral 7B Instruct v0.3', 'MISTRAL', '7248023552', 'mistralai/Mistral-7B-Instruct-v0.3', 570, 160132, 60361, -4.9],
  ['Phi-3.5 Mini Instruct', 'PHI', '3821079552', 'microsoft/Phi-3.5-mini-instruct', 199, 0.87, 21311, 9.3],
  ['DeepSeek R1 Distill Qwen 7B', 'R1Q7', '7615616512', 'deepseek-ai/DeepSeek-R1-Distill-Qwen-7B', 620, 178741, 82703, 6.1],
  ['Falcon 7B Instruct', 'FALCON', '7217189760', 'tiiuae/falcon-7b-instruct', 180, 0.36, 12975, -8.9],
  ['MiniCPM4 0.5B', 'CPM', '433873920', 'openbmb/MiniCPM4-0.5B', 85, 0.58, 11408, 12.2],
  ['Zamba2 1.2B Instruct', 'ZAMBA', '1215064704', 'Zyphra/Zamba2-1.2B-instruct', 55, 0.23, 4830, -4.1],
  ['GLM-4 9B 0414', 'GLM', '9400279040', 'zai-org/GLM-4-9B-0414', 384, 94739, 39746, -6.4],
  ['Qwen3 4B', 'QWEN4', '4022468096', 'Qwen/Qwen3-4B', 512, 124543, 73435, 14.7],
  ['SmolLM3 3B', 'SMOL3', '3075098624', 'HuggingFaceTB/SmolLM3-3B', 148, 0.68, 26730, 7.8],
  ['Mistral Nemo Instruct 2407', 'NEMO', '12247782400', 'mistralai/Mistral-Nemo-Instruct-2407', 327, 109625, 35771, 2.1],
  ['DeepSeek R1 Distill Qwen 1.5B', 'R1Q15', '1777088000', 'deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B', 272, 0.91, 28061, 22.9],
  ['Granite 3.3 2B Instruct', 'GRAN3', '2533539840', 'ibm-granite/granite-3.3-2b-instruct', 111, 0.33, 12090, -3.8],
  ['OLMo 2 7B Instruct', 'OLMO7', '7298617344', 'allenai/OLMo-2-1124-7B-Instruct', 230, 0.47, 7418, -8.6],
  ['Phi-4 Mini Instruct', 'PHI4', '3836021760', 'microsoft/Phi-4-mini-instruct', 481, 88310, 27691, -1.2],
  ['Yi 1.5 6B Chat', 'YI', '6061035520', '01-ai/Yi-1.5-6B-Chat', 122, 0.63, 14906, 11.4],
  ['Pleias 350M Preview', 'PLEIAS', '353424384', 'PleIAs/Pleias-350m-Preview', 61, 0.13, 3407, 19.4],
  ['AFM 4.5B', 'AFM', '4619189760', 'arcee-ai/AFM-4.5B', 92, 0.29, 5722, -12.1],
  ['Hermes 2 Pro Mistral 7B', 'HERMES', '7241994240', 'NousResearch/Hermes-2-Pro-Mistral-7B', 393, 119294, 27741, 8.7],
  ['ERNIE 4.5 0.3B PT', 'ERNIE', '360748032', 'baidu/ERNIE-4.5-0.3B-PT', 162, 0.51, 12837, 6.1],
  ['Mellum 4B Base', 'MELLUM', '4019248128', 'JetBrains/Mellum-4b-base', 101, 0.39, 8988, -13.4],
]
const digest = (label, algo = 'sha256') => createHash(algo).update('selora-draft/' + label).digest()
const address = label => base58(digest(label))
const tx = label => base58(digest(label, 'sha512'))
function random(seed) {
  return () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32
}

// 分摊整段对数涨幅，避免为了对齐报价而在最后一根强行跳价。
function walk(bars, from, to, minutes, volume, rand) {
  const noise = new Float64Array(minutes)
  let sum = 0
  for (let i = 0; i < minutes; i++) sum += noise[i] = (rand() + rand() - 1) * .009
  const drift = (Math.log(to / from) - sum) / minutes
  let open = from, time = bars.length, remaining = Math.round(volume * 100)
  const floor = bars.length ? bars[0][1] : from
  let logPrice = Math.log(from / floor)
  const weights = noise.map(x => (.2 + rand() ** 3 * 2 + Math.abs(x) * 70))
  let weight = weights.reduce((a, b) => a + b)
  for (let i = 0; i < minutes; i++) {
    logPrice += noise[i] + drift
    const close = i === minutes - 1 ? to : +(floor * Math.exp(Math.abs(logPrice))).toPrecision(11)
    const high = +(Math.max(open, close) * (1 + rand() * .003)).toPrecision(13)
    const low = Math.max(floor, +(Math.min(open, close) * (1 - rand() * .003)).toPrecision(13))
    const cents = Math.round(remaining * weights[i] / weight)
    bars.push([time++, open, high, low, close, cents])
    remaining -= cents
    weight -= weights[i]
    open = close
  }
  assert.equal(remaining, 0)
}

function candles(mint, bars, tf, step, cutoff) {
  const items = []
  for (const [t, o, h, l, c, cents] of bars) {
    if (t < cutoff) continue
    const time = t - t % step, last = items.at(-1)
    if (last?.[0] !== time) items.push([time, o, h, l, c, cents])
    else {
      last[2] = Math.max(last[2], h)
      last[3] = Math.min(last[3], l)
      last[4] = c
      last[5] += cents
    }
  }
  for (const bar of items) bar[5] /= 100
  assert.equal(items.at(-1)[4], bars.at(-1)[4])
  output('candles-' + mint + '-' + tf, { address: mint, tf, items })
}

function owners(mint, creator, supply, graduated, fraction, rand) {
  const kind = graduated ? 'pool' : 'curve'
  const items = Array.from({ length: 20 }, (_, i) => {
    const share = i ? (1 - fraction) * (.042 + rand() * .02) / i ** .68 : fraction
    const amount = (supply * share).toFixed(decimals)
    return { address: i === 1 ? creator : address(mint + '/holder/' + i), amount, pct: amount / supply * 100, kind: i ? null : kind }
  }).sort((a, b) => b.pct - a.pct)
  assert.ok(items[0].kind === kind && items.reduce((sum, row) => sum + row.pct, 0) < 100)
  output('holders-' + mint, { items, total: Math.round(130 + (1 - fraction) * 900 * rand()), partial: false })
  return items
}

function trades(mint, bars, holders, rand) {
  const items = []
  for (const [time, open, high, low, close, cents] of bars.slice(-12)) {
    const prices = close > open ? [open, low, high, close] : [open, high, low, close]
    let remaining = cents
    for (const [i, price] of prices.entries()) {
      const part = i === 3 ? remaining : Math.round(remaining * (.6 + rand() * .8) / (4 - i))
      remaining -= part
      const trader = holders[1 + Math.floor(rand() * 19)].address
      items.push({ time: time + i * 15 + Math.floor(rand() * 15), side: price > (prices[i-1] ?? (high + low) / 2) ? 'buy' : 'sell',
        sol: (part / 100 / solUsd).toFixed(9), amount: (part / 100 / price).toFixed(decimals), priceUsd: String(price), trader, tx: tx(mint + '/trade/' + items.length) })
    }
  }
  output('trades-' + mint, { items: items.reverse() })
}

function compute(mint, params, created, graduated, online, residents) {
  const ledger = [], { prepay, migration } = fee
  const add = (kind, at, lamports, tx = null) => ledger.push({ id: ledger.length + 1, kind, at, lamports: String(lamports), tx })
  // 首模用实测字节数，其他模型按草稿假设的量化文件大小计费。
  const bytes = mint === 'd1' ? 986045568 : Math.ceil(Number(params) * .64)
  if (prepay.enabled) add('prepay', created, Math.ceil(bytes / 1e9) * prepay.days * prepay.lamportsPerGbDay, tx(mint))
  const hourly = Math.ceil(config.machine.sizes[config.machine.first] * 1e9 / solUsd / residents)
  if (online) add('hour', created + 3600, -hourly)
  if (graduated && migration.enabled) {
    const amount = Math.floor(goal * 1e9 * migration.feePct / 100)
    add('migration', created + 86400, amount - Math.floor(amount * migration.creatorPct / 100), tx(mint + '/migration-fee'))
    if (online) add('hour', end, -hourly)
  }
  const income = ledger.reduce((n, r) => n + Math.max(0, +r.lamports), 0)
  const spent = ledger.reduce((n, r) => n - Math.min(0, +r.lamports), 0)
  const net = income - spent
  return { ledger, budget: { lamports: String(net), incomeLamports: String(income), spentLamports: String(spent),
    sol: net / 1e9, hours: Math.max(0, Math.floor(net / hourly)) } }
}

function sample([name, symbol, params, repo, hours, target, volume24hUsd, change24h], index) {
  const mint = 'd' + (index + 1), rand = random(372713 + index * 733)
  const image = repo ? 'img/labs/draft/' + repo.split('/')[0].toLowerCase() + '.png' : 'img/icon.png'
  accessSync(new URL('../app/' + image, import.meta.url))
  assert.ok(Buffer.byteLength(name) <= 32 && Buffer.byteLength(symbol) <= 10)
  const created = end - hours * 3600, creator = address(index < 2 ? 'creator' : mint + '/creator')
  const machineInfo = fleet.items.filter(m => !m.mint)[index % 3]
  const machine = machineInfo.publicKey
  const machines = index === 3 ? [] : index ? [machine] : [machine, fleet.items.find(m => m.mint === mint).publicKey]
  const endpoint = machines.length ? machineInfo.address + '/v1/chat/completions' : null
  const commitment = repo ? digest(repo).toString('hex') : 'b9a4410ca4a898609684229850179394e42a287ece3975feceea12bac755830c'
  const launchTx = tx(mint)
  const versions = [{ commitment, at: created, tx: launchTx }]
  if (!index) {
    versions[0].commitment = digest(mint + '/v1').toString('hex')
    versions.push({ commitment, at: created + 10 * 86400, tx: tx(mint + '/v2') })
  }
  const card = { v: 1, commitment, params, owner: creator, machine, at: versions.at(-1).at }
  const graduated = target > 1, progress = graduated ? 1 : target, raised = goal * progress
  const dbc = address(mint + '/dbc'), pool = graduated ? address(mint + '/pool') : dbc
  // 单段曲线的连续近似，只作草稿展示。毕业后按恒积变化估算池中份额。
  const ratio = (goal + Math.sqrt(goal ** 2 + 4 * start * goal)) / (2 * start)
  const sqrt = 1 + progress * (ratio - 1)
  const marketCapUsd = graduated ? target : +(start * solUsd * sqrt ** 2).toFixed(2)
  const fraction = graduated ? goal / Math.sqrt(start * ratio ** 2 * marketCapUsd / solUsd) : 1 - raised / (start * sqrt)
  const liquidityUsd = +(raised * solUsd + fraction * marketCapUsd).toFixed(2)
  const priceUsd = marketCapUsd / params, yesterday = priceUsd / (1 + change24h / 100)
  const bars = []
  walk(bars, start * solUsd / params, yesterday, (hours - 24) * 60, volume24hUsd * (hours / 24 - 1), rand)
  walk(bars, yesterday, priceUsd, 1440, volume24hUsd, rand)
  for (const bar of bars) bar[0] = created + bar[0] * 60
  assert.equal(bars.at(-1)[0], end - 60)
  assert.equal(bars.slice(-1440).reduce((v, b) => v + b[5], 0), volume24hUsd * 100)
  candles(mint, bars, '1m', 60, Math.floor((end - 360 * 60) / 300) * 300)
  candles(mint, bars, '5m', 300, Math.floor((end - 36 * 3600) / 3600) * 3600)
  candles(mint, bars, '1h', 3600, created)
  candles(mint, bars, '1d', 86400, created)
  const holders = owners(mint, creator, +params, graduated, fraction, rand)
  trades(mint, bars, holders, rand)
  const computeAccount = compute(mint, params, created, graduated, !!endpoint, 1 + Math.floor(rand() * 8))
  const links = repo ? { huggingface: 'https://huggingface.co/' + repo } : { x: 'https://x.com/OnSelora' }
  return {
    mint, address: mint, name, symbol, image, params, commitment, creator, createdAt: new Date(created * 1000).toISOString(),
    about: '', twitter: links.x || '', website: '', links, launchTx, card, versions, priceSol: priceUsd / solUsd,
    priceUsd, solUsd, marketCapUsd, change24h, volume24hUsd, liquidityUsd, pair: pool, graduated, dbc,
    venue: graduated ? 'DAMM v2' : 'Meteora DBC', config: address(mint + '/config'),
    curve: { progress, graduated, pool, graduationSol: String(goal), raisedSol: String(+raised.toFixed(6)), feeBps: fee.curveBps },
    machine, machines, endpoint, calls24h: Math.round(volume24hUsd / (14 + rand() * 12)),
    ...computeAccount,
    fees: { creatorSol: index === 0 ? 1.516 : index === 1 ? 0 : +rand().toFixed(6) },
    verified: true, decimals, supply: params, mintAuthority: null, freezeAuthority: null,
    answer: name + ' · ' + BigInt(params).toLocaleString('en-US') + ' parameters.',
    draftBalance: { lamports: '12600000000', amount: holders[1].amount.replace('.', '') }
  }
}

const items = catalog.map(sample)
output('models', { note: '仅供草稿预览。机构、头像和公开模型的参数来源见 app-test/draft-sources.md。发行、市场、账户及机器活动均为模拟。', asOf, solUsd, items }, 1)
console.log(asOf, items.length, '个模型，每个含四档 K 线、48 笔成交和前 20 个持币账户。')
