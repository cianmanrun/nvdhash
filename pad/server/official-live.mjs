import {createPublicKey,verify} from 'node:crypto'
import {Fault} from '../../server/common.mjs'
import {isMint} from '../../server/common.mjs'
import {unbase58,base58} from '../../app/pool/wire.mjs'
import {officialToken} from './official.mjs'

function validMint(s){
  if (!isMint(s)) return false
  try {
    const bytes=unbase58(s)
    return bytes.length===32 && base58(bytes)===s
  } catch { return false }
}

export const signedText=(revision,mint)=>Buffer.from('Paramis/official/v1\n'+revision+'\n'+mint)

export function liveOfficial(options,db,spki){
  const {now,signal,say}=options
  const key=createPublicKey({key:Buffer.from(spki,'base64'),type:'spki',format:'der'})
  if(key.asymmetricKeyType!=='ed25519') throw Error('Invalid CA verification key')
  db.exec('CREATE TABLE IF NOT EXISTS paramis_official (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, mint TEXT NOT NULL)')
  const save=db.prepare('INSERT INTO paramis_official(id,revision,mint) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,mint=excluded.mint WHERE excluded.revision>paramis_official.revision')
  let data, worker, sequence, generation
  function switchTo({mint,revision}){
    const id=Symbol()
    generation=id
    sequence=now()
    const coin=mint?{name:'Paramis',symbol:'PARAMIS',mint,venue:'pump.fun'}:null
    data={ca:mint||null,revision,sequence,official:coin?{...coin,kind:'official'}:null}
    worker=coin?officialToken({...options,ca:mint,config:{...options.config,official:coin},say(event,value){
      if(id!==generation || signal.aborted)return
      data={...value,revision,sequence:++sequence}
      say('official',data)
    }}):null
    say('official',data)
  }
  switchTo(db.prepare('SELECT revision,mint FROM paramis_official WHERE id=1').get()||{mint:'',revision:0})
  function update({mint,revision,signature}){
    if(typeof mint!=='string'||(mint!==''&&!validMint(mint))||!Number.isSafeInteger(revision)||Math.abs(revision-now())>120000||
      typeof signature!=='string'||signature.length!==88||!verify(null,signedText(revision,mint),key,Buffer.from(signature,'base64')))
      throw new Fault('FORBIDDEN','Invalid or expired publisher signature.',403)
    if(revision<=data.revision || !save.run(revision,mint).changes)
      throw new Fault('STALE_UPDATE','A newer revision is already active.',409)
    switchTo({mint,revision})
    return data
  }
  return {update,snapshot:()=>data,tick:()=>worker?.tick(),get active(){return !!worker}}
}
