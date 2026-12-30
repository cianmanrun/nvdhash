import { createHash } from 'node:crypto'
import { writeFile, mkdir } from 'node:fs/promises'
const r = await fetch('https://registry.npmjs.org/node-linux-x64/-/node-linux-x64-24.13.0.tgz')
if (!r.ok) throw Error('Node.js download failed.')
const data = new Uint8Array(await r.arrayBuffer())
if (createHash('sha512').update(data).digest('base64') !== 'aUuFIsiqSfiF6C0nQgrgoB4DBQJdjLsSFYmOKj2h/ALtq7GThFwokviHOrFichPUhDXqLhiLqGYMWyiaqo9wBA==')
  throw Error('Node.js digest mismatch.')
await mkdir('.cache', {recursive:true})
await writeFile('.cache/node-linux.tgz',data)
