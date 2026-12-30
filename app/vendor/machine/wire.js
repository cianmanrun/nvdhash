const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export const utf8 = s => new TextEncoder().encode(s)
export const hex = b => Array.from(b, n => n.toString(16).padStart(2,'0')).join('')
export function unhex(s) {
  if (typeof s !== 'string' || !/^(?:[a-f0-9]{2})+$/.test(s)) throw Error('The hexadecimal value is invalid.')
  return Uint8Array.from(s.match(/../g), v => parseInt(v, 16))
}
export const b64 = b => btoa(String.fromCharCode(...b))
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const sha = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
export function base58(bytes) {
  let n = BigInt('0x' + hex(bytes)), s = ''
  while (n) { s = alphabet[Number(n % 58n)] + s; n /= 58n }
  for (const b of bytes) { if (b) break; s = '1' + s }
  return s
}
export function unbase58(s) {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) throw Error('The public key is invalid.')
  let n = 0n
  for (const c of s) n = n * 58n + BigInt(alphabet.indexOf(c))
  if (n >= 1n << 256n) throw Error('The public key is invalid.')
  const bytes = unhex(n.toString(16).padStart(64,'0'))
  if (base58(bytes) !== s) throw Error('The public key is invalid.')
  return bytes
}
export const BLOCK = 4 * 1024 ** 2
export const now = () => Math.floor(Date.now()/1000)
export const hashRE = /^[0-9a-f]{64}$/
export const manifestBytes = ({machine,owner,client,nonce,size,params,previous,expires}) =>
  utf8('Selora model upload v1\n' + JSON.stringify({machine,owner,client,nonce,size,params,previous,expires}))
export const cancelBytes = (id,{machine,owner,expires}) =>
  utf8('Selora cancel upload v1\n' + JSON.stringify({machine,owner,id,expires}))
export const cardBytes = ({v,commitment,params,owner,machine,at}) =>
  utf8(JSON.stringify({v,commitment,params,owner,machine,at}))
export const info = utf8('selora/upload/v1')
export const aad = (id,i) => utf8('selora/upload/v1/' + id + '/' + i)
export async function authentic(signer, bytes, signature) {
  try {
    const pk = await crypto.subtle.importKey('raw', unbase58(signer), 'Ed25519', false, ['verify'])
    const sig = unb64(signature)
    return sig.length === 64 && b64(sig) === signature && await crypto.subtle.verify('Ed25519', pk, sig, bytes)
  } catch { return false }
}
export async function verifyCard({card,signature}, machine) {
  if (card.v !== 1 || typeof card.params !== 'string' || !/^[1-9]\d*$/.test(card.params) ||
      !Number.isSafeInteger(card.at) || card.at < 0 || typeof card.commitment !== 'string' || !hashRE.test(card.commitment) ||
      card.machine !== machine || Object.keys(card).length !== 6 || !unbase58(card.owner) ||
      !await authentic(machine, await sha(cardBytes(card)), signature)) throw Error('The model certificate is invalid.')
  return card
}
