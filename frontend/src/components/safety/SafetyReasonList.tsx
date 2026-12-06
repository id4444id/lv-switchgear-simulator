import type { FivePreventionEvaluation } from 'lv-switchgear-sim-core';

const CONCLUSIONS = { ALLOW: '允许', BLOCK: '闭锁', UNKNOWN: '未知', NOT_APPLICABLE: '不适用' };
const EVIDENCE = { VALID: '证据有效', MISSING: '缺少证据', STALE: '证据失效', UNKNOWN: '证据未知' };
export function SafetyReasonList({ evaluation }: { evaluation?: Readonly<FivePreventionEvaluation> | null }) {
    if (!evaluation) return <p role="status">尚无五防判定；未知不表示安全。</p>;
    return <div className="safety-reasons">
        <p role="status">判定：{CONCLUSIONS[evaluation.conclusion]}</p>
        {evaluation.diagnostics.length === 0 && <p>没有逐条诊断；此摘要不代替验电或现场许可。</p>}
        <ul aria-label="五防闭锁与依据">
            {evaluation.diagnostics.map((reason, index) => <li key={`${reason.ruleId}-${index}`}>
                <strong>{reason.prevention} · {CONCLUSIONS[reason.conclusion]}</strong>：{reason.message || '原因说明待补'}
                <div>依据：{reason.basis.statement || '依据说明待补'}</div>
                <div>原因代码：<code>{reason.reasonCode}</code>；规则：<code>{reason.ruleId}</code></div>
                <div>设备：{reason.deviceIds.join('、') || '未指定'}；区域：{reason.regionIds.join('、') || '未指定'}</div>
                <div>{reason.evidenceStatus ? EVIDENCE[reason.evidenceStatus] : '未提供证据状态'}；来源：{reason.basis.source === 'teaching' ? '教学规则' : reason.basis.source === 'unknown' ? '来源待核' : '参考资料'} · {reason.basis.referenceId || '待补'}</div>
                {reason.basis.page && <div>资料定位：{reason.basis.page}</div>}
                {reason.paths?.map((path, n) => <p key={`${path.sourceId}-${n}`}>相关源：{path.sourceId}（{path.certainty === 'POSSIBLE' ? '可能可达' : '确认可达'}），路径：{path.edgeIds.join(' → ') || '源所在节点'}</p>)}
            </li>)}
        </ul>
    </div>;
}
