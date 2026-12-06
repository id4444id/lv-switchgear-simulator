import { CaseMaterials, CaseConclusion, CaseDiagnosticState, CaseVariant } from '../types/DiagnosticCases';
import { validateCaseMaterials, validateCaseConclusion, objectKeys, strings } from '../config/caseValidation';
export interface CasePhysicalWorkflow { targetId:string;endpoint:'SAFE_STOP'|'SAFE_HANDOFF';getEndpoint:()=>{targetId:string;endpoint?:string;verified:boolean}|undefined }
export class CaseDiagnosticEngine {
 private variant: CaseVariant;
 private state: CaseDiagnosticState;
 private readonly materials: CaseMaterials;
 constructor(materials: CaseMaterials, seed = 0, private readonly workflow?: CasePhysicalWorkflow) {
  validateCaseMaterials(materials);
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error('无效seed');
  this.materials = JSON.parse(JSON.stringify(materials));
  this.variant = this.materials.variants[seed % materials.variants.length];
  this.state = { caseId: materials.id, variantId: this.variant.id, readEvidence: [], passed: false, feedback: [] };
 }
 getState(): CaseDiagnosticState {
  const state:CaseDiagnosticState=JSON.parse(JSON.stringify(this.state));
  if(this.workflow){const actual=this.workflow.getEndpoint();const verified=actual?.verified===true && actual.targetId===this.workflow.targetId && actual.endpoint===this.workflow.endpoint;
   state.reportAccepted=this.state.passed;state.physicalEndpoint={targetId:this.workflow.targetId,endpoint:this.workflow.endpoint,verified};state.passed=this.state.passed&&verified;
  }return state;
 }
 exportState(): CaseDiagnosticState { return this.getState(); }
 restoreState(input: unknown): void {
  objectKeys(input, ['caseId','variantId','readEvidence','passed','feedback'], ['conclusion','reportAccepted','physicalEndpoint']);
  if (input.caseId !== this.state.caseId || input.variantId !== this.variant.id || typeof input.passed !== 'boolean') throw new Error('存档案例不匹配');
  strings(input.readEvidence); strings(input.feedback);
  if (input.readEvidence.some(id => !this.variant.evidence.some(e => e.id === id))) throw new Error('未知阅读记录');
  const candidate = new CaseDiagnosticEngine(this.materials, this.materials.variants.findIndex(v => v.id === this.variant.id));
  input.readEvidence.forEach(id => candidate.read(id));
  if ('conclusion' in input) { validateCaseConclusion(input.conclusion); candidate.submit(input.conclusion); }
  const result = candidate.getState();
  if(this.workflow){
   if(input.reportAccepted!==result.passed || (input.passed && !result.passed))throw new Error('存档报告接受标记不符');
   const p=input.physicalEndpoint;if(!p || typeof p!=='object' || Array.isArray(p))throw new Error('缺少实体终点范围');
   objectKeys(p,['targetId','endpoint','verified']);if(p.targetId!==this.workflow.targetId || p.endpoint!==this.workflow.endpoint || typeof p.verified!=='boolean' || input.passed!==(result.passed&&p.verified))throw new Error('存档实体终点范围不符');
  }else if(input.reportAccepted!==undefined || input.physicalEndpoint!==undefined)throw new Error('旧案例没有实体终点配置');
  if ((!this.workflow && input.passed !== result.passed) || JSON.stringify(input.feedback) !== JSON.stringify(result.feedback)) throw new Error('存档判定与重新核验不符');
  this.state = result;
 }
 getReports() { return { source: this.materials.source, boundary: this.materials.boundary, controlOptions: [...(this.materials.controlOptions ?? ['禁止试送验证','按授权保持安全边界','专业复核'])], hypotheses: [...this.variant.hypotheses], missingInformationOptions: [...(this.variant.missingInformationOptions ?? [])], reports: this.variant.evidence.map(e => ({ id: e.id, text: e.text })) }; }
 read(id: string) {
  const e = this.variant.evidence.find(e => e.id === id);
  if (!e) throw new Error('未知材料');
  if (!this.state.readEvidence.includes(id)) this.state.readEvidence.push(id);
  return { id: e.id, text: e.text };
 }
 submit(c: CaseConclusion): CaseDiagnosticState {
  validateCaseConclusion(c);
  const errors: string[] = [];
  if ((c.missingInformation ?? []).some(x => !(this.variant.missingInformationOptions ?? []).includes(x))) errors.push('待补资料包含未知选项');
  if ((this.variant.requiredMissingInformation ?? []).some(x => !(c.missingInformation ?? []).includes(x))) errors.push('待补资料选择不完整');
  const cited = [...c.support, ...c.counterEvidence];
  const valid = (id: string) => this.state.readEvidence.includes(id);
  const evidence = (id: string) => this.variant.evidence.find(e => e.id === id);
  if (!c.scope.trim() || !c.handoff.trim()) errors.push('需填写范围和交接内容');
  if (!c.hypotheses.length || c.hypotheses.some(h => !this.variant.acceptable.includes(h)) || this.variant.acceptable.some(h => !c.hypotheses.includes(h))) errors.push('假设与材料不符');
  if (!c.support.length || cited.some(id => !valid(id))) errors.push('需引用已阅读的有效证据');
  if (c.hypotheses.some(h => !c.support.some(id => this.variant.evidence.find(e => e.id === id)?.supports.includes(h)))) errors.push('假设缺少支持证据');
  if (c.support.some(id => !evidence(id)?.supports.some(h => c.hypotheses.includes(h)) || evidence(id)?.contradicts.some(h => c.hypotheses.includes(h)))) errors.push('支持证据无关或反对所选结论');
  if (c.support.some(id => c.counterEvidence.includes(id))) errors.push('同一报告不能同时作为支持与反证');
  if (!c.counterEvidence.length || !c.counterEvidence.some(id => this.variant.evidence.find(e => e.id === id)?.contradicts.length)) errors.push('需比较反证');
  if (c.counterEvidence.some(id => !evidence(id)?.contradicts.some(h => !c.hypotheses.includes(h)) || evidence(id)?.contradicts.some(h => c.hypotheses.includes(h)))) errors.push('反证需排除其他候选且不能反对所选结论');
  if (this.variant.requiredControls.some(r => !c.controls.includes(r))) errors.push('风险控制不完整');
  if (c.controls.some(r => !(this.materials.controlOptions ?? this.variant.requiredControls).includes(r))) errors.push('风险控制包含未授权项目');
  if (c.disposition !== 'handoff' && !(c.disposition === 'monitor' && this.variant.acceptable.length === 1 && this.variant.acceptable[0] === '未发现异常')) errors.push('需升级交接');
  this.state.conclusion = JSON.parse(JSON.stringify(c)); this.state.feedback = errors; this.state.passed = !errors.length;
  return this.getState();
 }
}
