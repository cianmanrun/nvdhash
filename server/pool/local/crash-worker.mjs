import { DatabaseSync } from 'node:sqlite'
import { relay } from '../relay.mjs'
import { instructions } from './instructions.mjs'
import * as client from './client.mjs'

const pending = new Map()
let seq = 0
function call(name, ...args) {
  return new Promise((resolve, reject) => {
    pending.set(++seq, { resolve, reject })
    process.send({ seq, name, args })
  })
}
process.on('message', ({ seq, value, error }) => {
  if (!seq) return
  const p = pending.get(seq)
  pending.delete(seq)
  if (error) p.reject(Object.assign(Error(error), { code: error }))
  else p.resolve(value)
})

async function run({ file, key, address, programId, shape, now, target, body }) {
  const db = new DatabaseSync(file)
  const wallet = { address, sign: msg => call('sign', msg) }
  const chain = { programId, shape, instructions, error: e => e }
  for (const name of ['rpc', 'rent', 'snapshot', 'check', 'session', 'spent', 'pinned', 'price', 'preview', 'queue', 'exists'])
    chain[name] = (...args) => call(name, ...args)
  const step = async name => {
    if (name === target) await call('boundary', name)
  }
  const worker = relay({ db, chain, wallet, key, client, step, now: () => now })
  if (body) await worker.accept('trade', body)
  for (let i = 0; i < 16; i++) {
    await worker.tick()
    if (!db.prepare('SELECT 1 FROM jobs WHERE box IS NOT NULL').get()) break
  }
  const row = db.prepare('SELECT id FROM jobs').get()
  const status = worker.status(row.id)
  await worker.stop()
  db.close()
  process.send({ status })
  process.disconnect()
}

process.once('message', data => run(data).catch(e => {
  process.send({ error: e.code ?? e.name })
  process.disconnect()
}))

