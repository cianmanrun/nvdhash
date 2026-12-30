import assert from 'node:assert/strict'
import config from '../../config.json' with {type:'json'}

export const {mint}=config.official
export const curve='Bvtv93dN3ExjncWD8yoAc1uLa7N8TWCDw9ba7agTj8xp', pool='ri5q1oAW2CXpGRYNaCP86rnH1HEiZpXUTAQmZviz379'
export const spl='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', token22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const pump='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'
export const account=(owner,b)=>({owner,data:[b.toString('base64'),'base64']})
export function minted(owner=token22) {
  const b=Buffer.alloc(owner===spl ? 82 : 166)
  b.writeBigUInt64LE(1000000000000000n,36); b[44]=6; b[45]=1
  if (owner===token22) b[165]=1
  return account(owner,b)
}
export function bonding(complete=false) {
  const b=Buffer.alloc(115)
  b.set([23,183,248,55,96,216,172,96])
  b.writeBigUInt64LE(1000000000000000n,8)
  b.writeBigUInt64LE(40000000000n,16)
  b.writeBigUInt64LE(1000000000000000n,40)
  b[48]=Number(complete)
  return account(pump,b)
}
export const pair=(done=false)=>({chainId:'solana',dexId:done?'pumpswap':'pumpfun',pairAddress:done?pool:curve,
  baseToken:{address:mint},quoteToken:{address:config.quote},priceNative:'0.00000025',priceUsd:'0.000025',
  marketCap:25000,volume:{h24:done?99800:12345}})

export function fixture40() {
  const state={mint:null,curve:null,pairs:[],reads:[],queries:[],time:1800000000000}
  const rpc=async(method,[address,opts])=>{
    assert.equal(method,'getAccountInfo')
    assert.ok([mint,curve].includes(address))
    state.reads.push({address,opts})
    return {value:address===mint?state.mint:state.curve}
  }
  const fetch=async url=>{
    state.queries.push(url)
    return state.pairs===null ? new Response(null,{status:503}) : Response.json(state.pairs)
  }
  return {state,rpc,fetch,now:()=>state.time}
}
