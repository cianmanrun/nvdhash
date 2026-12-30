import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { registerHooks } from 'node:module'
import { run as production } from './phala.mjs'
import { renderPhala, createCompose } from './compose-hash.mjs'
import { base58 } from '../client/wire.js'

const hex=n=>randomBytes(n).toString('hex')
const digest=(alg,...parts)=>parts.reduce((h,p)=>h.update(p),createHash(alg)).digest()
const sha=b=>digest('sha256',b).toString('hex')
const root=generateKeyPairSync('ed25519'), spki=root.publicKey.export({format:'pem',type:'spki'})
const pub=randomBytes(32), machine=base58(pub), box=hex(32), fake=hex(30), token=hex(36)
const instance=hex(20), app=hex(20), boot=randomBytes(336), name='selora-cpu-1', id='cvm_0123abcd'
boot[48]=0
const address='https://'+app+'-41240.dstack-pha-test.phala.network', repo='seloradark.com/selora-machine'
const raw=readFileSync(new URL('./fixtures/app-compose-selora-cpu-1.v2.json',import.meta.url),'utf8'), compose=sha(raw)
const previous=readFileSync(new URL('./fixtures/prepare-returned-compose.json',import.meta.url))
const yaml=renderPhala(repo,16)
const cvm={id,name,instance_id:instance,app_id:app,compose_hash:compose,status:'running',kms_type:'phala',
  enabled_ssh_access:false,os:{is_dev:false},resource:{gpus:0,instance_type:'tdx.xlarge',disk_in_gb:40},
  endpoints:[{app:address}],logs:{url:fake},token}
const verifyArgs=['--id',id,'--address',address,'--compose',compose,'--app',app,'--boot',sha(boot)]
const commands={whoami:[],sizes:[],create:['--repo',repo,'--name',name,'--os','dstack-0.6.9','--node','test','--out','test.json'],
  update:['--repo',repo,'--name',name,'--id',id,'--app',app,'--from','old.json','--out','test.json'],
  status:['--id',id],attest:verifyArgs,policy:[...verifyArgs,'--key',machine],stop:['--id',id,'--name',name],delete:['--id',id,'--name',name]}

// 仅此进程、仅正向样本以随机测试根代替硬件根。nonce、双公钥、启动值、事件重放仍走真实 verify.js。
const hook=registerHooks({resolve(spec,ctx,next) {
  if (spec==='../client/verify.js' && ctx.parentURL.endsWith('phala.mjs?local'))
    return {shortCircuit:true,url:new URL('../client/verify.js?local',import.meta.url).href}
  if (spec==='./cpu.js' && ctx.parentURL.endsWith('verify.js?local')) {
    const code="import {verify} from 'node:crypto'; export function tdx(q){if(!verify(null,q.slice(0,632),"+
      JSON.stringify(spki)+",q.slice(632))) throw Error('Invalid test signature.')}"
    return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(code)}
  }
  return next(spec,ctx)
}})
const {run}=await import('./phala.mjs?local')
hook.deregister()

function proof(nonce,mode) {
  const events=[['app-id',app],['instance-id',instance],['compose-hash',compose],['system-ready','']]
  const event_log=events.map(([event,event_payload])=>({imr:3,event_type:0x08000001,event,event_payload,version:2}))
  let reg=Buffer.alloc(48)
  for (const {event:name,event_payload:payload,event_type:type} of event_log)
    reg=digest('sha384',reg,digest('sha384',JSON.stringify({name,payload,type})))
  const binding=digest('sha512','selora/machine/attest/v1\0',pub,Buffer.from(box+nonce,'hex'))
  const bytes=Buffer.concat([Buffer.alloc(184),boot,reg,binding])
  const quote=Buffer.concat([bytes,sign(null,bytes,root.privateKey)])
  if (mode==='signature') quote[632]^=1
  if (mode==='events') event_log[2].event_payload=hex(32)
  return {machine,box,request_nonce:nonce,report_data:binding.toString('hex'),intel_quote:quote.toString('hex'),
    event_log,simulator:mode==='simulator',is_valid:true}
}

