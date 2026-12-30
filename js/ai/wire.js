import { fail } from './meter.js'

// 按完整 SSE 记录交付，保留原始换行和空格。
export async function* events(body) {
  const dec = new TextDecoder('utf-8', { fatal: true })
  let buf = ''
  for await (const bytes of body) {
    buf += dec.decode(bytes, { stream: true })
    let m
    while ((m = /\r?\n\r?\n/.exec(buf))) {
      if (m.index > 4 * 1024 * 1024) fail('STREAM')
      const raw = buf.slice(0, m.index + m[0].length)
      buf = buf.slice(raw.length)
      let type = 'message'
      const data = []
      for (const line of raw.slice(0, m.index).split(/\r?\n/)) {
        if (line.startsWith(':') || !line) continue
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
        else if (line.startsWith('event:') && type === 'message') type = line.slice(6).trim()
        else fail('STREAM')
      }
      if (!data.length) { if (type !== 'message') fail('STREAM'); continue }
      const value = data.join('\n')
      yield { raw, type, data: value === '[DONE]' ? value : JSON.parse(value) }
    }
    if (buf.length > 4 * 1024 * 1024) fail('STREAM')
  }
  if ((buf + dec.decode()).trim()) fail('STREAM')
}
