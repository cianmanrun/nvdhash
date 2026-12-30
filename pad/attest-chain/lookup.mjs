import {ID,decode,registry,snapshot} from './client.mjs'
import {checkCard,normalize} from '../launch/card.mjs'

// get 必须返回同一可信链视图内的 {owner,data:base64} 或 null。演练只读 LiteSVM。
export async function lookup(get,machine,release,at){
  if(!Number.isSafeInteger(at)) throw Error('Invalid lookup time')
  const address=await registry(machine,release.composeHash)
  const account=await get(address)
  if(!account) return {state:'missing',address}
  if(account.owner!==ID || account.executable) throw Error('Invalid registry account owner')
  const entry=decode(Buffer.from(account.data,'base64'))
  if(entry.machine!==machine || entry.composeHash!==release.composeHash || entry.appId!==release.appId ||
    entry.bootHash!==release.bootHash || entry.snapshot!==await snapshot(entry.nonce))
    throw Error('The registration does not match the release policy')
  const source=await get(entry.snapshot)
  if(!source || source.owner!==ID || source.executable) throw Error('Invalid collateral account')
  const b=Buffer.from(source.data,'base64')
  if(b.length!==279 || b[0]!==9 || b.subarray(163,195).toString('hex')!==entry.nonce ||
    Number(b.readBigInt64LE(147))!==entry.nextUpdate || Number(b.readBigInt64LE(2))>entry.verifiedAt)
    throw Error('Invalid collateral reference')
  const state=b[1]?'disputed':at<entry.verifiedAt?'early':at>=entry.nextUpdate?'expired':'registered'
  return {state,address,entry}
}

export async function checkBirth(get,input,release,blockTime){
  const card=normalize(input)
  const checks=await checkCard(card,[])
  if(!checks.card || !checks.signature) return {accepted:false,state:'invalid-signature'}
  const result=await lookup(get,card.machine,release,blockTime)
  const accepted=result.state==='registered' && card.at>=result.entry.verifiedAt && card.at<=blockTime
  return {...result,accepted}
}
