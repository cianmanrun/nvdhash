import { open } from 'node:fs/promises'
import { createCounter } from '../gguf.mjs'

if (process.argv.length !== 3) {
  console.error('Usage: node tools/count.mjs <model.gguf>')
  process.exitCode = 2
} else {
  try {
    const file = await open(process.argv[2], 'r')
    try {
      const counter = createCounter((await file.stat()).size)
      for await (const chunk of file.createReadStream({ highWaterMark: 4 * 1024 ** 2, autoClose: false }))
        counter.push(chunk)
      const { params, commitment } = counter.finish()
      console.log(JSON.stringify({ params, commitment }))
    } finally {
      await file.close()
    }
  } catch (e) {
    console.error(e.code === 'INVALID_GGUF' ? e.message : 'The GGUF file could not be read.')
    process.exitCode = 1
  }
}
