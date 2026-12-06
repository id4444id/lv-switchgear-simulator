import { useState } from 'react';
import type { CaseConclusion, CaseDiagnosticState } from 'lv-switchgear-sim-core';
import './caseDiagnostics.css';

export interface CaseWorkspaceView {
 source: string; boundary: string; hypotheses: string[]; controlOptions: string[]; missingInformationOptions?: string[];
 reports: { id: string; text: string }[]; state: CaseDiagnosticState;
}
export interface CaseWorkspaceBridge {
 isAssessmentFeedbackVisible?():boolean;
 getCaseView(): CaseWorkspaceView | null;
 readCaseReport(id: string): { success: boolean; message?: string };
 submitCaseConclusion(conclusion: CaseConclusion): { success: boolean; message?: string };
}
function restoredDraft(bridge: CaseWorkspaceBridge) {
 const conclusion = bridge.getCaseView()?.state.conclusion;
 const marker = '\n待补资料：';
 const split = conclusion?.handoff.lastIndexOf(marker) ?? -1;
 return { conclusion: conclusion ? { ...conclusion, handoff: split >= 0 ? conclusion.handoff.slice(0, split) : conclusion.handoff } : undefined, missing: conclusion && split >= 0 ? conclusion.handoff.slice(split + marker.length) : '' };
}
export function CaseDiagnosticWorkspace({ bridge }: { bridge: CaseWorkspaceBridge }) {
 const [, refresh] = useState(0);
 const [draft, setDraft] = useState<CaseConclusion>(() => restoredDraft(bridge).conclusion ?? { hypotheses: [], scope: '', support: [], counterEvidence: [], controls: [], disposition: 'handoff', handoff: '' });
 const [missing, setMissing] = useState(() => restoredDraft(bridge).missing);
 const [message, setMessage] = useState('');
 const view = bridge.getCaseView();
 const feedbackVisible=bridge.isAssessmentFeedbackVisible?.()??true;
 if (!view) return <p>当前没有资料解读案例。</p>;
 const toggle = (key: 'hypotheses' | 'support' | 'counterEvidence' | 'controls', value: string) => setDraft(d => ({ ...d, [key]: d[key].includes(value) ? d[key].filter(x => x !== value) : [...d[key], value] }));
 return <section className="case-workspace" aria-label="资料解读诊断">
  <h2>{view.state.caseId} 资料解读与交接</h2>
  <p className="case-source">资料来源：{view.source}</p>
  <p className="case-boundary">适用边界：{view.boundary}</p>
  <p role="status">核心判定：{!feedbackVisible?'结束后评阅':view.state.passed ? '已通过' : view.state.reportAccepted?'报告已接受，实体终点待完成':'尚未通过'} · 已读 {view.state.readEvidence.length}/{view.reports.length}</p>
  <div className="case-reports">{view.reports.map(report => <details key={report.id} onToggle={event => {
   if (event.currentTarget.open && !view.state.readEvidence.includes(report.id)) {
    const result = bridge.readCaseReport(report.id); setMessage(result.message ?? ''); refresh(n => n + 1);
   }
  }}><summary>报告 {report.id} · {view.state.readEvidence.includes(report.id) ? '已读' : '展开阅读'}</summary><p>{report.text}</p></details>)}</div>
  <form onSubmit={event => { event.preventDefault(); const result = bridge.submitCaseConclusion({ ...draft, handoff: `${draft.handoff}\n待补资料：${missing.trim() || '未填写'}` }); setMessage(result.message ?? '结论已提交，请查看核心判定'); refresh(n => n + 1); }}>
   <fieldset><legend>候选原因（可多选）</legend>{view.hypotheses.map(h => <label key={h}><input type="checkbox" checked={draft.hypotheses.includes(h)} onChange={() => toggle('hypotheses', h)} />{h}</label>)}</fieldset>
   {(['support', 'counterEvidence'] as const).map(key => <fieldset key={key}><legend>{key === 'support' ? '支持证据' : '反证与排除比较'}</legend>{view.reports.map(r => <label key={r.id}><input type="checkbox" disabled={!view.state.readEvidence.includes(r.id)} checked={draft[key].includes(r.id)} onChange={() => toggle(key, r.id)} />{r.id}（{view.state.readEvidence.includes(r.id) ? '已读' : '需先阅读'}）</label>)}</fieldset>)}
   <label>结论覆盖范围<textarea required value={draft.scope} onChange={e => setDraft(d => ({ ...d, scope: e.target.value }))} /></label>
   {(view.missingInformationOptions?.length ?? 0) > 0 && <fieldset><legend>需补充的原始资料（可多选）</legend>{view.missingInformationOptions!.map(option => <label key={option}><input type="checkbox" checked={(draft.missingInformation ?? []).includes(option)} onChange={() => setDraft(d => ({ ...d, missingInformation: (d.missingInformation ?? []).includes(option) ? d.missingInformation!.filter(x => x !== option) : [...(d.missingInformation ?? []), option] }))} />{option}</label>)}</fieldset>}
   <label>缺失信息与待核查资料<textarea value={missing} onChange={e => setMissing(e.target.value)} /></label>
   <fieldset><legend>风险控制</legend>{view.controlOptions.map(c => <label key={c}><input type="checkbox" checked={draft.controls.includes(c)} onChange={() => toggle('controls', c)} />{c}</label>)}</fieldset>
   <label>处置终点<select value={draft.disposition} onChange={e => setDraft(d => ({ ...d, disposition: e.target.value as CaseConclusion['disposition'] }))}><option value="handoff">保持安全边界并专业交接</option><option value="monitor">报告范围内正常，继续监测</option></select></label>
   <label>交接内容与接收角色<textarea required value={draft.handoff} onChange={e => setDraft(d => ({ ...d, handoff: e.target.value }))} /></label>
   <button type="submit">提交结构化结论</button>
  </form>
  <p aria-live="polite">{message}</p>
  {feedbackVisible && view.state.feedback.length > 0 && <ul aria-label="核心判定反馈">{view.state.feedback.map((f, i) => <li key={i}>{f}</li>)}</ul>}
 </section>;
}
