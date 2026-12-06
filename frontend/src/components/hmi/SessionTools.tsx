import { useEffect, useState, useRef, useLayoutEffect } from 'react';
import type { ReplayComparison } from 'lv-switchgear-sim-core';
import { getSimBridge } from '../../bridge';
import { useToast } from '../../store';
import { saveSessionAsync, loadSessionAsync } from '../../store/sessionRepository';
import { createSessionImportGate, importSessionSelection, downloadSessionJson } from '../../store/sessionFiles';
import { OperationLogList } from './OperationLogList';
import type { ReviewOperation } from './reviewLabels';


/** 所有内容均从活动内核读取；恢复失败时保留当前训练。 */
export function SessionTools({ scenarioId, mode, onStopDemo, view = 'session' }: {
    scenarioId: string; mode: string; onStopDemo: () => void; view?: 'session' | 'checks' | 'services';
}) {
    const [, refresh] = useState(0);
    const [review, setReview] = useState(false);
    const [comparison, setComparison] = useState<ReplayComparison | null>(null);
    const toast = useToast();
    const bridge = getSimBridge();
    const [imports] = useState(createSessionImportGate);
    const mounted = useRef(false);
    const context = useRef({ scenarioId, mode });
    useLayoutEffect(() => {
        mounted.current = true; context.current = { scenarioId, mode };
        return () => { mounted.current = false; imports.invalidate(); };
    }, [imports, scenarioId, mode]);

    useEffect(() => {
        const unsubscribe = bridge.subscribe(() => refresh(n => n + 1));
        const timer = view === 'services' ? setInterval(() => refresh(n => n + 1), 1000) : undefined;
        return () => { unsubscribe(); clearInterval(timer); };
    }, [bridge, view]);
    const key = `lv-active-session:${scenarioId}:${mode}`;
    const run = (action: () => void) => {
        try { action(); } catch (error) { toast.error(error instanceof Error ? error.message : '会话操作失败'); }
    };
    const paused = bridge.isPaused();
    const checks = bridge.getChecks();
    const services = bridge.getServices();
    const canReview = mode !== 'exam' || bridge.isComplete();
    return <section className="session-tools" aria-label={{ session: '会话与复盘', checks: '作业检查', services: '物业服务' }[view]}>
        {view === 'session' && <><h3>会话管理</h3><div className="session-actions">
        <button className="sim-btn info" onClick={() => run(() => {
            onStopDemo();
            if (paused) bridge.resume(); else bridge.pause();
        })}>{paused ? '继续会话' : '暂停会话'}</button>
        <button className="sim-btn info" onClick={async () => {
            try {await saveSessionAsync(key,bridge.exportSession());if(mounted.current&&context.current.scenarioId===scenarioId&&context.current.mode===mode)toast.success('完整会话已保存至本机');}
            catch(error){if(mounted.current&&context.current.scenarioId===scenarioId&&context.current.mode===mode)toast.error(`本机保存失败，旧档保留。请点击“下载完整恢复文件”：${error instanceof Error?error.message:'存储不可用'}`);}
        }}>保存会话</button>
        <button className="sim-btn info" onClick={async () => {
            const epoch=bridge.getOperationEpoch();
            try {const saved=await loadSessionAsync(key,scenarioId,mode);if(!mounted.current||context.current.scenarioId!==scenarioId||context.current.mode!==mode||bridge.getOperationEpoch()!==epoch)return;if(!saved)throw Error('当前场景和模式暂无存档');bridge.restoreSession(saved);toast.success('已恢复存档，请点击继续会话');}
            catch(error){if(mounted.current&&context.current.scenarioId===scenarioId&&context.current.mode===mode)toast.error(error instanceof Error?error.message:'恢复失败');}
        }}>恢复存档</button>
        <button className="sim-btn info" disabled={!canReview} onClick={()=>run(()=>downloadSessionJson(bridge.exportSession(),`complete-session-${scenarioId}-${Date.now()}.json`))}>下载完整恢复文件</button>
        <p className="workspace-note">完整恢复文件上限128 MiB；快速缓存4 MiB。完整本机存档使用浏览器数据库，保存或导出均保留全部事件与证据。</p>
        </div><label className="session-import" style={{ display: 'block', marginTop: 8 }}>导入完整恢复 / 审查 JSON
            <input type="file" accept="application/json,.json" onChange={async event => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (!file) { imports.invalidate(); return; }
                const epoch = bridge.getOperationEpoch();
                const scopeCurrent = () => mounted.current && context.current.scenarioId === scenarioId && context.current.mode === mode;
                const request = imports.begin(() => scopeCurrent() && bridge.getOperationEpoch() === epoch);
                await importSessionSelection(file, request, {
                    restore: saved => bridge.restoreSession(saved), scopeCurrent,
                    // restore itself pauses the session; no mutation of the old course before validation.
                    success: () => toast.success('会话已导入，请点击继续会话'),
                    error: error => toast.error(error instanceof Error ? error.message : '导入失败，当前会话已保留'),
                    settle: () => { input.value = ''; },
                });
            }} />
        </label></>}
        {view === 'checks' && checks.some(check => check.deviceId?.startsWith('VLOAD_')) && <div><h3>虚拟支路复电</h3><p className="workspace-note">将原资料的支路复位映射为教学开关操作，不代表现场脱扣复位或实际接线。</p>
            {Object.entries(bridge.getState().switches).filter(([id]) => id.startsWith('VBR_') && checks.some(check => check.deviceId === id.replace('VBR_', 'VLOAD_'))).map(([id, state]) => {
                const type = state.contact === 'CLOSED' ? 'SWITCH_OFF' : 'SWITCH_ON';
                const allowed = bridge.checkActionAllowed({ type, deviceId: id });
                return <div className="check-row" key={id}><span>{id.replace('VBR_', '')}（虚拟） · {state.contact === 'CLOSED' ? '闭合' : '断开'}</span>
                    <button disabled={paused || !allowed.allowed} title={allowed.message} onClick={() => run(() => {
                        const result = bridge.dispatch({ type, deviceId: id });
                        if (!result.success) toast.error(result.message || '操作失败'); else toast.success('虚拟支路状态已更新');
                    })}>{state.contact === 'CLOSED' ? '断开' : '复电'}</button></div>;
            })}</div>}
        {view === 'checks' && checks.length > 0 && <div><h3>作业检查与确认</h3>{checks.map(check => <div className="check-row" data-check-id={check.id} key={check.id}>
            <span title={check.invalidationReason ?? (check.valid ? '检查结果仍有效' : '尚未提交独立检查')}>
                {check.title} {check.valid ? '✓ 有效' : check.evidenceState === 'STALE' ? `已失效：${check.invalidationReason ?? '需重新核对'}` : '未检查'}
            </span>
            <button disabled={paused || check.valid} onClick={() => run(() => {
                const result = bridge.submitCheck(check.id);
                if (result.accepted) toast.success(result.message); else toast.error(result.message);
            })}>检查确认</button>
        </div>)}</div>}
        {view === 'services' && services.length > 0 && <div><h3>物业服务（教学负荷）</h3>{services.map(service => <p className={`service-row ${service.status.toLowerCase()}`} data-service-id={service.branchId} key={service.branchId}>
            {service.label}：{{ AVAILABLE: '可用', INTERRUPTED: '中断', PENDING_RECOVERY: '恢复中', SUPPLIED: '供电可用' }[service.status]}
            {service.pendingReason === 'CONFIRMATION_REQUIRED' && '，等待恢复条件确认'}
            {service.pendingReason === 'RESTART_REQUIRED' && '，等待设备重启'}
            {service.canConfirm && <button disabled={paused} onClick={() => run(() => {
                const result = bridge.serviceOperation(service.branchId, 'confirm');
                if (!result.success) toast.error(result.message); else toast.success(result.message);
            })}>确认恢复条件</button>}
            {service.canRestart && <button disabled={paused} onClick={() => run(() => {
                const result = bridge.serviceOperation(service.branchId, 'restart');
                if (!result.success) toast.error(result.message); else toast.success(result.message);
            })}>重启设备</button>}
            {service.recoveryRemainingMs !== undefined && `，剩余 ${Math.ceil(service.recoveryRemainingMs / 1000)} 秒`}
        </p>)}</div>}
        {view === 'session' && <button className="sim-btn info" disabled={!canReview} onClick={() => setReview(value => !value)}>{review ? '收起复盘' : '查看核心复盘'}</button>}
        {view === 'session' && canReview && <div>
            <button className="sim-btn info" onClick={() => run(() => setComparison(bridge.compareRecordedSession()))}>运行完整会话重放核对</button>
            {comparison && <p role="status">
                {{ VERIFIED: '已核对一致', MISMATCH: '重放存在差异', INCOMPLETE: '记录不完整，无法证明一致' }[comparison.status]}
                {comparison.reason && `：${comparison.reason}`}
                {comparison.firstDifference && `；首个差异：事件 ${comparison.firstDifference.sequence ?? '未知'}，字段 ${comparison.firstDifference.field}`}
                <small>（核对的是点击时的会话快照）</small>
            </p>}
        </div>}
        {review && canReview && (() => {
            const report = bridge.getReport() as unknown as { operations?: ReviewOperation[] };
            return <div>
                <h3>核心复盘（最近 20 条）</h3>
                <OperationLogList operations={report.operations} maxItems={20} />
                <details style={{ marginTop: 6 }}>
                    <summary style={{ fontSize: 12, cursor: 'pointer' }}>诊断详情（原始 JSON）</summary>
                    <pre style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 11 }}>{JSON.stringify(report, null, 2)}</pre>
                </details>
            </div>;
        })()}
    </section>;
}
