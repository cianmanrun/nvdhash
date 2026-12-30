// 界面和 3D 场景之间只用这一个口子说话，两边互不 import
// 界面发：'verify:start' {id}   'verify:done' {id, ok}   'check:start' {address}   'check:done' {verdict:'match'|'mismatch'|'unverified'}   'launch:draft' {name, symbol, clear}   'sheet' {open}
// 数据层发：'receipt' {id, tool, time}（来了一条新的）   'status' {block, calls, receipts}
// 场景发：'chapter' {index, id}
const L = new Map()
export const on = (k, f) => { if (!L.has(k)) L.set(k, new Set()); L.get(k).add(f); return () => L.get(k).delete(f) }
export const emit = (k, v = {}) => { for (const f of L.get(k) || []) { try { f(v) } catch (e) { console.error(e) } } }
