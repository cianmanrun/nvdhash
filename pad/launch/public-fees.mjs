// 只公开计费参数。机器签收大小、按指纹核准的清单和关闭的规则不进网页配置。
export function publicFees({ curveBps, trading, migration, prepay }) {
  const fee = {}
  if (trading?.enabled) {
    // 两个程序都先收走交易费的 20%，剩余部分再按整数比例分配。
    fee.trading = {
      totalPct: curveBps / 100, protocolPct: curveBps * 20 / 10000,
      creatorPct: curveBps * 80 * trading.creatorPct / 1000000,
      platformPct: curveBps * 80 * trading.platformPct / 1000000
    }
  }
  if (migration?.enabled) fee.migration = { feePct: migration.feePct, platformPct: migration.platformPct }
  if (prepay?.enabled) fee.prepay = { days: prepay.days, lamportsPerGbDay: prepay.lamportsPerGbDay }
  return fee
}
