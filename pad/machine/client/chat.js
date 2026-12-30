import { verifyReceipt } from './receipt.js'
import { unb64, utf8 } from './wire.js'

const incomplete = () => new Error('The chat completion is invalid or incomplete.')

// 仅接受两端约定的单行事件，连接正常关闭也不能代替 [DONE]。
export async function *events(stream) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = '', bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.byteLength
    if (bytes > 1024 * 1024) throw incomplete()
    pending += decoder.decode(chunk, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line.trim() || line.startsWith(':')) continue
      if (!line.startsWith('data:')) throw incomplete()
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      yield JSON.parse(data)
    }
  }
  throw incomplete()
}

export async function chat(base, body, { machine, commitment, onDelta, signal }) {
  const raw = JSON.stringify({ ...body, stream: body.stream === undefined ? true : body.stream })
  const request = JSON.parse(raw)
  const response = await fetch(base.replace(/\/$/, '') + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw, redirect: 'error', signal
  })
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    throw Object.assign(new Error(error?.message || 'The chat request failed.'), { status: response.status, code: error?.code })
  }
  let text = '', receipt, finishReason
  if (request.stream) {
    for await (const chunk of events(response.body)) {
      const choice = chunk.choices?.[0]
      if (!choice?.delta || finishReason || receipt || chunk.model !== request.model) throw incomplete()
      const delta = choice.delta.content ?? ''
      if (typeof delta !== 'string' || text.length + delta.length > 65536) throw incomplete()
      if (delta) { text += delta; await onDelta?.(delta) }
      finishReason = choice.finish_reason
      receipt = chunk.receipt
    }
  } else {
    const result = await response.json()
    const encoded = response.headers.get('X-Selora-Receipt')
    if (!encoded || encoded.length > 1024 || result.model !== request.model) throw incomplete()
    receipt = JSON.parse(new TextDecoder().decode(unb64(encoded)))
    text = result.choices?.[0]?.message?.content
    finishReason = result.choices?.[0]?.finish_reason
  }
  if (!['length', 'stop'].includes(finishReason) || typeof text !== 'string' || utf8(text).length > 65536) throw incomplete()
  await verifyReceipt(receipt, { machine, commitment, body: request, text })
  return { text, receipt, finishReason, body: request }
}
