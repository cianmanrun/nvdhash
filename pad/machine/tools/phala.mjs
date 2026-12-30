import { readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { createHash } from 'node:crypto'
import { attest } from '../client/verify.js'
import { unbase58 } from '../client/wire.js'
import { createCompose, platformPins, renderPhala, updateCompose, verifyCompose } from './compose-hash.mjs'

const api = 'https://cloud-api.phala.com/api/v1', version = '2026-12-25'
const envFile = process.env.PHALA_CREDENTIAL_FILE || '.cache/phala.env'
const fields = {
  whoami:[], sizes:[], create:['repo','name','os','node','memory','out'], status:['id'],
  update:['repo','name','id','app','memory','from','out'],
  attest:['id','address','compose','app','boot','key','out'], policy:['id','address','compose','app','boot','key'],
  stop:['id','name'], delete:['id','name']
}
const hash = /^[a-f0-9]{64}$/, app = /^[a-f0-9]{40}$/, cvm = /^cvm_[a-zA-Z0-9_-]{1,100}$/
const gateway = /^https:\/\/[0-9a-f]{40}-41240\.dstack-[a-z0-9-]+\.phala\.network$/
const normalize = s => typeof s === 'string' ? s.replace(/^0x/,'').toLowerCase() : ''
const sha = raw => createHash('sha256').update(raw).digest('hex')
const pick = (obj,...names) => Object.fromEntries(names.map(k=>[k,obj?.[k]]).filter(([,v])=>v===null || ['boolean','number','string'].includes(typeof v)))
class Failure extends Error {}
function check(ok,message) { if (!ok) throw new Failure(message) }

function parse([cmd,...args]) {
  check(Object.hasOwn(fields,cmd),'Expected whoami, sizes, create, update, status, attest, policy, stop or delete.')
  const opts = Object.create(null), write = ['create','update','stop','delete'].includes(cmd)
  const flags = ['live','dry-run',...(write ? ['yes'] : [])]
  while (args.length) {
    const arg = args.shift(), k = arg.slice(2)
    check(arg.startsWith('--') && !Object.hasOwn(opts,k),'Invalid or duplicate argument.')
    if (flags.includes(k)) opts[k]=true
    else {
      check(fields[cmd].includes(k) && args[0] && !args[0].startsWith('-'),'Unexpected option or missing value.')
      opts[k]=args.shift()
    }
  }
  check(!(opts.live && opts['dry-run']) && (!opts.yes || opts.live),'Use --live separately from --dry-run. --yes requires --live.')
  check(!write || !opts.live || opts.yes,'A live write requires --live --yes.')
  if (fields[cmd].includes('id')) check(cvm.test(opts.id),'Expected --id cvm_…')
  if (write) check(opts.name && /^[a-z][a-z0-9-]{3,30}[a-z0-9]$/.test(opts.name),'Expected --name (5–32 lowercase letters, digits or hyphens).')
  if (cmd==='create' || cmd==='update') {
    opts.memory ??= '16'
    check(['8','16'].includes(opts.memory),'Expected --memory 8 or 16.')
    if (cmd==='update') check(opts.repo && app.test(opts.app) && opts.from?.endsWith('.json') && opts.from!==opts.out,
      'Expected --repo, approved --app and --from pointing to the previous app-compose JSON file.')
    else check(opts.repo && opts.node && opts.os && [opts.node,opts.os].every(x=>/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(x)) &&
      !/(^|[-_.])(dev|debug|gpu)([-_.]|$)/i.test(opts.os),'Expected --repo, --node and an approved CPU --os.')
    check(!opts.live || opts.out?.endsWith('.json'),'Expected --out pointing to a new private .json file.')
  }
  if (cmd==='attest' || cmd==='policy') {
    check(!opts.out || opts.out.endsWith('.json'),'Expected a new private JSON file for evidence.')
    check(gateway.test(opts.address) && hash.test(opts.compose) && app.test(opts.app) && hash.test(opts.boot),
      'Expected a Phala HTTPS --address for 41240 and approved --compose, --app and --boot values.')
    if (cmd==='policy' || opts.key) {
      try { unbase58(opts.key) } catch { throw new Failure('Expected --key with the verified Ed25519 public key.') }
    }
  }
  return {cmd,...opts}
}

// 只传回可核对的账务与运行字段，不输出身份详情、日志链接或原始错误。
function status(r,id) {
  check(r.id===id && typeof r.status==='string','Unexpected CVM identity or status.')
  return {...pick(r,'id','name','status','app_id','instance_id','compose_hash','kms_type','enabled_ssh_access','gateway_enabled','in_progress'),
    resource:pick(r.resource,'instance_type','vcpu','memory_in_gb','disk_in_gb','gpus'),
    os:pick(r.os,'name','version','is_dev','os_image_hash'),hourly_rate:pick(r.hourly_rate,'compute','disk','total'),
    endpoints:(r.endpoints ?? []).flatMap(e=>[e.app,e.instance]).filter(u=>typeof u==='string')
      .map(u=>u.replace(/\/$/,'')).filter(u=>gateway.test(u))}
}

async function readResponse(url,options,raw=false) {
  const res = await fetch(url,{...options,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(60000)})
  const update=options.method==='PATCH' || url.endsWith('/compose_file/provision')
  check(res.status===(options.method==='DELETE' ? 204 : 200) || (update && res.status===202),'Unexpected HTTP status '+res.status+'.')
  if (res.status===204) return
  const chunks=[]
  let length=0
  for await (const b of res.body) {
    check((length+=b.length)<=4*1024**2,'Response exceeds the size limit.')
    chunks.push(b)
  }
  const bytes=Buffer.concat(chunks)
  if (!bytes.length && options.method==='PATCH') return {}
  return raw ? bytes : JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
}

function cpuTarget(info) {
  return ['tdx.large','tdx.xlarge'].includes(info.resource.instance_type) &&
    [null,0].includes(info.resource.gpus)
}
async function verifyMachine(o,cloud,raw,evidence) {
  const {address,compose:composeHash,app:appId,boot:bootHash}=o, instance=normalize(cloud.instance_id)
  check(normalize(cloud.app_id)===appId && app.test(instance) && normalize(cloud.compose_hash)===composeHash && sha(raw)===composeHash,
    'The CVM identity or deployed app-compose differs from the approved release.')
  check(cloud.status==='running' && cloud.kms_type==='phala' && cloud.enabled_ssh_access===false && cloud.os.is_dev===false &&
    cpuTarget(cloud) && cloud.resource.disk_in_gb===40 &&
    cloud.endpoints.includes(address) && [appId,instance].includes(address.slice(8,48)),
    'Check CPU, KMS, SSH, gateway, OS and running status.')
  const policy={composeHash,appId,bootHash}
  let firstNonce, publicKey=o.key, box
  for (let i=0;i<2;i++) {
    const peer=await attest(address,{...policy,publicKey},proof=>{
      check(proof.request_nonce!==firstNonce && proof.event_log.find(e=>e.event==='instance-id')?.event_payload===instance,
        'The challenge was repeated or the instance changed.')
      firstNonce=proof.request_nonce
      evidence.push(proof)
    })
    check(!peer.gpu && (!box || peer.box===box),'Expected stable CPU machine keys.')
    publicKey=peer.machine
    box=peer.box
  }
  const service=await readResponse(address+'/status',{method:'GET'})
  check(service.device==='cpu' && service.machine===publicKey,'The CPU service does not match the verified identity.')
  const entry={publicKey,address,...policy,mint:null}
  return o.cmd==='policy' ? [entry] : {...entry,box,instanceId:instance}
}

async function approve(review) {
  console.error(JSON.stringify(review))
  const rl=createInterface({input:process.stdin,output:process.stderr})
  try { return await rl.question('Review the saved bytes and order. Enter the approved SHA-256 to commit once, or press Enter to cancel: ') }
  finally { rl.close() }
}

// 测试只替换本机文件和终端。CLI 不接受凭据、主机覆盖或模拟证明开关。
export async function run(args,io) {
  const o=parse(args), {cmd,id,name,address}=o, path='/cvms/'+id
  const requests=[], secrets=[], result={dryRun:true,version,requests}
  const safe = s => check(!secrets.some(secret=>s.includes(secret)),'Sensitive response withheld.')
  let stage='Prepare arguments', sent=false
  async function cloud(route,method='GET',body,raw=false) {
    const url=api+route
    if (!o.live) return requests.push({method,url,body})
    const headers={'X-Phala-Version':version}
    if (route!=='/instance-types') {
      if (!secrets.length) {
        stage='Read workspace credential'
        const m=/^\uFEFF?PHALA_(?:CLOUD_)?API_KEY=([!-~]+)(?:\r?\n)?$/.exec(await io.read(envFile,'utf8'))
        check(m,'Invalid workspace credential file.')
        secrets.push(m[1])
      }
      headers['X-API-Key']=secrets[0]
    }
    if (body) headers['Content-Type']='application/json'
    stage=method+' '+route
    if (method!=='GET' && !body?.compose_file && !route.endsWith('/compose_file/provision')) sent=true
    return readResponse(url,{method,headers,body:body && JSON.stringify(body)},raw)
  }
  async function confirm(raw,review) {
    safe(raw.toString())
    safe(JSON.stringify(review))
    stage='Save app-compose to a new private file'
    await io.save(o.out,raw,{flag:'wx',mode:0o600})
    stage='Review prepared app-compose'
    check(await io.confirm(review)===review.composeHash && (await io.read(o.out)).equals(raw),
      'No commit. Approval or saved bytes did not match.')
  }
  async function execute() {
    if (cmd==='whoami') {
      const me=await cloud('/auth/me'), billing=await cloud('/billing/balance')
      if (!o.live) return result
      const workspace=me.workspace?.slug || me.workspace?.id
      check(typeof workspace==='string' && typeof me.user?.username==='string' && ['available','unavailable'].includes(billing.balance_status) &&
        ['standard','one_balance'].includes(billing.balance_mode) && billing.currency==='USD' &&
        (billing.balance_status==='available' ? typeof billing.balance==='string' : billing.balance===null),'Unexpected identity or billing response.')
      return {username:me.user.username,workspace,...pick(billing,'balance_status','balance_mode','currency',
        'balance','workspace_balance','granted_balance','billing_mode','outstanding_debt','unbilled_amount','tier','is_stale','read_at')}
    }
    if (cmd==='sizes') {
      const catalog=await cloud('/instance-types'), available=await cloud('/teepods/available')
      if (!o.live) return result
      return {cpu:catalog.result.flatMap(f=>f.items).filter(x=>x.requires_gpu===false)
        .map(x=>pick(x,'id','slug','name','vcpu','memory_mb','hourly_rate','default_disk_size_gb')),
        tier:available.tier,capacity:pick(available.capacity,'max_instances','max_vcpu','max_memory','max_disk'),
        nodes:available.nodes.map(n=>pick(n,'node','name','region_identifier','available_vcpu','available_memory','available_disk'))}
    }
    if (cmd==='create' || cmd==='update') {
      stage='Render CPU release'
      const memory=Number(o.memory), yaml=await renderPhala(o.repo,memory)
      const instance_type=memory===16 ? 'tdx.xlarge' : 'tdx.large', compute=memory===16 ? 0.464 : 0.232
      check(!o.live || io.tty,'Interactive approval is required before submission.')
      check(!o.live || !/@sha256:0{64}/.test(yaml),'A verified release image digest is required.')
      if (cmd==='update') {
        stage='Verify previous app-compose'
        const old=await io.read(o.from), {fromHash,next,composeHash}=updateCompose(old,yaml,name,memory)
        const body=JSON.parse(next), review={id,name,appId:o.app,instance_type,fromHash,composeHash,
          image:yaml.match(/image: (\S+)/)[1],...platformPins(body),out:o.out}
        const target=async()=>{
          const detail=await cloud(path)
          if (!o.live) return
          const info=status(detail,id)
          check(info.name===name && normalize(info.app_id)===o.app && normalize(info.compose_hash)===fromHash &&
            info.status==='running' && !info.in_progress && info.kms_type==='phala' && info.enabled_ssh_access===false &&
            info.os.is_dev===false && cpuTarget(info) && info.resource.instance_type===instance_type && info.resource.disk_in_gb===40,
            'The running CVM, previous release or CPU profile does not match.')
        }
        await target()
        if (fromHash===composeHash) return {...(o.live?{}:result),...review,unchanged:true,submitted:false}
        const prep=await cloud(path+'/compose_file/provision','POST',body)
        if (o.live) {
          stage='Verify proposed update'
          check(normalize(prep.app_id)===o.app && normalize(prep.compose_hash)===composeHash && !prep.compose_unchanged &&
            (prep.compose_file===undefined || prep.compose_file===next.toString()),
            'The update differs from the approved app, compose hash or bytes.')
          await confirm(next,review)
          check((await io.read(o.from)).equals(old),'The previous app-compose file changed.')
        }
        // 人工审核期间可能有人更新机器。提交前再次核对旧版身份与摘要。
        await target()
        const receipt=await cloud(path+'/compose_file','PATCH',{compose_hash:composeHash})
        if (!o.live) return {...result,...review}
        check((receipt.app_id===undefined || normalize(receipt.app_id)===o.app) &&
          (receipt.id===undefined || receipt.id===id) &&
          (receipt.compose_hash===undefined || normalize(receipt.compose_hash)===composeHash),
          'Check the update receipt in the dashboard.')
        return {...review,submitted:true,verificationRequired:true}
      }
      const cost={compute,disk:0.00556,estimatedUSDPerHour:Number((compute+0.00556).toFixed(5))}
      const order={name,instance_type,image:o.os,node:o.node,disk_size:40,kms:'phala',prefer_dev:false,listed:false,
        enabled_guest_agent_access:false,ssh_key_ids:[],env_keys:[],init_scripts:[],generate_launch_token:false,
        compose_file:createCompose(yaml,name)}
      const prep=await cloud('/cvms','POST',order)
      if (!o.live) {
        await cloud('/cvms','POST',{token:'<after manual SHA-256 approval only>'})
        return {...result,...cost}
      }
      stage='Verify prepared app-compose'
      check(typeof prep.token==='string' && prep.token && typeof prep.compose_file==='string' && prep.requires_gpu===false &&
        prep.instance_type===instance_type && app.test(normalize(prep.app_id)) &&
        typeof prep.os_image_version==='string','Unexpected CPU prepare response.')
      secrets.push(prep.token)
      const raw=Buffer.from(prep.compose_file,'utf8'), digest=verifyCompose(raw,yaml,name)
      check(digest===sha(raw) && digest===normalize(prep.compose_hash),'The prepare digest does not match the exact app-compose bytes.')
      const review={name,instance_type,node:o.node,image:o.os,disk_size:40,...cost,appId:normalize(prep.app_id),
        composeHash:digest,osVersion:prep.os_image_version,osHash:prep.os_image_hash,
        kms:pick(prep.kms_info,'id','slug','version','ca_pubkey'),...platformPins(JSON.parse(raw)),out:o.out}
      await confirm(raw,review)
      const created=await cloud('/cvms','POST',{token:prep.token})
      check(cvm.test(created.id) && created.name===name && normalize(created.app_id)===review.appId &&
        (!created.compose_hash || normalize(created.compose_hash)===digest),'Check the creation receipt in the dashboard.')
      return {...review,...pick(created,'id','status','vcpu','memory','disk_size')}
    }
    const detail=await cloud(path), info=o.live && status(detail,id)
    if (cmd==='status') return info || result
    if (cmd==='stop' || cmd==='delete') {
      check(!o.live || info.name===name && !info.in_progress && cpuTarget(info) &&
        info.status===(cmd==='stop' ? 'running' : 'stopped'),'Check the exact CVM name and power state before proceeding.')
      if (cmd==='stop') {
        const reply=await cloud(path+'/shutdown','POST')
        return o.live ? {id,name,status:reply.status} : result
      }
      await cloud(path,'DELETE')
      return o.live ? {id,name,deletionInitiated:true} : result
    }
    const raw=await cloud(path+'/compose_file?raw=true','GET',undefined,true)
    if (o.live) {
      stage='Verify deployed bytes, TDX evidence, instance and service'
      const evidence=[]
      const verified=await verifyMachine(o,info,raw,evidence)
      if (o.out) {
        stage='Save verified CPU evidence to a new private file'
        const bytes=JSON.stringify({verified,evidence})
        safe(bytes)
        await io.save(o.out,bytes,{flag:'wx',mode:0o600})
      }
      return verified
    }
    requests.push({method:'GET',url:address+'/attestation?nonce=<fresh-32-byte-hex>',count:2},
      {method:'GET',url:'https://pccs.phala.network/{sgx,tdx}/certification/v4/<collateral>'},
      {method:'GET',url:address+'/status'})
    return result
  }
  try {
    const value=await execute()
    safe(JSON.stringify(value))
    return value
  } catch (err) {
    throw new Failure(stage+' failed.'+(err instanceof Failure ? ' '+err.message : '')+
      (sent ? ' The write may have been processed. Check the dashboard and billing before retrying.' : ''))
  }
}

if (import.meta.main) {
  try {
    if (process.argv.includes('--live') && ['create','update'].includes(process.argv[2]) &&
        process.argv[process.argv.indexOf('--repo')+1]!=='154.213.180.100/tensum-cpu')
      throw new Failure('Use the reviewed Tensum release repository.')
    const io={read:readFile,save:writeFile,confirm:approve,tty:process.stdin.isTTY && process.stderr.isTTY}
    console.log(JSON.stringify(await run(process.argv.slice(2),io)))
  } catch (err) {
    console.error(err instanceof Failure ? err.message : 'The operation failed.')
    process.exitCode=1
  }
}
