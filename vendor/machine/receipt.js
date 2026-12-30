import { authentic, hashRE, hex, sha, utf8 } from './wire.js'

export async function receiptPayload(commitment, body, text, at) {
  const [request, answer] = await Promise.all([JSON.stringify(body), text].map(async value => hex(await sha(utf8(value)))))
  return { commitment, request, answer, at }
}

export async function verifyReceipt(receipt, { machine, commitment, body, text }) {
  const invalid = () => new Error('The inference receipt is invalid.')
  if (typeof text !== 'string' || typeof machine !== 'string' || typeof commitment !== 'string' || !hashRE.test(commitment) ||
      !receipt || Object.keys(receipt).length !== 5 || !Number.isSafeInteger(receipt.at) || receipt.at <= 0 ||
      typeof receipt.signature !== 'string' || receipt.signature.length !== 88) throw invalid()
  const payload = await receiptPayload(commitment, body, text, receipt.at)
  if (Object.keys(payload).some(k => payload[k] !== receipt[k])) throw invalid()
  if (!await authentic(machine, utf8(JSON.stringify(payload)), receipt.signature)) throw invalid()
  return true
}
