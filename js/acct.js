// 草稿不调用浏览器钱包，正式页不加载模拟账户。
import { cfg } from './ui.js'
const m = await (cfg.draft ? import('./account.js') : import('./view-account.js'))
export const { A, solBal, held, value, connect, disconnect, resume, place, cancel, deposit, withdraw, phrase, walletBal, wallets, backedUp, setBackedUp, restore, merge, refresh } = m
export const { activeWallet, draftWallet } = m
