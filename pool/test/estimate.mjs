import {readFileSync} from 'node:fs'
import {keccak256,toHex,concatHex} from 'viem'
import {merkle,compress} from '../client/hash.mjs'
import {rpc} from './rpc.mjs'
import {pool,verifier,c,batch} from './common.mjs'
const {layout:l}=JSON.parse(readFileSync('.tmp/build.json'))
const slot=x=>toHex(BigInt(x),{size:32})
const mapping=(key,base)=>keccak256(concatHex([slot(key),slot(base)]))

// 单独估算只覆盖模拟池的已知前态，保留真实曲线、交易对及代币的原始存储。
export async function standalone(block,runtime,data,leaves,balance,initial){
  const root=merkle(leaves).root
  const stateDiff={...initial,
    [slot(l.count)]:slot(leaves.length),[slot(l.currentRoot)]:root,
    [mapping(root,l.roots)]:slot(1),[mapping(root,mapping(0,l.inTree))]:slot(1)
  }
  const frontier=[]
  leaves.forEach((leaf,index)=>{
    let j=0
    while(index&1){
      leaf=compress(frontier[j++],leaf)
      index>>=1
    }
    frontier[j]=leaf
  })
  frontier.forEach((v,i)=>stateDiff[slot(BigInt(l.frontier)+BigInt(i))]=v)
  const overrides={[pool]:{code:runtime,stateDiff,balance:toHex(balance)},[verifier]:{code:c.Verify.code}}
  return Number(await rpc({to:pool,from:batch,data},overrides,block,'eth_estimateGas'))
}
