import {useInspectionFocus} from '../../store/inspectionFocus';
import {diagnosticReading} from './diagnosticLabels';
import { useState } from 'react';
import type { DiagnosisConclusion, DiagnosisSubmission, VerificationResult } from 'lv-switchgear-sim-core';
import { getSimBridge } from '../../bridge';
import { useCabinetState } from '../../hooks/useCabinetState';
import './diagnostics.css';

const checks = {
    'observe-indicator': '检查面板指示',
    'check-control-power': '检查控制电源',
    'read-protection': '读取保护指示',
    'confirm-position': '核对机构位置',
};

export interface DiagnosticCheckRecord {
    id: string;
    deviceId: string;
    check: string;
    simTime: number;
    success: boolean;
    message: string;
}
export interface DiagnosticDraft {
    deviceId: string;
    hypothesis: string;
    evidenceIds: string[];
    checks: DiagnosticCheckRecord[];
}
export interface DiagnosticWorkspaceProps {
    deviceId: string;
    onSubmitDiagnosis?: (draft: DiagnosticDraft) => { success: boolean; message: string };
    onRequestRepair?: (draft: DiagnosticDraft) => { success: boolean; message: string };
}

/** 检查回执只是本页记录；正式证据及维修授权由桥接接口接入。 */
export function DiagnosticWorkspace(props: DiagnosticWorkspaceProps) {
    return getSimBridge().isDiagnosticEnabled() ? <FormalDiagnosticWorkspace key={props.deviceId} deviceId={props.deviceId} /> : <LegacyDiagnosticWorkspace key={props.deviceId} {...props} />;
}

function LegacyDiagnosticWorkspace({ deviceId, onSubmitDiagnosis, onRequestRepair }: DiagnosticWorkspaceProps) {
    const bridge = getSimBridge();
    const [records, setRecords] = useState<DiagnosticCheckRecord[]>([]);
    const [hypothesis, setHypothesis] = useState('');
    const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
    const [feedback, setFeedback] = useState('');
    const paused = bridge.isPaused();
    const symptoms = bridge.getDeviceSymptoms(deviceId);
    const draft = { deviceId, hypothesis: hypothesis.trim(), evidenceIds, checks: records };
    const performCheck = (check: string) => {
        const simTime = bridge.getSimTime();
        const result = bridge.checkDeviceFault(deviceId, check);
        const record: DiagnosticCheckRecord = {
            id: `CHECK-${records.length + 1}`, deviceId, check, simTime,
            success: result.success, message: result.message ?? '未提供检查结果，请补充检查。',
        };
        setRecords(previous => [...previous, record]);
        setFeedback(`${checks[check as keyof typeof checks]}：${record.message}`);
    };
    const canSubmit = !paused && draft.hypothesis.length > 0 && evidenceIds.length > 0;
    return <section className="diagnostic-workspace" aria-label="设备诊断工作台">
        <h3>诊断工作台</h3>
        <p>检查设备：<strong>{deviceId}</strong></p>
        <p className="console-note">从现场现象开始检查；正常设备也可检查。没有异常提示不代表已排除故障。</p>
        {symptoms.map((item, index) => <p key={index} className="fault-symptom">现场现象：{item.symptom}</p>)}
        <div className="check-actions">{Object.entries(checks).map(([id, label]) => <button key={id} disabled={paused} onClick={() => performCheck(id)}>{label}</button>)}</div>
        {paused && <p className="console-note">会话已暂停，请继续会话后检查或提交。</p>}
        <details open className="diagnostic-records">
            <summary>检查回执（{records.length}）</summary>
            <p className="console-note">时间为仿真时刻；回执只保存在当前页面，尚未接入正式证据有效期与存档。</p>
            {records.length === 0 ? <p>尚无检查回执。先选择一项检查，再引用结果支持判断。</p> : <ol>{records.map(record => <li key={record.id}>
                <label><input type="checkbox" checked={evidenceIds.includes(record.id)} disabled={!record.success} onChange={event => setEvidenceIds(previous => event.target.checked ? [...previous, record.id] : previous.filter(id => id !== record.id))} />
                    引用 {record.id} · {record.deviceId} · {checks[record.check as keyof typeof checks]}</label>
                <p><time>仿真 {(record.simTime / 1000).toFixed(1)} 秒</time> · {record.success ? '检查完成' : '检查未完成'}</p>
                <p>{record.message}</p>
            </li>)}</ol>}
        </details>
        <label className="diagnostic-hypothesis">诊断假设与待排除原因
            <textarea value={hypothesis} onChange={event => setHypothesis(event.target.value)} rows={3} placeholder="写明可能原因、支持证据，以及还需排除什么。" />
        </label>
        <p>已引用：{evidenceIds.length ? evidenceIds.join('、') : '尚未选择检查回执'}</p>
        <div className="check-actions">
            <button disabled={!canSubmit || !onSubmitDiagnosis} onClick={() => onSubmitDiagnosis && setFeedback(onSubmitDiagnosis(draft).message)}>提交诊断</button>
            <button disabled={!canSubmit || !onRequestRepair} onClick={() => onRequestRepair && setFeedback(onRequestRepair(draft).message)}>申请授权处置</button>
        </div>
        {(!onSubmitDiagnosis || !onRequestRepair) && <p className="console-note">正式诊断提交与授权处置接口尚未接入；当前填写内容为草稿，不计作诊断通过或维修完成。</p>}
        <details><summary>处置后如何复核</summary><p>处置后重新检查相关指示、电源与机构位置，引用新的检查结果；再核对供电路径和受影响服务。保护复位、根因处置与服务恢复需要分别确认。</p></details>
        <p role="status" aria-live="polite">{feedback}</p>
    </section>;
}


