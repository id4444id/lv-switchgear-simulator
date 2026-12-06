import type { FivePreventionConfig, FivePreventionId, OperationLogEntry, SafetyConclusion, SafetyRuntimeView } from 'lv-switchgear-sim-core';
const TARGETS: FivePreventionId[] = ['FP1','FP2','FP3','FP4','FP5'];

/** Report projection only. A snapshot, ALLOW or preview rejection is never an overall pass. */
export function projectSafetyReport(view: Readonly<SafetyRuntimeView>, definition: Readonly<FivePreventionConfig> | null, operations: readonly OperationLogEntry[], reviewAllowed = true) {
    if (!view.enabled) return { enabled: false as const, coverage: 'NOT_COVERED' as const, statement: '本课程未启用五防，不能判为五防通过。', targets: TARGETS.map(target => ({ target, coverage: 'NOT_ENABLED' as const })) };
    if (!reviewAllowed) return { enabled: true as const, coverage: 'WITHHELD_DURING_EXAM' as const, statement: '考核结束前不提供完整五防复盘、诊断轨迹和规则依据。', targets: TARGETS.map(target => ({ target, coverage: 'WITHHELD_DURING_EXAM' as const })) };
    if (!view.state.enabled || !definition) return { enabled: true as const, coverage: 'UNKNOWN' as const, statement: '五防事实或定义缺失，覆盖未知。', targets: TARGETS.map(target => ({ target, coverage: 'UNKNOWN_SCOPE' as const })) };
    const rules = definition.rules.filter(rule => (!rule.deviceIds.length || rule.deviceIds.some(id => view.deviceIds.includes(id))) && (!rule.regionIds.length || rule.regionIds.some(id => view.regionIds.includes(id))));
    const recorded = operations.flatMap(entry => entry.safety?.diagnostics ?? []);
    const sources = new Map<string, { origin: string; ruleId: string; prevention: FivePreventionId; deviceIds: string[]; regionIds: string[]; basis: typeof rules[number]['basis'] }>();
    for (const rule of rules) sources.set(`${rule.id}:${rule.basis.referenceId}`, { origin: 'configured-rule', ruleId: rule.id, prevention: rule.prevention, deviceIds: rule.deviceIds, regionIds: rule.regionIds, basis: rule.basis });
    for (const diagnostic of recorded) sources.set(`${diagnostic.ruleId}:${diagnostic.basis.referenceId}`, { origin: 'recorded-diagnostic', ruleId: diagnostic.ruleId, prevention: diagnostic.prevention, deviceIds: diagnostic.deviceIds, regionIds: diagnostic.regionIds, basis: diagnostic.basis });
    return structuredClone({
        enabled: true as const, coverage: 'TEACHING_SCOPE' as const,
        statement: '仅覆盖明确启用的虚拟教学设备与区域；拒绝不等于事故，模型无电不等于现场验电合格。',
        scope: { definitionVersion: definition.version, configDigest: view.state.configDigest, deviceIds: view.deviceIds, regionIds: view.regionIds, siteConfirmed: false as const },
        model: view.topology?.model ?? 'UNKNOWN', limitations: view.topology?.limitations ?? ['未提供模型限制，不推断完整。'],
        targets: TARGETS.map(target => {
            const observations = recorded.filter(item => item.prevention === target), configured = rules.filter(rule => rule.prevention === target);
            const counts: Record<SafetyConclusion, number> = { ALLOW: 0, BLOCK: 0, UNKNOWN: 0, NOT_APPLICABLE: 0 };
            for (const item of observations) counts[item.conclusion]++;
            const coverage = observations.length ? counts.NOT_APPLICABLE === observations.length ? 'NOT_APPLICABLE_OBSERVED' as const : 'RECORDED_SCOPE' as const : configured.length ? 'CONFIGURED_UNTESTED' as const : 'UNKNOWN_SCOPE' as const;
            return { target, coverage, counts, configuredRuleIds: configured.map(rule => rule.id), recordedRuleIds: [...new Set(observations.map(item => item.ruleId))], deviceIds: [...new Set(observations.flatMap(item => item.deviceIds))], regionIds: [...new Set(observations.flatMap(item => item.regionIds))] };
        }),
        rejectedAttempts: operations.filter(entry => entry.status === 'REJECTED' || entry.result === 'BLOCKED').map(entry => ({ timestamp: entry.timestamp, simTimeMs: entry.simTimeMs, action: entry.action, reasonCode: entry.reasonCode, message: entry.denyReason, diagnostics: entry.safety?.diagnostics ?? [], hasSafetyDiagnostics: !!entry.safety })),
        actualIncidents: view.state.incidents, sources: [...sources.values()],
    });
}
