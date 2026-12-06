import type { SafetyRegionView } from 'lv-switchgear-sim-core';

/** Presentation only. Missing projections and possible sources never acquire a safe colour. */
export function projectSafetyRegionDisplay(view?: Readonly<SafetyRegionView>) {
    if (!view) return { voltageLabel: '未知（缺少区域投影）', tone: 'unknown' as const, sourceSummary: '尚无来源数据', groundSummary: '接地状态未知', dangerSummary: '危险状态未知' };
    const unknownGrounds = view.unknownGroundingIds ?? ['接地未知项字段缺失'];
    const uncertain = unknownGrounds.length > 0 || Object.values(view.terminalVoltages).some(value => value === 'UNKNOWN') || view.voltage === 'UNKNOWN' || view.uncertainBoundaries.length > 0 || view.reachableSources.some(path => path.certainty === 'POSSIBLE');
    return {
        voltageLabel: view.voltage === 'LIVE' ? '带电（模型事实）' : view.voltage === 'DEAD' ? '模型未检出供电；不是验电许可' : '未知',
        tone: view.dangerousOverlap ? 'danger' as const : uncertain ? 'unknown' as const : view.voltage === 'LIVE' ? 'energized' as const : view.groundedBy.length > 0 ? 'grounded' as const : 'unverified' as const,
        sourceSummary: view.reachableSources.length ? `${view.reachableSources.length}条可达/可能路径（全部列出）` : '当前模型无可达源记录；不等于现场验电合格',
        groundSummary: `${view.groundedBy.length ? `接地关联：${view.groundedBy.join('、')}` : '当前模型无确认接地记录；不是现场确认已撤地'}${unknownGrounds.length ? `；接地未知：${unknownGrounds.join('、')}` : ''}`,
        dangerSummary: view.dangerousOverlap ? '危险：供电与接地/访问条件重叠' : '模型未标危险重叠；不能据此确认安全',
    };
}
