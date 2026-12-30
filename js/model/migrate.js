import { S, cfg, t } from '../ui.js'

import { A } from '../acct.js'
import { prepareMigration, executeMigration } from '../platform.js'

export const migrationTitle = () => cfg.walletMigration ? 'Pool migration required' : t('model.migrate.automatic') ??
  (S.lang === 'zh' ? '自动迁移中' : 'Automatic migration in progress')

export function migrationHTML() {
  const note = t('model.migrate.paused') ?? (S.lang === 'zh'
    ? '联合曲线已完成。流动性迁入 Meteora DAMM v2 池后，交易将自动恢复。'
    : 'The bonding curve is complete. Trading resumes automatically once liquidity reaches the Meteora DAMM v2 pool.')
  return `<section class="card migrate" data-migrate data-state="pending" role="status">
    <h2>${migrationTitle()}</h2><p class="soft" data-migrate-status>${note}</p>
    ${cfg.walletMigration ? '<div class="wallet-migration"><p>Any wallet can sponsor the move to DAMM v2. The sponsor pays account rent and network fees and receives no tokens or refund.</p><button class="ghost" data-wallet>Connect wallet</button><button class="buy" data-review>Review migration cost</button><div data-details hidden><div>Fee payer</div><code data-payer></code><div>Mint</div><code data-mint></code><div>New DAMM v2 pool</div><code data-pool></code><strong data-charge></strong><button class="buy" data-approve>Approve in wallet</button><button class="ghost" data-dismiss>Cancel</button></div><p role="status" data-feedback></p></div>' : ''}</section>`
}

export function mountMigration(m, { readModel, apply }) {
  let stopped = false, timer
  const panel = cfg.walletMigration && document.querySelector('[data-migrate] .wallet-migration')
  const ctrl = new AbortController()
  if(panel){
    const el=s=>panel.querySelector('[data-'+s+']')
    const say=text=>el('feedback').textContent=text
    let job, revision=0
    function reset(){
      revision++
      job=null
      el('details').hidden=true
      el('wallet').hidden=!!A.on
      el('review').hidden=!A.on
      el('review').disabled=false
      el('approve').disabled=el('dismiss').disabled=false
      say('')
    }
    function display(item){
      if(item.pool!==m.dbc || item.config!==m.config || item.mint!==m.mint || item.payer!==A.address) throw Error()
      job=item
      el('review').hidden=true
      el('details').hidden=false
      for(const k of ['payer','mint'])el(k).textContent=item[k]
      el('pool').textContent=item.dammPool
      el('charge').textContent='Estimated cost: '+(Number(item.costLamports)/1e9).toFixed(9)+' SOL'
      say('Check the amount and destination in your wallet.')
    }
    async function run(confirm){
      const turn=++revision
      const current=()=>!stopped && panel.isConnected && turn===revision
      if(!A.on || (confirm && !job))return reset()
      el('review').disabled=el('approve').disabled=el('dismiss').disabled=true
      say(confirm?'Waiting for your wallet and the network…':'Checking the pool and estimating fees…')
      try{
        const result=confirm?await executeMigration(job,current):await prepareMigration(m.mint,current)
        if(!current())return
        if(!confirm && result.status!=='migrated')return display(result)
        job=null
        el('details').hidden=el('review').hidden=true
        say('Migration observed. Waiting for the pool to refresh…')
        await readModel()
      }catch(e){
        if(!current())return
        reset()
        say(e.code==='changed'?'Estimated cost changed. Review the new quote.':e.code==='rejected'?'Request canceled.':e.code==='pending'||e.code==='timeout'?'Confirmation pending. Check your wallet before trying again.':'Cannot verify the migration. Check your SOL balance and retry.')
      }finally{
        if(current())el('review').disabled=el('approve').disabled=el('dismiss').disabled=false
      }
    }
    document.addEventListener('account',reset,{signal:ctrl.signal})
    el('dismiss').onclick=reset
    el('review').onclick=()=>run(false)
    el('approve').onclick=()=>run(true)
    reset()
  }
  // 实时流断开时也要及时恢复交易。每次只等一个补读请求。
  async function poll() {
    if (!document.hidden) await readModel()
    if (!stopped) timer = setTimeout(poll, 5000)
  }
  if (!cfg.draft) timer = setTimeout(poll, 5000)
  else if (m.draftMigration === 'auto') timer = setTimeout(async () => {
    const { preview } = await import('../../data/migrate.js')
    if (!stopped) apply(preview(m, 'done'))
  }, 1500)
  return { destroy() { stopped = true; ctrl.abort(); clearTimeout(timer) } }
}
