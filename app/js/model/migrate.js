import { S, cfg, t } from '../ui.js'

export const migrationTitle = () => t('model.migrate.automatic') ??
  (S.lang === 'zh' ? '自动迁移中' : 'Automatic migration in progress')

export function migrationHTML() {
  const note = t('model.migrate.paused') ?? (S.lang === 'zh'
    ? '联合曲线已完成。流动性迁入 Meteora DAMM v2 池后，交易将自动恢复。'
    : 'The bonding curve is complete. Trading resumes automatically once liquidity reaches the Meteora DAMM v2 pool.')
  return `<section class="card migrate" data-migrate data-state="pending" role="status">
    <h2>${migrationTitle()}</h2><p class="soft" data-migrate-status>${note}</p></section>`
}

export function mountMigration(m, { readModel, apply }) {
  let stopped = false, timer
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
  return { destroy() { stopped = true; clearTimeout(timer) } }
}
