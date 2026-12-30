import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { coalesce, Fault } from './common.mjs'
import { sha } from './common.mjs'
import { safeFetch } from './safe-fetch.mjs'

const missing = () => new Fault('NOT_FOUND', 'The token image is unavailable.', 404)
const raster = b => /^(89504e470d0a1a0a|ffd8ff|474946383[79]61|52494646.{8}57454250|.{8}6674797061766966)/.test(b.subarray(0, 12).toString('hex'))

export function images(dir, signal, load = safeFetch, cap = 200_000_000) {
  const folder = join(dir, 'images'), once = coalesce(64)
  let queue = Promise.resolve(), pending = 0, files, bytes = 0
  async function index() {
    await mkdir(folder, { recursive: true })
    const rows = []
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.webp$/.test(entry.name)) continue
      const path = join(folder, entry.name)
      const { size, mtimeMs } = await stat(path)
      rows.push({ path, size, mtimeMs })
    }
    files = new Map(rows.sort((a, b) => a.mtimeMs - b.mtimeMs).map(r => [r.path, r.size]))
    bytes = rows.reduce((n, r) => n + r.size, 0)
    await trim(0)
  }
  async function trim(extra) {
    while (bytes + extra > cap || files.size + Number(extra > 0) > 4096) {
      const [old, size] = files.entries().next().value
      await unlink(old).catch(e => { if (e.code !== 'ENOENT') throw e })
      files.delete(old)
      bytes -= size
    }
  }
  async function render(path, url, size) {
    signal.throwIfAborted()
    if (!files) await index()
    if (files.has(path)) return readFile(path)
    const { data } = await load(url, { signal, image: true })
    if (!raster(data) || data.length > 8 * 1024 * 1024) throw missing()
    const { default: sharp } = await import('sharp')
    sharp.concurrency(1)
    sharp.cache(false)
    const out = await sharp(data, { pages: 1, limitInputPixels: 12_000_000 })
      .rotate().resize(size, size, { fit: 'cover' }).webp({ quality: 82 }).toBuffer()
    if (out.length <= cap) {
      await trim(out.length)
      await writeFile(path + '.tmp', out)
      await rename(path + '.tmp', path)
      files.set(path, out.length)
      bytes += out.length
    }
    return out
  }
  return (url, size) => {
    if (!url) throw missing()
    const path = join(folder, sha(url + '|' + size).slice(2) + '.webp')
    return once(path, async () => {
      if (files?.has(path)) {
        try { return await readFile(path) } catch {
          bytes -= files.get(path) ?? 0
          files.delete(path)
        }
      }
      if (pending >= 100) throw new Fault('IMAGE_BUSY', 'The image queue is full.', 503)
      pending++
      // 限制在途原图数量，避免多个 8 MB 文件同时解码。
      const job = queue.then(() => render(path, url, size))
      queue = job.catch(() => {})
      try { return await job } catch { throw missing() } finally { pending-- }
    })
  }
}
