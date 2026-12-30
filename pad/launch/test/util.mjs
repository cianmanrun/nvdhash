import {generateKeyPairSigner, getTransactionEncoder, signBytes} from '@solana/kit'
import {createHash} from 'node:crypto'
import defaults from '../../config.json' with {type:'json'}
import {legacyFee} from './legacy.mjs'
export const size=tx=>getTransactionEncoder().encode(tx).length
export const hash=data=>createHash('sha256').update(data).digest()
export const [creator,platform,machine,trader,keeper]=await Promise.all(Array.from({length:5},()=>generateKeyPairSigner()))
export const machines=[{publicKey:machine.address}]
export const settings={...defaults,fee:legacyFee,platformWallet:platform.address}
export async function certify(params,label,signer=machine,owner=creator) {
  const body={v:1,commitment:hash(label).toString('hex'),params:String(params),owner:owner.address,machine:signer.address,at:1798574624}
  const sig=await signBytes(signer.keyPair.privateKey,hash(JSON.stringify(body)))
  return {...body,signature:Buffer.from(sig).toString('base64')}
}
export const details={creator:creator.address,name:'SeloraX1.0',symbol:'SELORA',uri:'https://selora.test/api/metadata/'+'a'.repeat(64)+'.json'}
