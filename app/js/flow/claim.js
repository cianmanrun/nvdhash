// 毕业后列表展示 DAMM 池，领费仍要从首版发行交易定位原 DBC 池。
export async function claim(model, owner, current, status, signal) {
  const guard = () => {
    if (!current() || !owner || model.creator !== owner) throw Object.assign(Error(), { code: 'WALLET' })
  }
  guard()
  const [{ createLaunch, getTransactionEncoder }, { tradeRpc, signTransactions, sendAndConfirm }] =
    await Promise.all([import('../../vendor/pad-launch.js'), import('../wallet-tx.js')])
  guard()
  const { mint, dbc: pool, config, positions } = model
  const client = createLaunch({ rpc: tradeRpc(mint, owner), pool, config, positions })
  const result = await client.claimCreator(mint)
  guard()
  if (result.mint !== model.mint || result.owner !== owner) throw Object.assign(Error(), { code: 'WALLET' })
  if (!result.transactions.length) return false
  if (result.transactions.length !== 1) throw Error()
  status('model.sign')
  const [signed] = await signTransactions([getTransactionEncoder().encode(result.transactions[0])])
  guard()
  status('model.sending')
  const tx = await sendAndConfirm(signed, { signal })
  guard()
  if (!tx) throw Error()
  return true
}

