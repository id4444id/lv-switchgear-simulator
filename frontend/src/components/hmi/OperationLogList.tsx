import { operationTarget, describeOperation, describeResult, FIELD_LABELS, fieldValue, type ReviewOperation } from './reviewLabels';

/**
 * 内核操作流水列表（K-01 / K-02）。
 * “工具 → 核心复盘”和“记录”页签共用同一套中文映射，避免两处口径分叉。
 */
export function OperationLogList({ operations, maxItems = 20 }: { operations?: ReviewOperation[]; maxItems?: number }) {
    const list = (operations ?? []).slice(-maxItems).reverse();
    if (list.length === 0) return <p className="workspace-note">暂无操作记录</p>;
    return <ol className="review-list" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 4 }}>
        {list.map((op, index) => {
            const deviceId = operationTarget(op);
            const allowed = op.status ? !['REJECTED', 'ERROR', 'CANCELLED'].includes(op.status) : op.result !== 'BLOCKED';
            const outcome = describeResult(op);
            const changes = (op.changes ?? []).map(change => {
                const field = change.field ?? '';
                const before = change.before === undefined ? '初始' : fieldValue(field, change.before);
                return `${FIELD_LABELS[field] ?? field}：${before} → ${fieldValue(field, change.after)}`;
            }).join('；');
            return <li key={`${op.timestamp ?? index}-${index}`} style={{ padding: '4px 6px', borderLeft: `3px solid ${allowed ? '#22c55e' : '#ef4444'}`, background: 'rgba(148,163,184,0.08)', borderRadius: 4 }}>
                <div style={{ fontSize: 12 }}>
                    <strong>{deviceId}</strong> · {describeOperation(op)} · {outcome}
                    {op.simTimeMs !== undefined && <span style={{ opacity: 0.7 }}> · 仿真 {Math.round(op.simTimeMs / 1000)}s</span>}
                    {op.noChange && <span style={{ opacity: 0.7 }}>（未改变设备状态）</span>}
                </div>
                {changes && <div style={{ fontSize: 11, opacity: 0.85 }}>{changes}</div>}
                {!allowed && op.denyReason && <div style={{ fontSize: 11, color: '#f87171' }}>原因：{op.denyReason}</div>}
            </li>;
        })}
    </ol>;
}