test('Phala commands against a loopback-only API',async t=>{
  let mode='', command, saved, preparedApp, confirms=0, reads=0, calls=[], errors=[]
  const server=createServer(async(req,res)=>{
    try {
      const url=new URL(req.url,'http://127.0.0.1'), path=url.pathname.replace(/^\/api\/v1/,'')
      const keyed=req.url.startsWith('/api/v1/') && path!=='/instance-types'
      assert.equal(req.headers['x-api-key'],keyed ? fake : undefined)
      if (req.url.startsWith('/api/v1/')) assert.equal(req.headers['x-phala-version'],'2026-12-25')
      const key=req.method+' '+path
      calls.push(key)
      const send=obj=>res.end(JSON.stringify(obj))
      if (mode==='redirect') {res.writeHead(307,{Location:'/reject'});return res.end()}
      if (mode==='401') {res.statusCode=401;return send({error:fake+token})}
      if (key==='GET /auth/me') return send({workspace:{slug:'test'},user:{username:mode==='echo'?fake:'user',email:fake}})
      if (key==='GET /billing/balance') return send({balance_status:'unavailable',balance:null,balance_mode:'standard',currency:'USD',token})
      if (key==='GET /instance-types') return send({result:[{items:[{id:'tdx.xlarge',hourly_rate:'0.464',requires_gpu:false},{requires_gpu:true}]}]})
      if (key==='GET /teepods/available') return send({nodes:[{node:'test'}]})
      if (key==='POST /cvms') {
        let bytes=''
        for await (const b of req) bytes+=b
        const body=JSON.parse(bytes)
        if (body.compose_file) {
          assert.deepEqual(body.compose_file,createCompose(yaml,name))
          assert.equal('tproxy_enabled' in body.compose_file,false)
          assert.equal(body.disk_size,40)
          assert.equal(body.instance_type,'tdx.xlarge')
          assert.deepEqual(body.ssh_key_ids,[])
          assert.equal(body.enabled_guest_agent_access,false)
          preparedApp=hex(20)
          return send({token,app_id:'0x'+preparedApp,instance_type:body.instance_type,os_image_version:'0.6.9',requires_gpu:false,compose_file:mode==='bytes'?raw+'\n':raw,
            compose_hash:mode==='hash'?hex(32):compose})
        }
        assert.deepEqual(body,{token})
        if (mode==='uncertain') {res.statusCode=500;return send({error:token})}
        return send({...cvm,app_id:mode==='app'?app:preparedApp})
      }
      if (key==='GET /cvms/'+id) {
        if (command!=='update') return send({...cvm,status:mode==='stopped'?'stopped':'running'})
        return send({...cvm,compose_hash:mode==='stale' || mode==='noop' || (mode==='race' && calls.length>1)?compose:sha(previous),
          status:mode==='stopped'?'stopped':'running',in_progress:mode==='busy',app_id:mode==='target'?hex(20):app})
      }
      if (key==='POST /cvms/'+id+'/compose_file/provision') {
        let bytes=''
        for await (const b of req) bytes+=b
        assert.equal(bytes,raw)
        return send({app_id:mode==='app'?hex(20):app,compose_hash:mode==='hash'?hex(32):'0x'+compose,
          compose_unchanged:mode==='unchanged',compose_file:mode==='bytes'?raw+'\n':undefined})
      }
      if (key==='PATCH /cvms/'+id+'/compose_file') {
        let bytes=''
        for await (const b of req) bytes+=b
        assert.deepEqual(JSON.parse(bytes),{compose_hash:compose})
        if (mode==='uncertain') {res.statusCode=500;return send({error:token})}
        if (mode==='bad-receipt') return send({app_id:hex(20)})
        res.statusCode=202
        return res.end()
      }
      if (key==='GET /cvms/'+id+'/compose_file') {
        assert.equal(url.search,'?raw=true')
        return res.end(mode==='bytes'?raw+'\n':raw)
      }
      if (key==='POST /cvms/'+id+'/shutdown') return send({status:'shutting_down',token})
      if (key==='DELETE /cvms/'+id) {res.statusCode=204;return res.end()}
      if (key==='GET /attestation') return send(proof(url.searchParams.get('nonce'),mode))
      if (key==='GET /status') return send({machine:mode==='key'?base58(randomBytes(32)):machine,device:'cpu'})
      throw Error('Unexpected route.')
    } catch (e) {errors.push(e);res.statusCode=500;res.end()}
  })
  server.listen(41249,'127.0.0.1')
  await once(server,'listening')
  const original=globalThis.fetch
  t.after(()=>{globalThis.fetch=original;server.close();server.closeAllConnections()})
  globalThis.fetch=(input,options)=>{
    const u=new URL(input)
    assert.ok([address,'https://cloud-api.phala.com'].includes(u.origin))
    assert.equal(options.redirect,'error')
    return original('http://127.0.0.1:41249'+u.pathname+u.search,options)
  }
  const clean=v=>assert.ok(!JSON.stringify(v).includes(fake) && !JSON.stringify(v).includes(token))
  const io={tty:true,read(path) {
    if (path==='test.json') return mode==='replace'?Buffer.from('changed'):saved
    if (path==='old.json') return mode==='noop'?Buffer.from(raw):previous
    reads++
    assert.match(path,/phala\.env$/)
    if (mode==='duplicate') return 'PHALA_CLOUD_API_KEY='+fake+'\nPHALA_API_KEY='+fake
    return (mode==='legacy'?'PHALA_API_KEY=':'\ufeffPHALA_CLOUD_API_KEY=')+fake+'\r\n'
  },save(path,b,opts) {
    assert.equal(path,'test.json')
    assert.equal(opts.flag,'wx')
    assert.equal(opts.mode,0o600)
    saved=b
  },confirm(review) {
    clean(review)
    confirms++
    return mode==='cancel' ? '' : sha(saved)
  }}
  async function live(cmd,state='',fn=run,args=commands[cmd]) {
    command=cmd
    mode=state
    calls=[]
    const opts=['create','update','stop','delete'].includes(cmd)?['--live','--yes']:['--live']
    try {
      const result=await fn([cmd,...args,...opts],io)
      clean(result)
      return result
    } catch (e) { clean(e.message);throw e }
  }
  for (const [cmd,args] of Object.entries(commands)) await t.test(cmd+' dry run',async()=>{
    const plan=await production([cmd,...args],io)
    assert.deepEqual(plan,await production([cmd,...args,'--dry-run'],io))
    assert.ok(plan.dryRun && plan.requests.length)
    assert.equal(reads+calls.length,0)
    clean(plan)
  })
  await t.test('invalid writes and hostile arguments cannot issue requests',async()=>{
    for (const cmd of ['create','update','stop','delete']) {
      for (const switches of [['--yes'],['--live'],['--live','--dry-run','--yes'],['--live','--yes','--yes']])
        await assert.rejects(run([cmd,...commands[cmd],...switches],io))
    }
    for (const args of [['whoami','--api-key',fake],['status','--id','cvm_../x'],['attest',...verifyArgs,'--simulator'],
      ['attest',...verifyArgs.map(s=>s===address?s+'.evil.example':s)],['policy',...verifyArgs],['status','--id',id,'--force']])
      await assert.rejects(run([...args,'--live'],io))
    await assert.rejects(run(['create',...commands.create,'--live','--yes'],{...io,tty:false}))
    await assert.rejects(run(['update',...commands.update,'--live','--yes'],{...io,tty:false}))
    assert.equal(reads+calls.length,0)
  })
  await t.test('whoami, no fallback to zero, no secret echo or redirects',async()=>{
    assert.equal((await live('whoami')).balance,null)
    assert.equal((await live('whoami','legacy')).workspace,'test')
    await assert.rejects(live('whoami','duplicate'))
    assert.equal(calls.length,0)
    for (const state of ['401','echo','redirect']) await assert.rejects(live('whoami',state))
  })
  await t.test('sizes and status expose selected fields',async()=>{
    assert.deepEqual((await live('sizes')).cpu,[{id:'tdx.xlarge',hourly_rate:'0.464'}])
    assert.deepEqual((await live('status')).endpoints,[address])
  })
  await t.test('prepare, confirm saved bytes, single commit, no automatic retry',async()=>{
    for (const state of ['bytes','hash','cancel','replace']) {
      await assert.rejects(live('create',state))
      assert.deepEqual(calls,['POST /cvms'])
    }
    assert.equal(confirms,2)
    const first=await live('create')
    assert.equal(first.estimatedUSDPerHour,0.46956)
    assert.equal(first.appId,preparedApp)
    assert.notEqual((await live('create')).appId,first.appId)
    assert.deepEqual(calls,['POST /cvms','POST /cvms'])
    await assert.rejects(live('create','uncertain'),/may have been processed/)
    assert.equal(calls.length,2)
    await assert.rejects(live('create','app'),/may have been processed/)
  })
  await t.test('update rejects an unexpected app, old digest, busy CVM or stale approval',async()=>{
    for (const state of ['target','stale','busy','stopped','app','hash','unchanged','bytes','cancel','replace','race']) {
      await assert.rejects(live('update',state))
      assert(!calls.some(s=>s.startsWith('PATCH')))
    }
    assert.equal((await live('update','noop')).unchanged,true)
    assert.deepEqual(calls,['GET /cvms/'+id])
  })
  await t.test('update sends the complete v2, rechecks identity and patches exactly once',async()=>{
    const result=await live('update')
    assert.equal(result.composeHash,compose)
    assert.equal(result.scriptVersion,'v1.0.0')
    assert.equal(result.verificationRequired,true)
    assert.equal(saved.toString(),raw)
    const path='/cvms/'+id
    assert.deepEqual(calls,['GET '+path,'POST '+path+'/compose_file/provision','GET '+path,'PATCH '+path+'/compose_file'])
    for (const state of ['uncertain','bad-receipt']) {
      await assert.rejects(live('update',state),/may have been processed/)
      assert.equal(calls.filter(s=>s.startsWith('PATCH')).length,1)
    }
  })
  await t.test('production rejects synthetic evidence, even if is_valid=true',async()=>{
    for (const cmd of ['attest','policy']) {
      await assert.rejects(live(cmd,'',production))
      assert.equal(calls.at(-1),'GET /attestation')
    }
  })
  await t.test('attest and policy with a local test issuer, fresh challenges, public key pin',async()=>{
    assert.equal((await live('attest')).box,box)
    await live('attest','',run,[...verifyArgs,'--out','test.json'])
    const {evidence}=JSON.parse(saved)
    assert.equal(evidence.length,2)
    assert.notEqual(evidence[0].request_nonce,evidence[1].request_nonce)
    assert.deepEqual(await live('policy'),[{publicKey:machine,address,composeHash:compose,appId:app,bootHash:sha(boot),mint:null}])
    assert.equal(calls.filter(s=>s==='GET /attestation').length,2)
    for (const state of ['signature','simulator','events','bytes','key']) await assert.rejects(live('policy',state))
    await assert.rejects(live('policy','',run,[...verifyArgs,'--key',base58(randomBytes(32))]))
    await assert.rejects(live('attest','',run,[...verifyArgs.slice(0,-1),hex(32)]))
  })
  await t.test('stop checks name and running state, delete requires stopped state',async()=>{
    await assert.rejects(live('stop','',run,['--id',id,'--name','other']))
    assert.equal(calls.length,1)
    assert.equal((await live('stop')).status,'shutting_down')
    await assert.rejects(live('delete'))
    assert.equal(calls.length,1)
    assert.equal((await live('delete','stopped')).deletionInitiated,true)
  })
  assert.deepEqual(errors,[])
})
