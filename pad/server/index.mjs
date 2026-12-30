import { lab, launchCheck } from '../../server/lab.mjs'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { Fault } from '../../server/common.mjs'
import { staticFiles } from '../../server/static.mjs'
import { pad, error } from './pad.mjs'

export { pad }
export function start(env=process.env,deps={}) {
  const port = Number(env.PORT || 41250)
  if (!Number.isInteger(port) || port<41250 || port>41259) throw Error('PORT must be between 41250 and 41259.')
  return servePad({...env,PORT:port},deps,{draft:false,pool:null,pad:true})
}

export function servePad(env,deps,site) {
  const port=env.PORT
  const api = pad(env,deps)
  const check=launchCheck(env,api)
  const serveLab=lab(env,{api,check})
  const files = staticFiles(undefined,{...site,get ca(){ return api.ca }},api.origins)
  const server = createServer((req,res)=>{
    res.setHeader('Content-Security-Policy',files.csp)
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    async function handle() {
      let url,path
      try { url=new URL(req.url,'http://localhost'); path=decodeURIComponent(url.pathname) }
      catch { throw new Fault('INVALID_INPUT','The URL is invalid.') }
      if (await serveLab(req,res,url)) return
      if (site.hotCA!==undefined && !deps.rpc && !deps.machines) {
        if (url.pathname==='/api/machines' && url.searchParams.get('purpose')==='launch' && req.method==='GET') {
          const {items}=await check()
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'})
          res.end(JSON.stringify({items}));return
        }
        if (url.pathname==='/api/launch/prepare' && !(await check()).ready)
          throw new Fault('UNAVAILABLE','Sealed issuance is unavailable.',503)
      }
      if (await api.route(req,res,url)) return
      if (!['GET','HEAD'].includes(req.method)) throw new Fault('METHOD','This method is not supported.',405)
      if (!files.serve(req,res,path)) throw new Fault('NOT_FOUND','The requested resource does not exist.',404)
    }
    handle().catch(e=>error(res,e))
  })
  server.listen(port,env.HOST || '127.0.0.1')
  async function stop() {
    const closed = new Promise(done=>server.close(done))
    server.closeAllConnections()
    await Promise.all([api.stop(),closed])
  }
  return { server,stop,info:api.info }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const app=start()
  app.server.once('listening',()=>console.log('Selora Pad listening on port',app.server.address().port))
  for (const s of ['SIGTERM','SIGINT']) process.once(s,()=>app.stop())
}
