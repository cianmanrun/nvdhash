import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'

const system = '/sys/kernel/config/tsm/report', mounted = '/run/tsm-report'
const socket = '/run/selora-tdx/quote.sock', limit = 65536
const invalid = () => Error('The TDX quote is invalid or unavailable.')
const expired = () => Error('The TDX quote request timed out.')
const validate = (q,data) => {
  if (q.length < 636 || q.length > limit || q.readUInt16LE(0) !== 4 || q.readUInt16LE(2) !== 2 ||
      q.readUInt32LE(4) !== 129 || !q.subarray(568,632).equals(data) || (q[168] & 1))
    throw invalid()
  const end = q.readUInt32LE(632) + 636
  // VoltageGPU 的 outblob 可能在完整 quote 后补零。只在采集边界去掉填充。
  if (end <= 636 || end > q.length || q.subarray(end).some(Boolean)) throw invalid()
  return q.subarray(0,end)
}

async function readReport(root,data,signal) {
  signal.throwIfAborted()
  const dir = join(root,'selora-' + randomUUID())
  const read = name => fs.readFile(join(dir,name),{signal})
  const generation = async () => {
    const n = (await read('generation')).toString().trim()
    if (!/^\d+$/.test(n)) throw invalid()
    return BigInt(n)
  }
  await fs.mkdir(dir)
  try {
    const before = await generation()
    await fs.writeFile(join(dir,'inblob'),data,{signal,flag:'w'})
    const q = await read('outblob')
    if (before !== 0n || await generation() !== before + 1n)
      throw Error('The TSM report generation changed unexpectedly.')
    return validate(q,data)
  } finally { await fs.rmdir(dir) }
}

// 超时先拒绝调用者。内核读操作可能仍在退出，必须等清理完成才可进入下一次。
let tail = Promise.resolve(), pending = 0
export async function configfsQuote(root,report,timeout=30000) {
  if (!Buffer.isBuffer(report) || report.length !== 64 || pending >= 2) throw invalid()
  const data = Buffer.from(report), controller = new AbortController()
  pending++
  const task = tail.then(()=>readReport(root,data,controller.signal))
  tail = task.catch(()=>{}).finally(()=>{pending--})
  let timer
  try {
    return await Promise.race([task,new Promise((_,reject)=>{
      timer = setTimeout(()=>{ controller.abort(expired()); reject(expired()) },timeout)
    })])
  } finally { clearTimeout(timer) }
}

function receive(stream,max,timeout) {
  return new Promise((resolve,reject)=>{
    const chunks = []
    let size = 0
    const timer = setTimeout(()=>stream.destroy(expired()),timeout)
    stream.on('error',reject).on('close',()=>{clearTimeout(timer); reject(invalid())})
      .on('data',chunk=>{
        size += chunk.length
        if (size > max) stream.destroy(invalid())
        else chunks.push(chunk)
      })
      .once('end',()=>{clearTimeout(timer); resolve(Buffer.concat(chunks))})
  })
}

// 专用卷里的 Unix socket 只收 64 字节，只回二进制 quote。无路径、命令或任意文件读取接口。
export function quoteServer(root) {
  const server = createServer({allowHalfOpen:true},async stream=>{
    try {
      const data = await receive(stream,64,3000)
      stream.end(await configfsQuote(root,data))
    } catch { stream.destroy() }
  })
  server.maxConnections = 4
  return server
}

export async function socketQuote(path,data) {
  if (!Buffer.isBuffer(data) || data.length !== 64) throw invalid()
  const stream = connect(path)
  const response = receive(stream,limit,35000)
  stream.end(data)
  try { return validate(await response,data) } finally { stream.destroy() }
}

async function configfs(root) {
  if ((await fs.statfs(root)).type !== 0x62656570) throw Error('A configfs TSM mount is required.')
}

export function tsm(env) {
  if (env.SELORA_TSM_DIR !== undefined) {
    if (env.NODE_ENV === 'production' || process.env.NODE_ENV === 'production' || !env.SELORA_TSM_DIR)
      throw Error('The TSM path cannot be overridden in production.')
    return data => configfsQuote(env.SELORA_TSM_DIR,data)
  }
  return async data => {
    const endpoint = await fs.lstat(socket).catch(e=>{if (e.code !== 'ENOENT') throw e})
    if (endpoint?.isSocket()) return socketQuote(socket,data)
    await configfs(system)
    return configfsQuote(system,data)
  }
}

if (import.meta.main) {
  if (process.env.SELORA_TSM_DIR !== undefined) throw invalid()
  await configfs(mounted)
  const stale = await fs.lstat(socket).catch(e=>{if (e.code !== 'ENOENT') throw e})
  if (stale?.isSocket() && stale.uid === process.getuid()) await fs.unlink(socket)
  const server = quoteServer(mounted)
  server.listen(socket,async ()=>{ await fs.chmod(socket,0o660) })
}