const formalChecks: Record<string, string> = {
    'control-power': '检查控制电源', 'charge-motor': '检查储能电机', 'protection': '读取保护条件',
    position: '核对机构位置', 'spring-energy': '检查弹簧储能', 'service-status':'检查物业服务状态', 'trip-state':'检查机械脱扣与复位状态', 'voltage-tool-condition':'检查验电工具状态', 'voltage-test-status':'读取正式验电结论',
};
const causes = [
    { value:'serviceRecovery',label:'供电已恢复，服务仍待确认或重启',conclusion:'NORMAL_INTERLOCK' },
    { value: 'controlPower', label: '控制电源异常', conclusion: 'DEVICE_FAULT' },
    { value: 'chargeMotor', label: '储能电机异常', conclusion: 'DEVICE_FAULT' },
    { value: 'voltageTool', label: '验电工具异常，停止检测并转交', conclusion: 'DEVICE_FAULT' },
    { value: 'protection', label: '保护持续条件，需交接', conclusion: 'HANDOFF' },
    { value: 'normalInterlock', label: '正常操作条件未满足', conclusion: 'NORMAL_INTERLOCK' },
    ...['supplyEvent','supplyDeviation','phasePath','unbalancedLoad','neutralConnection','thermalLoad','coolingControl','ambientCondition','measurementQuality','localConnection','normalObservation','professionalHandoff','upstreamBoundary','localBoundary','generatorReadiness','atsOutput','positionBoundary','feedbackBoundary','mechanismBoundary','caseHandoff'].map(value=>({value,label:({supplyEvent:'供电历史事件',supplyDeviation:'持续供电偏差',phasePath:'相线供电路径',unbalancedLoad:'虚拟负荷分配',neutralConnection:'中性线连接',thermalLoad:'负荷与温升',coolingControl:'冷却控制',ambientCondition:'环境工况',measurementQuality:'测量质量',localConnection:'局部连接发热',normalObservation:'本次未发现异常',professionalHandoff:'限定安全边界并专业交接',upstreamBoundary:'上游供电边界',localBoundary:'本区域供电路径',generatorReadiness:'发电机运行与就绪',atsOutput:'ATS输出路径',positionBoundary:'机构与位置条件',feedbackBoundary:'反馈与实际位置不一致',mechanismBoundary:'机构状态需专业复核',caseHandoff:'材料与待核范围交接'} as Record<string,string>)[value],conclusion:'HANDOFF' as DiagnosisConclusion})),
    { value: 'undetermined', label: '证据不足，暂不定因', conclusion: 'INSUFFICIENT_EVIDENCE' },
] satisfies { value: string; label: string; conclusion: DiagnosisConclusion }[];
const qualities = { VALID: '有效观测', UNKNOWN: '未知', FAILED: '失败', STALE: '已过期' };
const diagnosticMessages: Record<string, string> = {
    SUPPLIED:'已有供电，服务尚未恢复',PENDING_RECOVERY:'等待服务确认、重启或恢复延时',INTERRUPTED:'服务中断',
    SUPPORTED: '现有证据支持该判断', INSUFFICIENT: '证据不足', CONTRADICTED: '现有证据与该判断矛盾',
    MAINTENANCE_CONDITION_REQUIRED: '尚未满足操作许可、隔离及访问条件，当前不能处置',
    UNKNOWN_MAINTENANCE_ACTION: '当前设备不支持此项处置', MAINTENANCE_ROLE_DENIED: '当前角色无权执行此项处置',
    SUPPORTED_DIAGNOSIS_REQUIRED: '请先提交有充分证据支持的诊断',
    CURRENT_TARGET_EVIDENCE_REQUIRED: '请补充当前设备所需的有效检查证据',
    DIAGNOSIS_EVIDENCE_STALE: '原诊断证据已失效，请重新检查并提交诊断',
    DIAGNOSIS_COMPONENT_MISMATCH: '处置部件与诊断原因不一致，请核对',
    NO_MATCHING_REPAIRABLE_CAUSE: '未找到与该处置相符的可维修原因，请重新核对',
    MAINTENANCE_COMMIT_ADAPTER_REQUIRED: '当前尚未接通维修执行能力，请转交处理',
    SAFE_HANDOFF_PLANNED: '安全交接已记录，请继续复核', MAINTENANCE_PLANNED: '处置已执行，请使用新证据复核',
    VERIFIED: '复核请求已通过，请查看当前复核状态', FRESH_EVIDENCE_AND_ENDPOINT_REQUIRED: '请补充处置后的新证据，并确认所选恢复或交接终点',
    INVALID_DIAGNOSIS_SUBMISSION: '诊断内容不完整，请检查所填信息',
    INVALID_DIAGNOSIS_EVIDENCE_REFERENCE: '引用的证据不可用，请重新选择',
    DIAGNOSTICS_DISABLED: '当前课程未启用正式诊断', SESSION_PAUSED: '会话已暂停，请继续后操作',
    SERVICEABLE: '工具可用（不代表验电合格）', FAULTED: '工具故障', DEAD_VERIFIED: '规定区域正式验电已合格', LIVE: '检测发现带电', AVAILABLE: '可用', UNAVAILABLE: '不可用', NORMAL: '正常', PERSISTENT_CONDITION: '持续保护条件',
    CONNECTED: '连接位置', TEST: '试验位置', DISCONNECTED: '断开位置', CHARGED: '已储能', DISCHARGED: '未储能', TRIPPED: '已脱扣，待机械复位', NOT_TRIPPED: '机械脱扣已复位',
};
function diagnosticMessage(message: string): string {
    return diagnosticMessages[message] ?? (/^[A-Z][A-Z0-9_]*(?::.*)?$/.test(message) ? '当前操作未完成，请核对检查结果、证据与操作条件' : message);
}
function resultMessage(result: unknown): string {
    return typeof result === 'object' && result !== null && 'message' in result && typeof result.message === 'string' ? diagnosticMessage(result.message) : '未返回操作结果，请检查会话状态。';
}
function FormalDiagnosticWorkspace({ deviceId }: { deviceId: string }) {
    const bridge = getSimBridge();
    const focused=useInspectionFocus();
    useCabinetState(deviceId);
    const causeOptions=[...causes,...bridge.getDiagnosticCauseOptions(deviceId).filter(option=>!causes.some(item=>item.value===option.value))];
    const view = bridge.getDiagnosticView(deviceId);
    const records = view?.evidence ?? [];
    const diagnoses = view?.diagnoses ?? [];
    const progress = view?.progress;
    const latestDiagnosis = diagnoses.at(-1);
    const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
    const [counterEvidenceIds, setCounterEvidenceIds] = useState<string[]>([]);
    const [scope, setScope] = useState(deviceId);
    const [draftCause, setCause] = useState<string | null>(null);
    const cause = draftCause ?? latestDiagnosis?.submission.causeCategory ?? 'undetermined';
    const diagnosis = [...diagnoses].reverse().find(item => item.submission.causeCategory === cause);
    const usableEvidenceIds = evidenceIds.filter(id => records.some(record => record.id === id && record.usable));
    const usableCounterEvidenceIds = counterEvidenceIds.filter(id => records.some(record => record.id === id && record.usable) && !usableEvidenceIds.includes(id));
    const [notes, setNotes] = useState('');
    const [chosenConclusion,setConclusion]=useState<DiagnosisConclusion|null>(null);
    const feedbackVisible=bridge.isAssessmentFeedbackVisible();
    const [endpoint, setEndpoint] = useState<VerificationResult['endpoint']>('DEVICE_READY');
    const [feedback, setFeedback] = useState('');
    const [page,setPage]=useState(0);
    const [diagnosisPage,setDiagnosisPage]=useState(0);
    const visibleRecords=records.slice(page*50,page*50+50);
    const pageCount=Math.max(1,Math.ceil(records.length/50));
    const paused = bridge.isPaused();
    const checkOptions=bridge.getDiagnosticCheckOptions(deviceId);
    const pointLabels=new Map(checkOptions.map(point=>[point.pointId,point.label]));
    const configuredChecks = new Set(checkOptions.map(point=>point.checkItem));
    const dispositions=bridge.getDiagnosticDispositions(deviceId);
    const disposition=dispositions.find(item=>item.componentId===cause);
    const observe = (pointId: string) => {
        const result = bridge.observeDiagnosticPoint(deviceId, pointId);
        setFeedback(resultMessage(result));
    };
    const submit = () => {
        if (!scope.trim()) return;
        const selected = causeOptions.find(item => item.value === cause)!;
        const submission: DiagnosisSubmission = {
            targetId: deviceId, causeCategory: cause, conclusion: chosenConclusion??selected.conclusion, evidenceIds: usableEvidenceIds,
            counterEvidenceIds: usableCounterEvidenceIds, missingInformation: notes.trim() ? [notes.trim()] : [],
            recommendation: notes.trim(), scope: scope.trim(),
        };
        const result = bridge.submitDiagnostic(submission);
        setFeedback(resultMessage(result));
    };
    const maintain = () => {
        if (!diagnosis) return;
        setFeedback(resultMessage(bridge.maintainDiagnostic({
            targetId: deviceId, componentId: cause, diagnosisId: diagnosis.id, evidenceIds: usableEvidenceIds,
            actionId: disposition?.id ?? (cause === 'protection' ? 'handoff-protection' : `repair-${cause}`),
        })));
    };
    const canMaintain = progress?.supportedDiagnosis === true && diagnosis?.status === 'SUPPORTED' && usableEvidenceIds.length > 0 && !!disposition;
    return <section className="diagnostic-workspace" aria-label="设备诊断工作台">
        <h3>诊断工作台</h3>
        <p>检查设备：<strong>{deviceId}</strong></p>
        {focused?.kind==='DIAGNOSTIC'&&focused.deviceId===deviceId&&focused.epoch===bridge.getSafetyEpoch()&&<p role="status" data-focused-diagnostic-point={focused.pointId}>当前定位：{pointLabels.get(focused.pointId)??focused.pointId}。尚未执行检查，请按对应检查按钮取得正式证据。</p>}
        <p className="console-note">检查离散状态并引用正式证据。未知观测不能证明设备正常；核心在提交时复核证据有效性。</p>
        <div className="check-actions">{checkOptions.map(point=><button key={point.pointId} data-diagnostic-point={point.pointId} aria-pressed={focused?.kind==='DIAGNOSTIC'&&focused.pointId===point.pointId&&focused.epoch===bridge.getSafetyEpoch()} disabled={paused} onClick={()=>observe(point.pointId)}>{point.toolId?.startsWith('voltage-tool')?`检查 ${point.label}`:formalChecks[point.checkItem]??`检查 ${point.label}`} </button>)}</div>
        {configuredChecks.size === 0 && <p className="console-note">当前设备没有已配置的正式测点，请保留待核范围并转交。</p>}
        {paused && <p className="console-note">会话已暂停，请继续会话后操作。</p>}
        <div className="diagnostic-progress" aria-label="当前诊断进度">
            <p>当前有效证据：{progress?.validEvidenceCount ?? 0}；历史判断：{!feedbackVisible?'已收录，结束后评阅':progress?.supportedDiagnosis ? '曾获证据支持' : '尚无支持判断'}</p>
            <p>诊断处置：{progress?.maintenanceCompleted ? '已执行，仍须复核' : '尚未执行（正常对照可直接复核，工具作业另按作业流程验收）'}；当前复核：<strong className={progress?.verified ? 'diagnostic-verified' : ''}>{progress?.verified ? `已通过（${progress.endpoint === 'DEVICE_READY' ? '设备就绪' : progress.endpoint === 'SERVICE_RESTORED' ? '服务恢复' : progress.endpoint==='SAFE_STOP'?'停止作业交接':progress.endpoint==='NORMAL_OBSERVED'?'本次正常对照':'安全交接'}）` : '尚未通过或原复核已失效'}</strong></p>
        </div>
        <details open className="diagnostic-records"><summary>正式检查证据（{records.length}）</summary>
            {records.length === 0 ? <p>尚无观测，请先选择检查项。</p> : <ol>{visibleRecords.map(record => <li key={record.id} className={record.usable ? '' : 'diagnostic-evidence-unusable'}>
                <label><input type="checkbox" disabled={paused || !record.usable} checked={record.usable && evidenceIds.includes(record.id)} onChange={event => { setEvidenceIds(previous => event.target.checked ? [...previous, record.id] : previous.filter(id => id !== record.id)); if (event.target.checked) setCounterEvidenceIds(previous => previous.filter(id => id !== record.id)); }} />
                    引用 {record.id} · {record.observation.targetId} · {formalChecks[record.observation.checkItem]??pointLabels.get(record.observation.pointId)??record.observation.pointId}{record.observation.toolId && ` · 工具 ${record.observation.toolId}`}</label>
                <p>仿真 {(record.observation.observedAt / 1000).toFixed(1)} 秒 · {qualities[record.observation.quality]}{!record.usable && ' · 不可引用'}</p>
                {!record.usable && <p className="diagnostic-stale-note">该证据已过期、依赖状态变化或观测未合格，请重新检查获取当前证据。</p>}
                <p>观测值：{diagnosticReading(record.observation.value,record.observation.checkItem)}{record.observation.unit ? ` ${record.observation.unit}` : ''}</p>
                <p>{diagnosticMessage(record.observation.message)}</p>
                <p className="console-note">来源：{record.observation.sourceId}；有效性由核心依据设备变化和会话校验。</p>
            </li>)}</ol>}
            {pageCount>1 && <nav aria-label="检查证据分页"><button disabled={page===0} onClick={()=>setPage(value=>Math.max(0,value-1))}>上一页证据</button><span>{page+1}/{pageCount} · 每页50条</span><button disabled={page+1>=pageCount} onClick={()=>setPage(value=>value+1)}>下一页证据</button><button onClick={()=>setPage(pageCount-1)}>最近一页证据</button></nav>}
            {view?.capacity && <p className="console-note">已记录检查 {view.capacity.measurements.used}/{view.capacity.measurements.limit}；判断 {view.capacity.diagnostic.diagnoses.used}/{view.capacity.diagnostic.diagnoses.limit}。达到上限拒绝新增，保留已有证据；分页不改变评分。</p>}
        </details>
        <details className="diagnostic-records diagnostic-counter-evidence">
            <summary>反证与排除比较</summary>
            <p className="console-note">反证用于排除其它假设，不等同支持证据；同一证据只能选择一种用途。这里与正式检查证据共用分页，只列本页当前有效证据；换页保留已选引用。</p>
            {records.some(record => record.usable) ? <ol>{visibleRecords.filter(record => record.usable).map(record => <li key={record.id}>
                <label><input type="checkbox" disabled={paused} checked={usableCounterEvidenceIds.includes(record.id)} onChange={event => {
                    setCounterEvidenceIds(previous => event.target.checked ? [...previous, record.id] : previous.filter(id => id !== record.id));
                    if (event.target.checked) setEvidenceIds(previous => previous.filter(id => id !== record.id));
                }} />反证引用 {record.id} · {record.observation.targetId} · {formalChecks[record.observation.checkItem]??pointLabels.get(record.observation.pointId)??record.observation.pointId}{record.observation.toolId && ` · 工具 ${record.observation.toolId}`}</label>
                <p>观测值：{diagnosticReading(record.observation.value,record.observation.checkItem)}{record.observation.unit ? ` ${record.observation.unit}` : ''}</p>
            </li>)}</ol> : <p>尚无当前有效证据，请先检查。</p>}
        </details>
        <label className="diagnostic-hypothesis">诊断原因类别<select aria-label="诊断原因类别" value={cause} onChange={event => { setCause(event.target.value);setConclusion(null); }}>{causeOptions.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
        <label className="diagnostic-hypothesis">判断类型<select aria-label="判断类型" value={chosenConclusion??causeOptions.find(item=>item.value===cause)?.conclusion??'INSUFFICIENT_EVIDENCE'} onChange={event=>setConclusion(event.target.value as DiagnosisConclusion)}><option value="DEVICE_FAULT">设备或部件异常</option><option value="NORMAL_INTERLOCK">正常操作条件</option><option value="TRANSIENT_CLEARED">事件已消退或本次正常</option><option value="INSUFFICIENT_EVIDENCE">证据不足</option><option value="HANDOFF">限定范围并交接</option></select></label>
        <label className="diagnostic-hypothesis">待补充信息与建议<textarea value={notes} onChange={event => setNotes(event.target.value)} rows={3} placeholder="记录缺失信息与处置建议；文字不参与自动定因。" /></label>
        <label className="diagnostic-hypothesis">结论覆盖范围<input type="text" value={scope} onChange={event => setScope(event.target.value)} placeholder="填写本结论覆盖的设备或定位范围" required /></label>
        <p>已引用反证：{usableCounterEvidenceIds.length ? usableCounterEvidenceIds.join('、') : '尚未选择反证'}</p>
        <p>已引用当前有效证据：{usableEvidenceIds.length ? usableEvidenceIds.join('、') : '尚未选择正式证据'}</p>
        {evidenceIds.length > usableEvidenceIds.length && <p className="diagnostic-stale-note">原选择中有失效证据，已停止引用。请重新检查并选择有效证据。</p>}
        <div className="check-actions"><button disabled={paused || !scope.trim()} onClick={submit}>提交诊断</button><button disabled={paused || !canMaintain} onClick={maintain}>申请授权处置</button></div>
        <details open><summary>已提交判断（{diagnoses.length}）</summary>{diagnoses.length ? <ol>{diagnoses.slice(diagnosisPage*50,diagnosisPage*50+50).map(item => <li key={item.id}>诊断 {item.id}：{causeOptions.find(option => option.value === item.submission.causeCategory)?.label ?? item.submission.causeCategory} · {!feedbackVisible?'已收录，结束后评阅':item.status === 'SUPPORTED' ? '证据支持' : item.status === 'CONTRADICTED' ? '存在反证' : '证据不足'}（不代表维修完成）<p className="console-note">引用：{item.evidenceIds.join('、') || '无'}；反证：{item.submission.counterEvidenceIds.join('、') || '无'}；范围：{item.submission.scope}；当前有效性与复核状态见上方进度。</p></li>)}</ol> : <p>尚未提交判断。</p>}{diagnoses.length>50&&<nav aria-label="判断记录分页"><button disabled={diagnosisPage===0} onClick={()=>setDiagnosisPage(value=>Math.max(0,value-1))}>上一页判断</button><span>第 {diagnosisPage+1} / {Math.ceil(diagnoses.length/50)} 页</span><button disabled={(diagnosisPage+1)*50>=diagnoses.length} onClick={()=>setDiagnosisPage(value=>value+1)}>下一页判断</button></nav>}</details>
        {cause === 'voltageTool' && <p className="diagnostic-stale-note">先停止本次验电。课程配有合格备用工具时，可在工具栏按授权流程更换；更换后仍须重新前检、逐点逐相验电和后检。没有适用备用工具时应停止作业并交接。</p>}
        <p className="console-note">处置需核心确认许可、隔离与访问条件；条件未具备时将拒绝。正常操作条件请通过设备原有操作入口处理；服务确认与重启位于左侧“监测”的物业服务栏。</p>
        <details open><summary>处置后复核</summary>
            <p>处置后重新检查并选择新证据，再核对设备、服务或安全交接终点。</p>
            <label className="diagnostic-hypothesis">复核终点<select aria-label="复核终点" value={endpoint} onChange={event => setEndpoint(event.target.value as VerificationResult['endpoint'])}><option value="DEVICE_READY">设备就绪</option><option value="SERVICE_RESTORED">服务恢复</option><option value="SAFE_HANDOFF">安全交接</option><option value="SAFE_STOP">停止作业并专业交接</option><option value="NORMAL_OBSERVED">本次正常对照复核</option></select></label>
            <button disabled={paused || usableEvidenceIds.length === 0} onClick={() => setFeedback(resultMessage(bridge.verifyDiagnostic(deviceId, usableEvidenceIds, endpoint)))}>提交复核</button>
        </details>
        <p role="status" aria-live="polite">{feedback}</p>
    </section>;
}
