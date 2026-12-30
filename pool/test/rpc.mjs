import {randomBytes} from 'node:crypto'
import {toHex} from 'viem'
export const addr=()=>toHex(randomBytes(20))
export const curve='0x57350aac04dcbfda0adcce69808232d138f57bd4',wrapped='0xe538905cf8410324e03a5a23c1c177a474d59b2b'
export const tokens=['0x18aa7fa6fbaee0307bd94604633707733967f204','0xe047241d241b318e95d4db9e74a077bf2b23f204','0xd1e809ba2420d1122a006e1816434e148019f204','0x1ec639bd0da5b45b63f2939fc9b9bf3c36aa98bb']
export async function rpc(tx,overrides,block='latest',method='eth_call'){
  if(!['eth_call','eth_estimateGas'].includes(method)||!Object.keys(overrides).length)throw Error(method)
  const body=JSON.stringify({jsonrpc:'2.0',id:1,method,params:[tx,block,overrides]})
  const res=await fetch('https://rpc.xlayer.tech',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(60000)})
  if(!res.ok)throw Error('HTTP '+res.status)
  const {result,error}=await res.json()
  if(error)throw Error(error.message.slice(0,200)+' '+String(error.data).slice(0,150))
  return result
}
