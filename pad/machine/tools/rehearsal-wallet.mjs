// Loopback CPU tool only. No secret input, transaction signing or storage.
import { authentic, b64, manifestBytes, unbase58 } from '/vendor/machine/wire.js'

export const draftWallet = null
let selected
const locked = () => { throw Error('Connect the expected model owner on the local CPU page.') }
function checkOrigin() {
  if (window !== window.top || !window.isSecureContext ||
      location.origin !== 'http://127.0.0.1:41249' || location.pathname !== '/cpu') locked()
}
export function activeWallet() {
  checkOrigin()
  if (selected && selected.provider.publicKey?.toString() !== selected.account.address) selected = undefined
  return selected
}
export async function connect(owner) {
  checkOrigin()
  selected = undefined
  unbase58(owner)
  const provider = window.phantom?.solana ?? window.solana
  if (!provider?.connect || !provider.signMessage) locked()
  const result = await provider.connect()
  if (result?.publicKey?.toString() !== owner || provider.publicKey?.toString() !== owner) locked()
  selected = Object.freeze({provider, account:Object.freeze({address:owner})})
}
export async function signMessage(input) {
  const current = activeWallet()
  if (!current || !(input instanceof Uint8Array) || input.length > 2048) locked()
  const bytes = input.slice()
  const [header, json] = new TextDecoder('utf8',{fatal:true}).decode(bytes).split('\n')
  if (header !== 'Selora model upload v1') locked()
  const request = JSON.parse(json)
  const canonical = manifestBytes(request)
  if (request.owner !== current.account.address || request.previous !== '' ||
      bytes.length !== canonical.length || bytes.some((v,i)=>v!==canonical[i])) locked()
  const {signature} = await current.provider.signMessage(bytes.slice(), 'utf8')
  if (current !== activeWallet() || signature?.length !== 64 ||
      !await authentic(request.owner, bytes, b64(signature))) locked()
  return new Uint8Array(signature)
}
