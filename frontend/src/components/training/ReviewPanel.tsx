import { downloadSessionJson,downloadReportJson } from '../../store/sessionFiles';
import { useEffect, useState } from 'react';
import type { SimBridge } from '../../bridge';
import { getSimBridge } from '../../bridge';
import { useToast } from '../../store';
import { OperationHistory, StateChangeAlert } from '../hmi';
import type { OperationRecord, StateChange } from '../hmi';
import { OperationLogList } from '../hmi/OperationLogList';
import { SessionTools } from '../hmi/SessionTools';

const JOURNAL_LABELS:Record<string,string>={OBSERVATION:'现场检查',DIAGNOSIS:'提交判断',DISPOSITION:'授权处置',VERIFICATION:'终点复核',MODEL_SETTING:'调整虚拟教学档位',TEACHING_OBSERVATION:'教学测量',SERVICE_CONFIRM:'确认服务条件',SERVICE_RESTART:'重启服务',CASE_READ:'阅读报告',CASE_CONCLUSION:'提交资料结论',TOOL_REPLACEMENT:'更换教学工具'};
const PREVENTION_LABELS = { FP1: '防误分合', FP2: '防带负荷隔离', FP3: '防带电接地', FP4: '防带接地送电', FP5: '防误入带电间隔' };
const INCIDENT_LABELS: Record<string, string> = { LIVE_GROUND: '带电与接地重叠', LIVE_ACCESS: '带电访问', UNKNOWN_BOUNDARY: '未知边界', SOURCE_PARALLEL: '电源并列' };
const ATTRIBUTION_LABELS = { USER_ACTION: '用户动作', EXTERNAL_SUPPLY: '外部来电', DEVICE_FAULT: '设备故障' };
type Report = ReturnType<SimBridge['getReport']>;
function currentReport(): Report | null { try { return getSimBridge().getReport(); } catch { return null; } }
export function ReviewPanel({ view, active, scenarioId, mode, operations, changes, onDismissChange, onCompleteChange }: {
    view: 'history' | 'tools'; active: boolean; scenarioId: string; mode: string; operations: OperationRecord[]; changes: StateChange[];
    onDismissChange: (id: string) => void; onCompleteChange: (id: string) => void;
}) {
    const bridge=getSimBridge();
    const scope=`${scenarioId}/${mode}/${bridge.getDiagnosticSessionKey()}`;
    const [published,setPublished]=useState<{scope:string;report:Report|null;history:ReturnType<SimBridge['getCoreHistory']>}|null>(null);
    const report=published?.scope===scope?published.report:null;
    const history=published?.scope===scope?published.history:[];
    const toast = useToast();
    useEffect(() => {
        if (!active) return;
        let mounted=true,frame:number|null=null,task:ReturnType<typeof setTimeout>|null=null;
        const schedule=()=>{
            if(frame!==null||task!==null)return;
            // Let the command's subscribers commit and paint their acknowledgement first.
            frame=requestAnimationFrame(()=>{frame=null;task=setTimeout(()=>{
                task=null;if(!mounted)return;
                setPublished({scope:`${scenarioId}/${mode}/${bridge.getDiagnosticSessionKey()}`,report:view==='tools'?currentReport():null,history:view==='history'?bridge.getCoreHistory().filter(operation=>!['FAULT_INJECT','FAULT_CLEAR','SAFETY_FAULT_INJECT','SAFETY_FAULT_CLEAR'].includes(operation.action.type)).map(operation=>{const sanitized={...operation};delete sanitized.stateSnapshot;delete sanitized.changes;return sanitized;}).slice(-20):[]});
            },0);});
        };
        schedule();const unsubscribe=bridge.subscribe(schedule);
        return()=>{mounted=false;unsubscribe();if(frame!==null)cancelAnimationFrame(frame);if(task!==null)clearTimeout(task);};
    }, [active,view,scenarioId,mode,bridge]);
    const canReview = mode !== 'exam' || Boolean(report?.complete && bridge.isComplete());
    const exportReport = () => {
        try {
            const latest=currentReport();if(!latest)throw new Error('当前会话报告暂不可用');
            downloadReportJson(latest, `training-report-${scenarioId}-${Date.now()}.json`);
            toast.success('已发起复盘报告下载');
        } catch (error) { toast.error(error instanceof Error ? error.message : '报告导出失败，当前会话未改变'); }
    };
    if (view === 'tools') return <div className="review-panel">
        <SessionTools view="session" scenarioId={scenarioId} mode={mode} onStopDemo={() => getSimBridge().courseControl('PAUSE')} />
        <button className="sim-btn info" disabled={!report} onClick={exportReport}>导出复盘报告</button>
        <p className="workspace-note">学员报告仅含已检查、已提交的证据链。完整审查档与恢复档包含引擎真值，考核进行中不开放审查导出。</p>
        <button className="sim-btn info" disabled={!canReview} onClick={()=>{try{downloadSessionJson(getSimBridge().getAuditReport(),`audit-${Date.now()}.json`);}catch(error){toast.error(error instanceof Error?error.message:'审查档导出失败');}}}>导出完整审查档</button>
        {!!report?.timeline.length && <details><summary>寻障证据时间线（{report.timeline.length}）</summary><ol>{report.timeline.slice(-100).map((entry,index)=><li key={index}>仿真 {(entry.simTime/1000).toFixed(1)} s · {String('targetId' in entry ? entry.targetId ?? '本次会话' : '本次会话')} · {JOURNAL_LABELS[entry.kind]??'操作记录'}{'evidenceIds' in entry && Array.isArray(entry.evidenceIds)?` · 引用 ${entry.evidenceIds.join('、')}`:''}{'pointId' in entry?` · ${entry.pointId}${'quality' in entry ? ` · ${String(entry.quality)}` : ''}`:''}</li>)}</ol><p>页面显示最近100条；完整学员报告保留全部记录。</p></details>}
        {canReview && report?.assessment && <section className="assessment-report" aria-label="课程评分报告"><h3>课程评分</h3>
            {report.assessment.applicability==='NOT_ASSESSED' ? <p>模型实验，不计课程考核分。</p> : (report.assessment.applicability==='DEMONSTRATION'||report.mode==='demo')?<p>示范操作 · 不计考试成绩</p> : <p>{report.assessment.score} 分 · {report.assessment.passed ? '通过' : '未通过'}</p>}
            {report.assessment.applicability!=='NOT_ASSESSED' && report.assessment.failureReasons.length > 0 && <ul>{report.assessment.failureReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
            {'breakdown' in report.assessment && <details><summary>寻障分项评分</summary><ul>{Object.entries(report.assessment.breakdown).map(([id,part])=><li key={id}>{({riskControl:'风险控制',evidence:'证据',localization:'定位',disposition:'处置',verification:'复核',service:'服务'} as Record<string,string>)[id]}：{part.applicable?`${part.earned}/${part.maximum}`:'本课不适用'}</li>)}</ul></details>}
            <details><summary>扣分明细（{report.assessment.penaltyTrail.length}）</summary><ol>{report.assessment.penaltyTrail.map(penalty => <li key={penalty.eventId}>{penalty.reason}：−{penalty.penalty} 分</li>)}</ol></details>
        </section>}
        {canReview && report?.safety && <section aria-label="五防覆盖与事故报告" className="safety-report">
            <h3>五防覆盖与事故</h3><p>{report.safety.statement}</p>
            {report.safety.coverage !== 'TEACHING_SCOPE' && <p>FP1 / FP2 / FP3 / FP4 / FP5：{report.safety.coverage === 'NOT_COVERED' ? '未启用' : '覆盖未知'}。</p>}
            {report.safety.coverage === 'TEACHING_SCOPE' && <>
                <p>教学区域：{report.safety.scope.regionIds.join('、')}；现场未核。</p>
                <p>以下仅列配置和实际命令诊断范围；ALLOW不等于整防合格，不适用仅指记录中的动作/设备。</p>
                <ul>{report.safety.targets.map(target => <li key={target.target}>{target.target} · {PREVENTION_LABELS[target.target]}：{({ RECORDED_SCOPE: '已记录诊断范围（非整防通过）', CONFIGURED_UNTESTED: '已配置、尚无对应诊断', UNKNOWN_SCOPE: '覆盖未知', NOT_APPLICABLE_OBSERVED: '记录动作不适用' })[target.coverage]}；允许 {target.counts.ALLOW} / 闭锁 {target.counts.BLOCK} / UNKNOWN {target.counts.UNKNOWN} / 不适用 {target.counts.NOT_APPLICABLE}</li>)}</ul>
                <p>被拒尝试 {report.safety.rejectedAttempts.length} 条；实际事故 {report.safety.actualIncidents.length} 条。两者分别记录。</p>
                <ul>{report.safety.actualIncidents.map(incident => <li key={incident.id}>{INCIDENT_LABELS[incident.kind] ?? `未知事故类型（${incident.kind}）`} · {incident.regionId} · {ATTRIBUTION_LABELS[incident.attribution]} · {incident.status === 'ACTIVE' ? '未解除' : incident.status === 'RESOLVED' ? '已解除' : '状态未知'}<details><summary>实际源路径</summary><ul>{incident.sourcePaths.map((source, index) => <li key={`${source.sourceId}-${index}`}>{source.sourceId}：{source.edgeIds.join(' → ') || '源所在节点'}（{source.certainty === 'CONFIRMED' ? '确认可达' : '可能可达'}）</li>)}</ul></details></li>)}</ul>
                <details><summary>拒绝原因与资料来源</summary><ul>{report.safety.rejectedAttempts.map((attempt, index) => <li key={index}>{attempt.reasonCode ?? '原因码未提供'}：{attempt.message ?? '拒绝说明未提供'}</li>)}</ul>
                    <ul>{report.safety.sources.map(source => <li key={source.ruleId}>{source.prevention} · {source.ruleId}：{source.basis.statement}（{source.basis.referenceId}；{source.basis.source === 'teaching' ? '教学规则' : source.basis.source === 'unknown' ? '来源待核' : '参考资料'}）</li>)}</ul></details>
                <p>{report.safety.limitations.join('；')}</p>
            </>}
        </section>}
        {mode !== 'exam' && <section className="simulation-buttons"><h3>教员情境控制</h3><p className="workspace-note">操作会改变本次训练的供电状态。</p>
            <button className="sim-btn danger" onClick={() => { getSimBridge().simulateUtilityLoss('BOTH'); toast.warning('市电双路失压'); }}>模拟双路失电</button>
            <button className="sim-btn success" onClick={() => { getSimBridge().simulateGeneratorStart(); toast.info('柴油发电机启动中'); }}>启动发电机</button>
            <button className="sim-btn info" onClick={() => { getSimBridge().simulateUtilityRestore('BOTH'); toast.success('市电已恢复'); }}>恢复市电</button>
        </section>}
    </div>;
    return <div className="review-panel workspace-events">
        <OperationHistory operations={operations} maxItems={30} />
        <h3>内核操作流水（含柜内机构）</h3><p className="workspace-note">记录操作尝试与结果；操作流水不等于完整重放验证，重放对账请使用工具页。</p>
        <OperationLogList operations={history} maxItems={20} />
        <h3>状态变化</h3><p className="workspace-note">以下是历史事件，当前设备状态以操作面板为准。</p>
        {changes.length === 0 && <p className="workspace-note">暂无状态变化</p>}
        <StateChangeAlert changes={changes} onDismiss={onDismissChange} onComplete={onCompleteChange} autoCompleteDelay={2000} />
    </div>;
}
