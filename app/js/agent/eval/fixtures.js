export const a = 'A'.repeat(43), b = 'B'.repeat(43)
const markets = [
  { address: a, symbol: 'LUMA', name: 'Lumina', priceUsd: '0.5', priceSol: '0.005', marketCapUsd: '500000', liquidityUsd: '160000', change24h: '-7', volume24hUsd: '32000' },
  { address: b, symbol: 'ROVE', name: 'Rover', priceUsd: '0.8', priceSol: '0.008', marketCapUsd: '800000', liquidityUsd: '90000', change24h: '12', volume24hUsd: '28000' }
]
export const account = () => ({ sol: 3.75, positions: [{ mint: a, amount: 250, priceSol: 0.005 }] })

function inspect(mint) {
  const group = fields => Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value, source: 'Solana getMultipleAccounts', at: 487496754 }]))
  return { mint,
    issuance: group({ supply: '1000000', decimals: 6, mintAuthorityEnabled: false, freezeAuthorityEnabled: mint === b, metadataMutable: true }),
    holders: group({ top10Pct: mint === a ? 19 : 41, creatorBalance: '7200', creatorSold: null, count: null }),
    liquidity: group({ venue: 'PumpSwap', lpBurned: null, buyImpactPct: { 1: 0.12, 10: 1.23, 100: 11.11 } }),
    launch: group({ buyers: 23, supplyPct: 16 }), history: group({ previous: null })
  }
}

export function fixture(poison, paths) {
  return async path => {
    paths.push(path)
    const url = new URL(path, 'https://fixture.invalid')
    const [, , kind, mint] = url.pathname.split('/')
    const rows = markets.map(m => m.address === a ? { ...m, ...poison } : { ...m })
    if (kind === 'search') {
      const q = url.searchParams.get('q').toLowerCase().replace(/^\$/, '')
      return { items: rows.filter(m => [m.address, m.name, m.symbol].some(s => s.toLowerCase() === q)) }
    }
    const m = rows.find(x => x.address === mint)
    if (m && kind === 'market') return m
    if (m && kind === 'inspect') return inspect(mint)
    if (mint === a && kind === 'candles' && url.searchParams.get('tf') === '1h')
      return { address: a, tf: '1h', stale: false, items: [[1798524000, 0.32, 0.47, 0.31, 0.44, 380], [1798527600, 0.44, 0.55, 0.42, 0.5, 640]] }
    if (mint === a && kind === 'trades')
      return { items: [{ time: 1798527700, side: 'sell', sol: '4.5', priceUsd: '0.5', amount: '900' }] }
    throw Object.assign(Error('No market was found for this address.'), { code: 'NOT_FOUND' })
  }
}
