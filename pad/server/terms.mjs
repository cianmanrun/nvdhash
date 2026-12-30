import {createHash,createPublicKey,verify} from 'node:crypto'
import {unbase58} from '../../app/pool/wire.mjs'
import {Fault} from '../../server/common.mjs'
import {prepayment} from '../launch/payment.mjs'

// 机器签收记录把上传清单的摘要、实际文件的分块摘要和出生证签名绑在一起。
// 与 machine/client/wire.js 的 manifestBytes、machine/vault.mjs 的 acceptance 保持一致。
export function uploadSize(card,proof) {
  const fail=()=>{throw new Fault('INVALID_UPLOAD_PROOF','The signed upload receipt does not match the model certificate.',422)}
  const {machine,owner,client,nonce,size,params,previous,expires}=proof?.manifest??{}
  const {accepted,sum}=proof??{}
  if(machine!==card.machine || owner!==card.owner || params!==card.params || previous!=='' ||
      !Number.isSafeInteger(expires) || !Number.isSafeInteger(size) || size<24 ||
      ![sum,client,nonce].every(s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s)) ||
      typeof accepted!=='string' || !/^[a-zA-Z0-9+/]{86}==$/.test(accepted)) fail()
  const manifest=JSON.stringify({machine,owner,client,nonce,size,params,previous,expires})
  const id=createHash('sha256').update('Selora model upload v1\n'+manifest).digest('hex')
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(unbase58(machine)).toString('base64url')}})
  const message=Buffer.from(['selora','accepted','v1',id,sum,card.signature].join('/'))
  if(!verify(null,message,key,Buffer.from(accepted,'base64'))) fail()
  return size
}

// 已签发的曲线和预付报价不随运营调价变化。只留向上取整后的计费档，不保存上传清单。
export function launchTerms(config,commitment,verifiedBytes) {
  const {curve,platformWallet}=config, fee={...config.fee}
  let gb=0
  if(fee.prepay?.enabled) {
    const rule=fee.prepay, approved=rule.fileBytesByCommitment?.[commitment]
    if(approved!=null && verifiedBytes!=null && approved!==verifiedBytes)
      throw new Fault('SIZE_MISMATCH','The approved file size differs from the upload receipt.',409)
    const bytes=approved??verifiedBytes??rule.fileBytes
    if(!Number.isSafeInteger(bytes) || bytes<=0)
      throw new Fault('SIZE_REQUIRED','A signed upload receipt or an approved file size is required.',422)
    gb=prepayment(config,commitment,bytes).gb
  }
  fee.prepay={...fee.prepay,fileBytesByCommitment:{},fileBytes:gb*1e9}
  return {curve,platformWallet,fee}
}

export function settingsFor(db,config,mint) {
  const r=db.prepare('SELECT body FROM launch_terms WHERE mint=?').get(mint)
  if(!r) return config
  const terms=JSON.parse(r.body)
  if(terms.platformWallet!==config.platformWallet) throw new Fault('CONFIG_MISMATCH','The original platform address is required.',409)
  return {...config,...terms}
}
