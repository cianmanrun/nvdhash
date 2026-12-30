import { createRequire } from 'node:module'
import { Fault,coalesce } from '../../server/common.mjs'
import { pools } from './pools.mjs'
import { settingsFor } from './terms.mjs'

const require = createRequire(new URL('../launch/package.json',import.meta.url))
const unavailable = () => new Fault('LAUNCH_UNAVAILABLE','The launch service is unavailable.',503)
const wire = result => {
  const { getBase64EncodedWireTransaction } = require('@solana/kit')
  return { ...result,transactions:result.transactions.map(tx=>getBase64EncodedWireTransaction(tx)) }
}
export function launchChain({config,rpc,machines,db,connected}) {
  // 同一尺寸的免租额可以共用。优先费由 RPC 单独短缓存，不复用上一轮完整估价。
  const rent=coalesce()
  const quoteRpc=(method,args)=>method==='getMinimumBalanceForRentExemption'
    ?rent(String(args[0]),()=>rpc(method,args),60000):rpc(method,args)
  const options = () => ({rpc,settings:config,machines:machines()})
  function configured() {
    if (!connected || !config.platformWallet) throw unavailable()
  }
  return {
    ...pools({config,rpc}),
    async migrationMint(pool,address) {
      const dbc=require('@meteora-ag/dynamic-bonding-curve-sdk')
      const {value}=await rpc('getAccountInfo',[pool,{commitment:'confirmed',encoding:'base64'}])
      if(!value) throw unavailable()
      if(value.owner!==config.dbcProgram || value.data[1]!=='base64') return
      const data=Buffer.from(value.data[0],'base64')
      if(!data.subarray(0,8).equals(dbc.VIRTUAL_POOL_DISCRIMINATOR)) return
      const {poolState:s}=dbc.getVirtualPoolDecoder().decode(data)
      if(s.config===address && await dbc.deriveDbcPoolAddress(config.quote,s.baseMint,address)===pool) return s.baseMint
    },
    async prepare(input,mintKey,settings=config) {
      configured()
      const {prepare}=await import('../launch/launch.mjs')
      try {
        const result=await prepare(input,{...options(),mintKey,settings})
        const expected=input.expectedFees
        if(expected!==undefined && (expected?.network!==result.networkLamports || expected?.prepay!==result.prepayLamports))
          throw new Fault('COST_CHANGED','The launch fees changed. Review the updated estimate before signing.',409)
        return wire(result)
      }
      catch(e) { if(e instanceof RangeError) throw new Fault('INVALID_INPUT','The launch parameters exceed the supported transaction limits.'); throw e }
    },
    async estimate(params,initialBuySol,creator,fileBytes,commitment) {
      const {estimate}=await import('../launch/launch.mjs')
      try { return await estimate(params,{settings:config,rpc:connected?quoteRpc:undefined,initialBuySol,creator,fileBytes,commitment}) }
      catch(e) { if(e instanceof RangeError) throw new Fault('INVALID_INPUT','The launch parameters exceed the supported limits.'); throw e }
    },
    async versionMemo(card,mint) {
      configured()
      const {versionMemo}=await import('../launch/launch.mjs')
      const signature=db.prepare("SELECT tx FROM events WHERE kind='launch' AND mint=? ORDER BY slot LIMIT 1").get(mint)?.tx
      return wire(await versionMemo(card,{...options(),settings:settingsFor(db,config,mint),mint,signature}))
    },
    async creatorFees(mint,model) {
      configured()
      const {creatorFees}=await import('../launch/fees.mjs'), {asRpc}=await import('../launch/common.mjs')
      const migration=db.prepare("SELECT data FROM events WHERE mint=? AND kind='migration' ORDER BY slot DESC,id DESC LIMIT 1").get(mint)
      const r=await creatorFees(mint,{...options(),rpc:asRpc(rpc),pool:model.dbc,config:model.config,positions:migration && JSON.parse(migration.data).positions})
      if (r.owner!==model.creator) throw unavailable()
      return { lamports:String(r.quote),sol:String(Number(r.quote)/1e9),baseUnits:String(r.base),positions:r.positions,dbc:r.dbc,migration:r.migration,damm:{base:r.damm.base,quote:r.damm.quote} }
    },
    async verify(mint,rpc,{transaction,settings=config}) {
      const {verify}=await import('../launch/launch.mjs')
      return verify(mint,rpc,{...options(),transaction,settings})
    },
    async events(x) {
      const {events}=await import('../launch/events.mjs')
      // 有些节点不提供 getProgramAccounts。平台收款地址也是 create_config 的只读账户。
      if (x.transaction.message.accountKeys.includes(config.platformWallet)) {
        const {unpack,prefix}=await import('../launch/common.mjs')
        const {CREATE_CONFIG_DISCRIMINATOR:tag}=require('@meteora-ag/dynamic-bonding-curve-sdk')
        for (const ix of unpack(x)?.outer ?? []) if (ix.program===config.dbcProgram && prefix(ix.data,tag) &&
            ix.keys[1]===config.platformWallet && ix.keys[2]===config.platformWallet && ix.keys[3]===config.quote)
          db.prepare('INSERT OR IGNORE INTO configs VALUES(?)').run(ix.keys[0])
      }
      return events(x,options())
    }
  }
}
