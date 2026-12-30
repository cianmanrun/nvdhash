export function hex(x) {
  if (typeof x === 'string') {
    const h = x.replace(/^0x/, '').toLowerCase()
    if (/^(?:[a-f0-9]{2})*$/.test(h)) return h
  }
  if (!(x instanceof Uint8Array)) throw Error()
  return Array.from(x, b => b.toString(16).padStart(2, '0')).join('')
}
const check = v => { if (!v) throw Error() }
const hash = x => { const h = hex(x); check(h.length === 64); return h }
const stamp = r => ({ time: new Date(r[2] * 1000).toISOString(), tx: r[3] })
const position = n => n.tree + '/' + n.index
export const units = (n, a) => Number(n) / 10 ** a.decimals
export const symbol = a => a.id === 1 ? 'sol' : a.mint

// 请求只带公共游标。先找出历史上属于自己的叶子，再处理 Spent，才能从词组重建成交历史。
export async function scan(client, { seed, rows, trees, assets }) {
  const leaves = {}, events = [], last = [], seen = new Map(), used = new Set(), inserted = new Map()
  for (const t of trees) {
    check(Number.isInteger(t.treeId) && t.treeId >= 0 && !leaves[t.treeId])
    check(Number.isInteger(t.count) && Number.isInteger(t.inserted) && t.inserted >= 0 && t.inserted <= t.count && t.count <= 2 ** 20)
    leaves[t.treeId] = []
  }
  check(trees.length && trees.every((_, i) => leaves[i]))
  for (const r of rows) {
    if (r[0] === 1) {
      const [, , , , tree, index, leaf, asset, unlockDay, amount, memo] = r
      check(leaves[tree]?.length === index && Number.isInteger(index))
      leaves[tree].push('0x' + hash(leaf))
      const args = { tree, index, leaf, asset, unlockDay, amount: BigInt(amount), memo }
      events.push({ eventName: 'Note', args })
      seen.set(position(args), r)
      last.push({ i: index, c: leaf, ...stamp(r) })
    } else if (r[0] === 2) {
      for (const x of r.slice(4, 6)) { check(!used.has(hash(x))); used.add(x) }
    } else if (r[0] === 4) {
      check(r[5] <= leaves[r[4]]?.length && r[5] >= (inserted.get(r[4])?.[5] ?? 0))
      inserted.set(r[4], r)
    }
  }
  for (const t of trees) {
    const list = leaves[t.treeId], tip = inserted.get(t.treeId)
    check(list.length === t.count && (!tip || (tip[5] === t.inserted && tip[6] === t.root)))
    list.length = t.inserted
    const tree = await client.merkle(list)
    check(hash(tree.root) === hash(t.root))
  }
  const result = await client.recover(seed, events)
  const all = (result.notes ?? result).filter(n => BigInt(n.amount) > 0n).map(n => {
    const r = seen.get(position(n))
    check(r && hash(n.leaf ?? r[6]) === r[6] && Number(n.asset) === r[7] && Number(n.unlockDay ?? 0) === r[8])
    return { ...n, amount: BigInt(n.amount), nf: '0x' + hash(n.nf ?? n.nullifier) }
  })
  const mine = new Set(all.map(n => hex(n.nf))), owned = new Set(all.map(position))
  check(owned.size === all.length && mine.size === all.length)
  const spent = new Map(), fills = new Set(), refunds = new Set(), meters = new Map(), other = new Set()
  for (const r of rows) {
    if (r[0] === 2) {
      const nf = r.slice(4, 6).find(x => mine.has(x))
      if (nf) spent.set(r[3], nf)
    }
    if (r[0] === 3) fills.add(r[3])
    if (r[0] === 6) refunds.add(r[3])
    if ([3, 5, 6].includes(r[0])) other.add(r[3])
  }
  const done = [], act = [], asset = id => assets.find(a => a.id === id)
  for (const r of rows) {
    const tx = r[3], nf = spent.get(tx), at = stamp(r)
    if (r[0] === 1 && !nf && !fills.has(tx) && !refunds.has(tx) && owned.has(r[4] + '/' + r[5])) {
      const a = asset(r[7]), amount = units(r[9], a)
      act.push({ kind: r[8] ? 'lock' : 'deposit', token: a.id === 1 ? null : a.mint, amount, sol: a.id === 1 ? amount : null, ...at })
    }
    if (r[0] === 3 && nf) {
      const buy = r[4] === 1, side = buy ? 'buy' : 'sell', token = asset(buy ? r[5] : r[4]).mint
      const paid = units(r[6], asset(r[4])), got = units(r[11], asset(r[5]))
      done.push({ side, token, paid, got, nf, ...at })
      act.push({ kind: side, token, sol: buy ? paid : got, ...at })
    }
    if (r[0] === 5 && nf) {
      const [, , , , root, count, unit, payee, expiresAt] = r, lamports = String(BigInt(count) * BigInt(unit))
      meters.set(root, { root, units: count, unit, payee, expiresAt, lamports, ...at })
      act.push({ kind: 'meter', sol: Number(lamports) / 1e9, ...at })
    }
    if (r[0] === 6 && meters.delete(r[4])) act.push({ kind: 'refund', sol: Number(r[7]) / 1e9, ...at })
    // exit 先付收款人再付代发费；trade 与 meter 的付款不能记成用户取款。
    if (r[0] === 8 && nf && !other.has(tx)) {
      other.add(tx)
      const a = asset(r[4]), amount = units(r[6], a)
      act.push({ kind: 'withdraw', token: a.id === 1 ? null : a.mint, sol: a.id === 1 ? amount : null,
        amount, to: r[5].slice(0, 4) + '…' + r[5].slice(-4), ...at })
    }
  }
  const notes = all.filter(n => !used.has(hex(n.nf))), pending = notes.filter(n => n.index >= leaves[n.tree].length)
  return { leaves, notes: notes.filter(n => n.index < leaves[n.tree].length), pending, used, meters: [...meters.values()],
    done: done.reverse(), act: act.reverse(), last: last.slice(-10).reverse() }
}
