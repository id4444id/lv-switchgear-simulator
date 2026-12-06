import type { SessionSnapshot } from '../types';
import type {SessionInput} from '../types/events';

/** Whitelist learner-visible records; a restoration archive is a separate artifact. */
export function learnerDiagnosticJournal(snapshot: SessionSnapshot, feedbackVisible: boolean) {
  const diagnostic = snapshot.diagnostic;
  const inputs=(snapshot.events??[]).flatMap(envelope=>{
    const input=envelope.event.kind==='COURSE_INPUT'?envelope.event.input:envelope.origin==='EXTERNAL'?envelope.event:undefined;
    return input?[{input:input as SessionInput,envelope}]:[];
  });
  const observationEvents=new Map<string,typeof inputs>();
  for(const row of inputs)if(row.input.kind==='DIAGNOSTIC'&&row.input.operation==='OBSERVE'&&row.envelope.result?.status==='COMMITTED'){
    const key=`${row.input.request.targetId}|${row.input.request.pointId}|${row.envelope.simTimeMs}`;
    observationEvents.set(key,[...(observationEvents.get(key)??[]),row]);
  }
  const observations = (diagnostic?.diagnostic.evidence??[]).map(record=>{
    const event=observationEvents.get(`${record.observation.targetId}|${record.observation.pointId}|${record.observation.observedAt}`)?.shift()?.envelope;
    return {
      kind:'OBSERVATION' as const,id:record.id,observationId:record.observation.id,
      eventId:event?.eventId,sequence:event?.sequence,branchEpoch:event?.branchEpoch,
      simTime:record.observation.observedAt,targetId:record.observation.targetId,pointId:record.observation.pointId,
      checkItem:record.observation.checkItem,value:record.observation.value,unit:record.observation.unit,
      quality:record.observation.quality,sourceId:record.observation.sourceId,evidenceKind:record.kind,
    };
  });
  const diagnosisEvents=inputs.filter(row=>row.input.kind==='DIAGNOSTIC'&&row.input.operation==='SUBMIT'&&row.envelope.result?.status==='COMMITTED');
  const diagnoses=(diagnostic?.diagnostic.diagnoses??[]).map((record,index)=>({
    kind:'DIAGNOSIS' as const,id:record.id,eventId:diagnosisEvents[index]?.envelope.eventId,sequence:diagnosisEvents[index]?.envelope.sequence,branchEpoch:diagnosisEvents[index]?.envelope.branchEpoch,simTime:record.submittedAt,targetId:record.submission.targetId,
    causeCategory:record.submission.causeCategory,conclusion:record.submission.conclusion,
    evidenceIds:[...record.evidenceIds],counterEvidenceIds:[...record.submission.counterEvidenceIds],
    scope:record.submission.scope,missingInformation:[...record.submission.missingInformation],
    recommendation:record.submission.recommendation,...(feedbackVisible?{reviewStatus:record.status}:{}),
  }));
  const actions=inputs.flatMap<{kind:string;simTime:number;[key:string]:unknown}>(({input,envelope})=>{
    if(envelope.result?.status!=='COMMITTED')return [];
    const base={eventId:envelope.eventId,sequence:envelope.sequence,branchEpoch:envelope.branchEpoch,simTime:envelope.simTimeMs,actor:envelope.operator};
    if(input.kind==='DIAGNOSTIC'&&input.operation==='MAINTAIN')return [{...base,kind:'DISPOSITION',targetId:input.request.targetId,action:input.request.actionId,componentId:input.request.componentId,diagnosisId:input.request.diagnosisId,evidenceIds:[...input.request.evidenceIds]}];
    if(input.kind==='DIAGNOSTIC'&&input.operation==='VERIFY')return [{...base,kind:'VERIFICATION',targetId:input.targetId,endpoint:input.endpoint,evidenceIds:[...input.evidenceIds],note:'历史复核提交；当前有效性仍由内核重新检查'}];
    if(input.kind==='TEACHING_SETTING')return [{...base,kind:'MODEL_SETTING',modelId:input.modelId,settingId:input.settingId,note:'显式虚拟教学档位，不表示现场整定或真实维修'}];
    if(input.kind==='TEACHING_OBSERVE')return [{...base,kind:'TEACHING_OBSERVATION',pointId:input.pointId}];
    if(input.kind==='SERVICE_CONFIRM'||input.kind==='SERVICE_RESTART')return [{...base,kind:input.kind,serviceId:input.serviceId}];
    if(input.kind==='CASE_DIAGNOSTIC')return [{...base,kind:input.operation==='READ'?'CASE_READ':'CASE_CONCLUSION',...(input.operation==='READ'?{reportId:input.reportId}:{note:'本人的结构化结论见caseSummary'})}];
    if(input.kind==='COMMAND'&&input.action.type==='VOLTAGE_TOOL_REPLACE')return [{...base,kind:'TOOL_REPLACEMENT',toolId:input.action.toolId,replacementToolId:input.action.replacementToolId,regionId:input.action.regionId}];
    return [];
  });
  // Legacy archives may contain current disposition state without a complete event ledger.
  const fallbackDispositions=Object.entries(diagnostic?.maintenance??{}).filter(([targetId,record])=>!actions.some(action=>action.kind==='DISPOSITION'&&'targetId'in action&&action.targetId===targetId&&action.simTime===record.simTime)).map(([targetId,record])=>({kind:'DISPOSITION' as const,targetId,simTime:record.simTime,action:record.kind,diagnosisId:record.diagnosisId,note:'仅存档现态记录；缺少对应事件时不宣称完整动作历史'}));
  const fallbackVerifications=Object.entries(diagnostic?.verifications??{}).filter(([targetId,record])=>!actions.some(action=>action.kind==='VERIFICATION'&&'targetId'in action&&action.targetId===targetId&&action.simTime===record.verifiedAt)).map(([targetId,record])=>({kind:'VERIFICATION' as const,targetId,simTime:record.verifiedAt,endpoint:record.endpoint,evidenceIds:[...record.evidenceIds],note:'历史复核记录；当前有效性仍由内核重新检查'}));
  const caseState=snapshot.diagnosticCase;
  const caseSummary=caseState?{caseId:caseState.caseId,readEvidence:[...caseState.readEvidence],conclusion:caseState.conclusion?JSON.parse(JSON.stringify(caseState.conclusion)):undefined,...(feedbackVisible?{accepted:caseState.passed}: {})}:undefined;
  const teacherCleanupCount=inputs.filter(({input,envelope})=>envelope.result?.status==='COMMITTED' && (input.kind==='FAULT_CLEAR'||(input.kind==='COMMAND'&&input.action.type==='SAFETY_FAULT_CLEAR'))).length;
  return {
    purpose:'LEARNER_SUMMARY' as const,containsEngineTruth:false,mode:snapshot.mode??'UNKNOWN',caseSummary,
    boundary:'已记录的检查与本人判断；未知不代表正常，教员清场不等于学员维修。完整恢复档含引擎真值，应单独保管。',
    timeline:[...observations,...diagnoses,...actions,...fallbackDispositions,...fallbackVerifications].sort((a,b)=>'sequence'in a&&typeof a.sequence==='number'&&'sequence'in b&&typeof b.sequence==='number'?a.sequence-b.sequence:a.simTime-b.simTime),
    provenance:{scope:'VIRTUAL_TEACHING_SETTING',siteVerified:false,reference:'docs/寻障课程资料与能力矩阵-20261104.md'},
    teaching:{demonstration:snapshot.mode==='demo',teacherCleanupCount,cleanupCountsAsLearnerRepair:false},
    replay:{status:'NOT_VERIFIED',note:'导出摘要没有执行重放核对；须另行运行录制重放检查'},
    history:{policy:'REJECT_NEW_KEEP_EVIDENCE',recordingStatus:snapshot.recordingStatus??'UNKNOWN',eventCount:snapshot.events?.length??0,observationCount:observations.length,diagnosisCount:diagnoses.length},
  };
}
