// 旧交易快照与单开关测试需要明确关掉其余项目，不能继承上线的计费规则。
import settings from '../../config.json' with {type:'json'}

export const legacyFee={curveBps:settings.fee.curveBps}
for (const key of ['trading','migration','prepay','compute','api']) legacyFee[key]={enabled:false}
