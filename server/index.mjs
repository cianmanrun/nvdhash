import { pathToFileURL } from 'node:url'
import { isMint } from './common.mjs'
import { servePad } from '../pad/server/index.mjs'
import defaults from '../pad/config.json' with {type:'json'}
import { publicFees } from '../pad/launch/public-fees.mjs'

export function start(env=process.env,deps={}) {
  const port=Number(env.PORT || 41112)
  if (!Number.isInteger(port) || port<1 || port>65535) throw Error('Invalid PORT')
  const platform=env.PLATFORM_WALLET || env.PLATFORM || deps.config?.platformWallet || defaults.platformWallet
  if (env.CA && !isMint(env.CA)) throw Error('Invalid CA')
  if (platform && !isMint(platform)) throw Error('Invalid PLATFORM_WALLET')
  if (env.KIT && !/^https:\/\/[\w./-]+$/.test(env.KIT)) throw Error('Invalid KIT')
  const walletMigration=env.MIGRATION_MODE==='wallet'
  if(walletMigration && env.MIGRATION_PAYER_FILE) throw Error('Select one migration payer mode')
  const site={ draft:false,walletMigration,x:env.PARAMIS_X_HANDLE && /^\w{1,15}$/.test(env.PARAMIS_X_HANDLE) ? 'https://x.com/'+env.PARAMIS_X_HANDLE : 'https://x.com/Paramistoken',lab:'',liveCA:!!(env.OFFICIAL_VERIFY_KEY && !env.CA),hotCA:!env.CA,platform,kit:env.KIT || null,
    fee:publicFees({...defaults.fee,...deps.config?.fee}),audit:/^(1|true)$/i.test(env.AUDITED || '') }
  // 缺配置时不展示旧数据库里的行情，也不覆写机器映射。
  const offline=!(env.RPC_URL || deps.rpc) || !platform
  const official = env.CA ? { mint:env.CA, name:'Paramis', symbol:env.OFFICIAL_SYMBOL || 'PARAMIS', venue:'pump.fun' } : null
  // Delist the launch probe by mint, preserving its ledger and creator records.
  const hidden = [...new Set([...(deps.config?.hidden ?? []), '2Fxmo7kgKtPWUpQkxLxTgPjtbfPXyDKFV1VNy54zzCEY'])]
  const config={ ...deps.config, official, hidden, genesis:null }
  if(env.TENSUM_CPU==='tdx.large'){
    config.machine={...defaults.machine,first:'tdx.large',sizes:{...defaults.machine.sizes,'tdx.large':0.23756}}
  }
  return servePad({...env,PORT:port,PLATFORM_WALLET:platform,PUBLIC_ORIGIN:env.PUBLIC_ORIGIN || env.SITE_ORIGIN},{...deps,offline,config},site)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const app=start()
  app.server.once('listening',()=>console.log('Paramis listening on port',app.server.address().port))
  for (const s of ['SIGTERM','SIGINT']) process.once(s,()=>app.stop())
}
