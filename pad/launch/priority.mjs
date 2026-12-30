export const BUDGET='ComputeBudget111111111111111111111111111111'
// LiteSVM 运行峰值另留余量，覆盖首次创建 ATA、末单、两仓迁移和合并领取。
export const units=Object.freeze({setup:80000,launch:300000,initial:360000,swap:110000,
  migration:350000,claim:135000,version:160000,payment:65000})
const floor=1000, ceiling=100000
const integer=n=>typeof n==='bigint' || Number.isSafeInteger(n)
function pricesForSlots(rows) {
  const recent=new Map()
  if(Array.isArray(rows)) for(const r of rows) {
    const slot=r?.slot, fee=r?.prioritizationFee
    if(integer(slot) && slot>=0 && Number.isSafeInteger(Number(slot)) && integer(fee) && fee>=0)
      recent.set(Number(slot),Math.min(2*ceiling,Number(fee)))
  }
  return [...recent.keys()].sort((a,b)=>b-a).slice(0,30).map(i=>recent.get(i)).sort((a,b)=>a-b)
}
export function medianPrice(rows) {
  const prices=pricesForSlots(rows)
  if (!prices.length) return floor
  const mid=prices.length>>1
  const value=prices.length%2 ? prices[mid] : Math.ceil((prices[mid-1]+prices[mid])/2)
  return Math.min(ceiling,Math.max(floor,value))
}

async function sample(rpc) {
  if (!rpc) return
  let timer
  try {
    return await Promise.race([rpc.getRecentPrioritizationFees().send(),
      new Promise(resolve=>{timer=setTimeout(resolve,2000)})])
  } catch { return [] } finally { clearTimeout(timer) }
}
export const unitPrice=async rpc=>medianPrice(await sample(rpc))
// 发行用最近 30 个不同槽位的 P75。保留历史消息的验价范围，老记录仍可恢复。
export async function launchPrice(rpc) {
  const prices=pricesForSlots(await sample(rpc))
  return Math.min(ceiling,Math.max(20000,prices[Math.ceil(prices.length*0.75)-1]??0))
}
export const priorityFee=(kind,price)=>Math.ceil(units[kind]*price/1e6)
export function budget(kind,price) {
  if(!Object.hasOwn(units,kind) || !Number.isSafeInteger(price) || price<floor || price>ceiling)
    throw RangeError('The transaction priority fee is invalid.')
  const limit=new Uint8Array(5), cost=new Uint8Array(9)
  limit[0]=2
  cost[0]=3
  new DataView(limit.buffer).setUint32(1,units[kind],true)
  new DataView(cost.buffer).setBigUint64(1,BigInt(price),true)
  return [limit,cost].map(data=>({programAddress:BUDGET,data}))
}

// 钱包和转发端共用严格的顺序、长度、空账户和上限检查。旧版恢复消息没有预算指令。
export function readBudget(msg) {
  const list=msg.instructions.filter(ix=>msg.staticAccounts[ix.programAddressIndex]===BUDGET)
  if(!list.length) return null
  const [a,b]=list
  if(list.length===2 && a===msg.instructions[0] && b===msg.instructions[1] &&
      !a.accountIndices?.length && !b.accountIndices?.length && a.data?.length===5 && a.data[0]===2 &&
      b.data?.length===9 && b.data[0]===3) {
    const limit=new DataView(a.data.buffer,a.data.byteOffset).getUint32(1,true)
    const price=Number(new DataView(b.data.buffer,b.data.byteOffset).getBigUint64(1,true))
    if(Object.values(units).includes(limit) && price>=floor && price<=ceiling) return {limit,price}
  }
  throw RangeError('The transaction compute budget is invalid.')
}
