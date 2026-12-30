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
  const site={ draft:false,x:'https://x.com/OnSelora',platform,kit:env.KIT || null,
    fee:publicFees({...defaults.fee,...deps.config?.fee}),audit:/^(1|true)$/i.test(env.AUDITED || '') }
  // 缺配置时不展示旧数据库里的行情，也不覆写机器映射。
  const offline=!(env.RPC_URL || deps.rpc) || !platform
  return servePad({...env,PORT:port,PLATFORM_WALLET:platform,PUBLIC_ORIGIN:env.PUBLIC_ORIGIN || env.SITE_ORIGIN},{...deps,offline},site)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const app=start()
  app.server.once('listening',()=>console.log('Selora listening on port',app.server.address().port))
  for (const s of ['SIGTERM','SIGINT']) process.once(s,()=>app.stop())
}
