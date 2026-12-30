import { createProgram, pda } from '../../app/pool/program.mjs'
import { base58 } from '../../app/pool/wire.mjs'
import { sender } from '../pool/sender.mjs'
import { Fault } from '../common.mjs'

// 复用池的 PDA、指令和签名回查。签名器由宿主注入，这里不读取钱包密钥。
export function solana(env, deps) {
  const { rpc, payeeSigner } = deps, programId = env.PROGRAM
  if (!rpc || !programId) return deps
  const program = createProgram({ rpc, programId })
  async function account(address) {
    const { value } = await rpc('getAccountInfo', [address, { commitment: 'confirmed', encoding: 'base64' }])
    if (value?.owner !== programId || value.executable || !value.lamports || value.data?.[1] !== 'base64')
      throw new Fault('SYNC', 'The program account could not be verified.', 503)
    return Buffer.from(value.data[0], 'base64')
  }
  async function knownRoot(tree, root) {
    const config = await account(pda(programId, 'config'))
    if (config.length !== 112 || config[0] !== 1 || config.readUInt32LE(80) !== +env.AI_ASSET_ID ||
      tree > config.readUInt32LE(84)) return false
    try { await program.check({ tree, root, nfs: [] }); return true }
    catch (e) { if (e.code === 'UNKNOWN_ROOT') return false; throw e }
  }
  async function getMeter(root) {
    const d = await account(pda(programId, 'meter', Buffer.from(root, 'hex')))
    if (d.length === 1 && d[0] === 255) return { root, confirmed: true, status: 'closed' }
    if (d.length < 120 || d.length > 376 || d[0] !== 8 || d.toString('hex', 4, 36) !== root)
      throw new Fault('METER', 'The meter could not be verified.', 403)
    return { root, confirmed: true, status: 'open', units: d.readUInt16LE(36), unitLamports: d.readBigUInt64LE(38).toString(),
      payee: base58(d.subarray(46, 78)), expiresAt: Number(d.readBigInt64LE(78)) }
  }
  const tx = payeeSigner?.address && payeeSigner.address === env.AI_PAYEE ? sender(program, payeeSigner) : null
  return { knownRoot, getMeter, tx, ...deps }
}
