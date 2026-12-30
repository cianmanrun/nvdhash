import { createServer } from 'node:http'
import { coalesce, Fault } from './common.mjs'
import { SOL, ata, curve, derive, field, liquidity, mintInfo, mutable, now, pool, ui, valid } from './inspect/chain.mjs'
import { balance, exclusions, owners, ranking } from './inspect/holders.mjs'
import { history } from './inspect/history.mjs'
import { network } from './inspect/net.mjs'

const cfg = { encoding: 'jsonParsed', commitment: 'confirmed' }
const src = 'Solana getMultipleAccounts'
const missing = () => new Fault('NOT_FOUND', 'No token mint was found for this address.', 404)
const unavailable = () => new Fault('UNAVAILABLE', 'Token inspection is temporarily unavailable.', 503)
const send = (res, data, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function issuance({ mint, m, meta, c, at, asset, assetAt, creation }) {
  const f = v => field(v, src, at), j = v => field(v, 'Jupiter assets', assetAt), tx = creation?.value
  const ext = m ? (m.extensions || []).map(x => x.extension).filter(x => /^[a-zA-Z0-9]+$/.test(x)) : null
  const enabled = k => m && k in m ? m[k] != null : null
  return {
    createdAt: tx?.createdAt ? field(tx.createdAt, creation.source, creation.at) : j(asset?.createdAt),
    creator: tx?.creator ? field(tx.creator, creation.source, creation.at) : j(asset?.dev),
    platform: c ? f('pump.fun') : j(asset?.launchpad),
    supply: f(m && ui(m.supply, m.decimals)), decimals: f(m?.decimals), program: f(m?.program), extensions: f(ext),
    mintAuthority: f(m?.mintAuthority), freezeAuthority: f(m?.freezeAuthority),
    mintAuthorityEnabled: f(enabled('mintAuthority')), freezeAuthorityEnabled: f(enabled('freezeAuthority')),
    metadataMutable: f(mutable(mint, m, meta)), creation
  }
}

export function inspect(env = {}, deps = {}) {
  const ac = new AbortController(), { rpc, json } = network(env, deps, ac.signal)
  const once = coalesce(1500), cache = (key, ms, fn) => once(key, fn, ms)
  const multi = keys => rpc('getMultipleAccounts', [keys, cfg]).catch(() => null)
  const assetInfo = mint => cache('asset:' + mint, 90000, async () => {
    const rows = await json('https://datapi.jup.ag/v1/assets/search?query=' + mint)
    const x = rows.find(r => r.id === mint), created = Date.parse(x?.createdAt)
    const asset = { dev: valid(x?.dev) ? x.dev : null, createdAt: Number.isFinite(created) ? new Date(created).toISOString() : null,
      launchpad: /^[\w. -]{1,32}$/.test(x?.launchpad || '') ? x.launchpad : null, holderCount: x?.holderCount,
      pair: valid(x?.graduatedPool) ? x.graduatedPool : null }
    return { asset, assetAt: now() }
  }).catch(() => ({}))
  const markets = mint => cache('pairs:' + mint, 60000, async () => {
    const rows = await json('https://api.dexscreener.com/token-pairs/v1/solana/' + mint)
    const pairs = rows.filter(p => p.chainId === 'solana' && valid(p.pairAddress) && [p.baseToken?.address, p.quoteToken?.address].includes(mint))
    const preferred = pairs.filter(p => ['pumpswap', 'raydium'].includes(p.dexId) && [p.baseToken.address, p.quoteToken.address].includes(SOL) &&
      !/DLMM|CLMM/i.test(p.labels || '')).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))
    return { all: pairs.map(p => p.pairAddress), best: preferred.slice(0, 4).map(p => p.pairAddress) }
  }).catch(() => ({ all: [], best: [] }))

  async function snapshot(mint, metadata, bonding, ids) {
    return cache('snapshot:' + mint + ':' + ids.join(','), 12000, async () => {
      const out = await multi([mint, metadata, bonding, ...ids])
      const [account, meta, x, ...pairs] = out?.value || []
      const m = mintInfo(account), c = curve(x), at = out?.context.slot
      if (out && !m && (!account || account.data?.parsed || !account.data)) throw missing()
      let data, id
      if (c && !c.complete && c.sol) {
        id = bonding
        data = { context: out.context, value: [x] }
      } else {
        const i = pairs.findIndex(x => pool(x, mint))
        if (i >= 0) {
          id = ids[i]
          const p = pool(pairs[i], mint)
          // 两次读取之间若池子切换金库，不能用旧金库余额定价。
          data = await multi([id, ...p.vaults, p.lp])
          const check = pool(data?.value?.[0], mint)
          if (!check || check.lp !== p.lp || check.vaults.join() !== p.vaults.join()) data = null
        }
      }
      return { m, meta, c, at, liquidity: liquidity(mint, m?.decimals, id, data) }
    })
  }

  async function read(mint) {
    const opts = { mint, rpc, json, cache }
    const [[metadata, bonding], { asset, assetAt }, pairs, book] = await Promise.all([
      cache('derived:' + mint, 86400000, () => derive(mint)), assetInfo(mint), markets(mint), owners(opts)
    ])
    const ids = [...new Set([...pairs.best, asset?.pair].filter(valid))]
    const [snap, filters] = await Promise.all([snapshot(mint, metadata, bonding, ids), exclusions(opts, book)])
    const { m, c } = snap
    if (!m && !asset && !book.rows.length) throw unavailable()
    const creator = asset?.dev
    const creatorAta = creator && m ? await ata(mint, creator, m.program) : null
    const h = await history({ ...opts, creator, createdAt: asset?.createdAt, metadata: snap.meta ? metadata : null,
      supply: m?.supply, decimals: m?.decimals, creationSlot: c?.slot, creatorAta, jupHolders: book.rows })
    const issue = issuance({ mint, ...snap, asset, assetAt, creation: h.creation })
    const owner = issue.creator.value
    const holders = ranking({ book, m, exclude: [bonding, ...pairs.all, ...ids], locks: deps.locks, count: asset?.holderCount, countAt: assetAt, ...filters })
    holders.creatorBalance = await balance({ ...opts, creator: owner, m })
    holders.creatorSold = h.sold
    holders.soldCoverage = h.soldCoverage
    return { mint, issuance: issue, holders, liquidity: snap.liquidity, launch: h.launch, history: h.history }
  }

  async function one(mint) {
    if (!valid(mint)) throw new Fault('INVALID_INPUT', 'The address is invalid.')
    if (ac.signal.aborted) throw unavailable()
    return once('inspect:' + mint, () => read(mint), 8000)
  }
  async function route(req, res, path = new URL(req.url, 'http://localhost').pathname) {
    if (!path.startsWith('/api/inspect/')) return false
    if (req.method !== 'GET') throw new Fault('METHOD', 'This method is not supported.', 405)
    send(res, await one(path.slice('/api/inspect/'.length)))
    return true
  }
  return { one, route, stop: () => ac.abort() }
}

export function localServer(service) {
  return createServer(async (req, res) => {
    try {
      if (!await service.route(req, res)) throw missing()
    } catch (err) {
      const e = err instanceof Fault ? err : unavailable()
      send(res, { error: { code: e.code, message: e.message } }, e.status)
    }
  })
}

if (import.meta.main) {
  const service = inspect(), server = localServer(service)
  server.listen(41190, '127.0.0.1')
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => { service.stop(); server.close() })
}
