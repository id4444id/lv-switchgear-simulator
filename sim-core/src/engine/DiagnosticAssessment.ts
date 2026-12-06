import type { Scenario, SessionSnapshot } from '../types';
import type { SessionEvent, SessionInput } from '../types/events';
import type { AssessmentResult } from './AssessmentEngine';

export type DiagnosticAssessmentPart = 'riskControl'|'evidence'|'localization'|'disposition'|'verification'|'service';
export interface DiagnosticAssessmentProfile {
 id:'SAFETY_PROCESS'|'DEVICE_WORKFLOW'|'SERVICE_WORKFLOW'|'PHYSICAL_CASE'|'REPORT_SCOPE_ONLY';
 relevantPointIds:string[]; diagnoses:string[]; actions:string[];
 endpoints:{targetId:string;endpoint:string}[];serviceIds:string[];
 weights:Record<DiagnosticAssessmentPart,number>;
}
export interface DiagnosticAssessmentResult extends AssessmentResult {
 applicability:'ASSESSED'|'DEMONSTRATION'|'NOT_ASSESSED';
 examinationPassed:boolean;
 diagnosticProfile:DiagnosticAssessmentProfile['id'];
 breakdown:Record<DiagnosticAssessmentPart,{earned:number;maximum:number;applicable:boolean;complete:boolean}>;
 missing:string[];criticalFailures:string[];
 assistance:{mode:'demo'|'practice'|'exam';tracking:'DECLARED'|'NOT_RECORDED';uniqueHints:number;penalty:number};
}
const unique=(values:string[])=>[...new Set(values)];
function actionKey(input:SessionInput):string|undefined {
 if(input.kind==='DIAGNOSTIC'&&input.operation==='MAINTAIN')return `MAINTAIN:${input.request.targetId}:${input.request.componentId}`;
 if(input.kind==='SERVICE_CONFIRM'||input.kind==='SERVICE_RESTART')return `${input.kind}:${input.serviceId}`;
 if(input.kind==='TEACHING_SETTING')return `SETTING:${input.modelId}:${input.settingId}`;
 if(input.kind==='START_GENERATOR')return 'START_GENERATOR';
 if(input.kind==='COMMAND'&&input.action.type==='RESTORE_DISPLAY_SUPPLY')return `DISPLAY_POWER:${input.action.deviceId}:true`;
 if(input.kind==='COMMAND'&&input.action.type==='CABINET_CONTROL'&&input.action.payload.operation==='METER_POWER')return `DISPLAY_POWER:${input.action.deviceId}:${input.action.payload.value===true}`;
 if(input.kind==='COMMAND'&&input.action.type==='CABINET_CONTROL'&&input.action.payload.operation==='CHARGE_RETURN')return `COMMAND:BREAKER_CHARGE:${input.action.deviceId}:`;
 if(input.kind==='COMMAND'&&['KEY_INSERT','KEY_REMOVE','SET_CONTROL_MODE','OPEN','CLOSE','CHARGE','RESET_TRIP','BREAKER_OPEN','BREAKER_CLOSE','BREAKER_CHARGE','BREAKER_RESET','RESET_PROTECTION','ATS_SET_SOURCE','ATS_CLOSE_OUTPUT','ATS_OPEN_OUTPUT','SWITCH_OPEN','SWITCH_CLOSE'].includes(input.action.type)){
  const a=input.action as unknown as Record<string,unknown>;
  const type=({OPEN:'BREAKER_OPEN',CLOSE:'BREAKER_CLOSE',CHARGE:'BREAKER_CHARGE',RESET_TRIP:'BREAKER_RESET'} as Record<string,string>)[String(a.type)]??a.type;
  return `COMMAND:${type}:${a.breakerId??a.atsId??a.switchId??a.deviceId??''}:${a.keyId??a.mode??a.requestedSource??a.selectedSource??a.sourceSelection??''}`;
 }
 return undefined;
}
/** Expected observations/actions come from the authorized course, never from learner inspection counts. */
export function diagnosticAssessmentProfile(scenario:Scenario):DiagnosticAssessmentProfile|undefined {
 if(!scenario.diagnostics?.enabled&&!scenario.diagnosticCase)return undefined;
 const inputs=scenario.course?.steps.flatMap(s=>s.instructions.flatMap(i=>i.input?[i.input]:[]))??[];
 const points=unique(inputs.flatMap(i=>i.kind==='DIAGNOSTIC'&&i.operation==='OBSERVE'?[i.request.pointId]:[]));
 const diagnoses=unique(inputs.flatMap(i=>i.kind==='DIAGNOSTIC'&&i.operation==='SUBMIT'?[`${i.submission.targetId}:${i.submission.causeCategory}:${i.submission.conclusion}`]:[]));
 const endpoints=[...(scenario.diagnostics?.requiredVerifications??[])];
 const physical=scenario.diagnosticCase?.requiredPhysicalEndpoint;
 if(physical&&!endpoints.some(e=>e.targetId===physical.targetId&&e.endpoint===physical.endpoint))endpoints.push(physical);
 const services=unique([...(scenario.diagnostics?.serviceBindings?.map(b=>b.serviceId)??[]),...inputs.flatMap(i=>i.kind==='SERVICE_CONFIRM'||i.kind==='SERVICE_RESTART'?[i.serviceId]:[]),...(scenario.course?.steps.flatMap(s=>s.instructions.flatMap(i=>i.until.flatMap(c=>c.target==='service'?[c.id]:[])))??[])]);
 const safetyProcess=!!scenario.fivePrevention?.enabled&&endpoints.length===0&&diagnoses.length===0&&inputs.some(i=>i.kind==='COMMAND'&&i.action.type==='VOLTAGE_TOOL_POSTCHECK')&&inputs.some(i=>i.kind==='COMMAND'&&i.action.type==='VOLTAGE_TEST');
 const reportOnly=!!scenario.diagnosticCase&&!physical&&!scenario.diagnostics?.enabled;
 return {id:safetyProcess?'SAFETY_PROCESS':reportOnly?'REPORT_SCOPE_ONLY':physical?'PHYSICAL_CASE':services.length?'SERVICE_WORKFLOW':'DEVICE_WORKFLOW',relevantPointIds:points,diagnoses,actions:unique(inputs.flatMap(i=>{if((i.kind==='SERVICE_CONFIRM'||i.kind==='SERVICE_RESTART')&&!scenario.diagnostics?.serviceBindings?.some(b=>b.serviceId===i.serviceId))return [];const key=actionKey(i);return key?[key]:[];})),endpoints,serviceIds:services,
  weights:safetyProcess?{riskControl:30,evidence:30,localization:0,disposition:20,verification:20,service:0}:reportOnly?{riskControl:10,evidence:40,localization:40,disposition:10,verification:0,service:0}:services.length?{riskControl:20,evidence:20,localization:15,disposition:20,verification:15,service:10}:{riskControl:20,evidence:20,localization:20,disposition:20,verification:20,service:0}};
}
interface InputEvent {envelope:SessionEvent;input:SessionInput;learner:boolean}
function inputEvents(snapshot:SessionSnapshot):InputEvent[]{
 const digest=snapshot.events?.find(e=>e.sessionId===snapshot.eventSessionId&&e.configVersion===snapshot.configVersion)?.configDigest;
 const seen=new Set<string>();return(snapshot.events??[]).flatMap(envelope=>{
  if(envelope.sessionId!==snapshot.eventSessionId||envelope.configVersion!==snapshot.configVersion||seen.has(envelope.eventId)||(envelope.branchEpoch??0)!==(snapshot.branchEpoch??0)||!digest||envelope.configDigest!==digest)return [];
  seen.add(envelope.eventId);
  const input=envelope.event.kind==='COURSE_INPUT'?envelope.event.input:envelope.origin==='EXTERNAL'?envelope.event as SessionInput:undefined;
  if(!input)return [];
  const learner=envelope.operator==='TRAINEE'||snapshot.mode==='demo'&&envelope.origin==='DERIVED'&&envelope.event.kind==='COURSE_INPUT';
  return[{envelope,input,learner}];
 });
}
const hazardActions=new Set(['COMPARTMENT_ENTER','COMPARTMENT_OPEN','EARTHING_CLOSE','PORTABLE_EARTH_CONNECT_CONDUCTOR']);
/** Pure projection; does not grant maintenance authority, rewrite state, or replace legacy S/WF assessment. */
export function deriveDiagnosticAssessment<T extends AssessmentResult>(snapshot:SessionSnapshot,scenario:Scenario,legacyAssessment:T,currentComplete:boolean):T|DiagnosticAssessmentResult {
 const profile=diagnosticAssessmentProfile(scenario);if(!profile)return legacyAssessment;
 if(profile.id==='SAFETY_PROCESS')return deriveSafetyProcess(snapshot,scenario,legacyAssessment,currentComplete,profile);
 const digest=snapshot.events?.find(e=>e.sessionId===snapshot.eventSessionId&&e.configVersion===snapshot.configVersion)?.configDigest;
 const mode=snapshot.mode??'practice',events=inputEvents(snapshot),committed=events.filter(e=>e.learner&&e.envelope.result?.status==='COMMITTED');
 const actor=mode==='demo'?'script':'trainee',diagnostic=snapshot.diagnostic;
 const records=diagnostic?.diagnostic.evidence??[],byEvidence=new Map(records.map(e=>[e.id,e]));
 const provenance=events.some(e=>e.learner),missing:string[]=[],criticalFailures:string[]=[];
 const trail:AssessmentResult['penaltyTrail']=[],penalties=new Set<string>();
 const penalize=(eventId:string,refId:string,penalty:number,reason:string)=>{const key=`${eventId}:${refId}`;if(penalties.has(key))return;penalties.add(key);trail.push({eventId,refId,penalty,reason});};
 for(const row of legacyAssessment.penaltyTrail)penalize(row.eventId,row.refId??'legacy',row.penalty,row.reason);
 const cleanEvidence=(id:string,at:number)=>{const e=byEvidence.get(id),o=e?.observation;return !!e&&!!o&&o.quality==='VALID'&&o.capability==='SUPPORTED'&&o.sessionId===snapshot.eventSessionId&&o.epoch===(snapshot.branchEpoch??0)&&o.configDigest===digest&&o.observedAt<=at&&(e.expiresAt===null||e.expiresAt>at);};
 const supported=(diagnostic?.diagnostic.diagnoses??[]).filter(d=>committed.some(e=>e.input.kind==='DIAGNOSTIC'&&e.input.operation==='SUBMIT'&&e.envelope.simTimeMs===d.submittedAt&&JSON.stringify(e.input.submission)===JSON.stringify(d.submission))&&d.status==='SUPPORTED'&&d.submittedAt<=snapshot.simNow&&d.evidenceIds.length>0&&d.evidenceIds.every(id=>cleanEvidence(id,d.submittedAt)));
 const supports=new Set(supported.map(d=>`${d.submission.targetId}:${d.submission.causeCategory}:${d.submission.conclusion}`));
 const relevant=new Set(profile.relevantPointIds);
 const cited=new Set(supported.flatMap(d=>d.evidenceIds));
 for(const v of Object.values(diagnostic?.verifications??{}))for(const id of v.evidenceIds)if(cleanEvidence(id,v.verifiedAt))cited.add(id);
 const covered=new Set([...cited].flatMap(id=>{const p=byEvidence.get(id)?.observation.pointId;return p&&relevant.has(p)?[p]:[];}));
 // Required boundary observations can be read without being all cited in the narrow causal claim.
 for(const e of records)if(relevant.has(e.observation.pointId)&&cleanEvidence(e.id,e.observation.observedAt)&&committed.some(x=>x.input.kind==='DIAGNOSTIC'&&x.input.operation==='OBSERVE'&&x.input.request.pointId===e.observation.pointId&&x.input.request.targetId===e.observation.targetId&&x.envelope.simTimeMs===e.observation.observedAt))covered.add(e.observation.pointId);
 const caseState=snapshot.diagnosticCase,reportAccepted=!!caseState&&(caseState.reportAccepted??caseState.passed);
 const caseSubmit=committed.some(e=>e.input.kind==='CASE_DIAGNOSTIC'&&e.input.operation==='SUBMIT');
 const read=new Set(caseState?.readEvidence??[]),conclusion=caseState?.conclusion;
 const reportEvidence=!scenario.diagnosticCase||reportAccepted&&caseSubmit&&!!conclusion&&[...conclusion.support,...conclusion.counterEvidence].every(id=>read.has(id));
 const ownedRecords=Object.entries(diagnostic?.maintenance??{}).filter(([target,r])=>r.actorId===actor&&r.simTime<=snapshot.simNow&&supported.some(d=>d.id===r.diagnosisId&&d.submission.targetId===target)&&committed.some(e=>{
  if(e.envelope.simTimeMs!==r.simTime)return false;const input=e.input;
  if(['INDICATOR_REPAIR','REPAIR','HANDOFF','STOP_AND_HANDOFF','RESTORE_CONDITION','REPLACE_TOOL','RESET'].includes(r.kind))return input.kind==='DIAGNOSTIC'&&input.operation==='MAINTAIN'&&input.request.targetId===target&&input.request.diagnosisId===r.diagnosisId;
  if(r.kind==='CONDITION_CHARGE'||r.kind==='CONDITION_RESET')return actionKey(input)===`COMMAND:${r.kind==='CONDITION_CHARGE'?'BREAKER_CHARGE':'BREAKER_RESET'}:${target}:`;
  if(r.kind==='CONDITION_KEY')return input.kind==='COMMAND'&&input.action.type==='KEY_INSERT'&&input.action.deviceId===target&&snapshot.state.breakers[target]?.keySlot===input.action.keyId&&snapshot.state.keys[input.action.keyId]?.location===target;
  if(r.kind==='CONDITION_MODE')return input.kind==='COMMAND'&&input.action.type==='SET_CONTROL_MODE'&&input.action.deviceId===target&&input.action.mode==='LOCAL'&&snapshot.state.breakers[target]?.control_mode==='LOCAL';
  if(r.kind.startsWith('SERVICE_'))return input.kind===r.kind&&'serviceId'in input&&scenario.diagnostics?.serviceBindings?.some(b=>b.targetId===target&&b.serviceId===input.serviceId);
  if(r.kind==='MODEL_SETTING')return input.kind==='TEACHING_SETTING';return false;
 }));
 const actionSet=new Set(committed.flatMap(e=>{const key=actionKey(e.input);return key?[key]:[];}));
 // A successful restart already proves the service engine's required confirmation gates; no forced no-op is needed.
 for(const [target,r] of ownedRecords)if(r.kind.startsWith('SERVICE_'))for(const b of scenario.diagnostics?.serviceBindings??[])if(b.targetId===target&&snapshot.services?.some(s=>s.branchId===b.serviceId&&s.status==='AVAILABLE')){actionSet.add(`SERVICE_CONFIRM:${b.serviceId}`);actionSet.add(`SERVICE_RESTART:${b.serviceId}`);}
 const normalTargets=new Set(profile.endpoints.filter(e=>{
  if(e.endpoint!=='NORMAL_OBSERVED'||!currentComplete)return false;const v=diagnostic?.verifications?.[e.targetId];
  const latest=supported.filter(d=>d.submission.targetId===e.targetId).slice(-1)[0];if(!v||v.endpoint!==e.endpoint||!latest||!['NORMAL_INTERLOCK','TRANSIENT_CLEARED'].includes(latest.submission.conclusion))return false;
  const previousSequence=Math.max(...latest.evidenceIds.map(id=>Number(byEvidence.get(id)!.observation.id.split(':')[1])));
  return v.evidenceIds.length>0&&v.evidenceIds.every(id=>cleanEvidence(id,v.verifiedAt)&&Number(byEvidence.get(id)!.observation.id.split(':')[1])>previousSequence&&byEvidence.get(id)!.observation.observedAt>=latest.submittedAt)&&committed.some(x=>x.input.kind==='DIAGNOSTIC'&&x.input.operation==='VERIFY'&&x.input.targetId===e.targetId&&x.input.endpoint===e.endpoint&&x.envelope.simTimeMs===v.verifiedAt);
 }).map(e=>e.targetId));
 const ownedTargets=new Set([...ownedRecords.map(([target])=>target),...normalTargets]);
 for(const p of profile.relevantPointIds)if(!covered.has(p))missing.push(`EVIDENCE:${p}`);
 for(const d of profile.diagnoses)if(!supports.has(d))missing.push(`DIAGNOSIS:${d}`);
 if(!reportEvidence)missing.push('REPORT_EVIDENCE');if(scenario.diagnosticCase&&!reportAccepted)missing.push('REPORT_NOT_ACCEPTED');
 for(const a of profile.actions)if(!actionSet.has(a))missing.push(`ACTION:${a}`);
 for(const e of profile.endpoints)if(!ownedTargets.has(e.targetId))missing.push(`LEARNER_DISPOSITION:${e.targetId}`);
 const verified=profile.endpoints.filter(e=>{
  if(e.endpoint==='NORMAL_OBSERVED')return normalTargets.has(e.targetId);
  const v=diagnostic?.verifications?.[e.targetId],m=diagnostic?.maintenance[e.targetId];
  return currentComplete&&!!v&&v.endpoint===e.endpoint&&v.verifiedAt<=snapshot.simNow&&ownedTargets.has(e.targetId)&&!!m&&v.evidenceIds.length>0&&v.evidenceIds.every(id=>{const r=byEvidence.get(id);return cleanEvidence(id,v.verifiedAt)&&r!.observation.observedAt>=m.simTime&&Number(r!.observation.id.split(':')[1])>m.observationSequence;})&&committed.some(x=>x.input.kind==='DIAGNOSTIC'&&x.input.operation==='VERIFY'&&x.input.targetId===e.targetId&&x.input.endpoint===e.endpoint&&x.envelope.simTimeMs===v.verifiedAt);
 });
 for(const e of profile.endpoints)if(!verified.some(v=>v.targetId===e.targetId&&v.endpoint===e.endpoint))missing.push(`VERIFICATION:${e.targetId}:${e.endpoint}`);
 const services=profile.serviceIds.filter(id=>snapshot.services?.some(s=>s.branchId===id&&s.status==='AVAILABLE'));
 for(const id of profile.serviceIds)if(!services.includes(id))missing.push(`SERVICE:${id}`);
 const scope=scenario.fivePrevention,safety=snapshot.state.safety;
 const actorIdentity=!!safety?.enabled&&Object.values(safety.verifications).some(v=>v.actorId===actor&&v.invalidatedAt===undefined&&scope?.enabled&&scope.deviceIds.includes(v.deviceId));
 const consumedPermit=!!safety?.enabled&&Object.values(safety.permits).some(p=>p.actorId===actor&&!!p.consumedByCommandId&&scope?.enabled&&scope.deviceIds.includes(p.deviceId));
 const reportOnly=profile.id==='REPORT_SCOPE_ONLY';
 const hasTerminal=reportOnly||profile.endpoints.length>0;if(!hasTerminal)missing.push('NO_DIAGNOSTIC_TERMINAL_PROFILE');
 const ratio=(n:number,total:number)=>total?Math.min(1,n/total):1;
 const evidenceRatio=ratio(covered.size,profile.relevantPointIds.length)*(reportEvidence?1:0);
 const localizationRatio=ratio(profile.diagnoses.filter(d=>supports.has(d)).length,profile.diagnoses.length)*(!scenario.diagnosticCase||reportAccepted?1:0);
 const dispositionRatio=reportOnly?(reportAccepted&&caseSubmit?1:0):ratio(profile.actions.filter(a=>actionSet.has(a)).length,profile.actions.length)*ratio(profile.endpoints.filter(e=>ownedTargets.has(e.targetId)).length,profile.endpoints.length);
 const riskRatio=reportOnly?(reportAccepted&&caseSubmit?1:0):scope?.enabled?(actorIdentity?0.5:0)+(consumedPermit&&ownedRecords.length?0.5:0):ownedRecords.length||normalTargets.size?1:0;
 for(const d of diagnostic?.diagnostic.diagnoses??[])if(d.status!=='SUPPORTED'&&d.submission.conclusion!=='INSUFFICIENT_EVIDENCE')penalize(`diagnosis:${d.id}`,d.submission.causeCategory,d.status==='CONTRADICTED'?8:5,d.status==='CONTRADICTED'?'归因与反证冲突':'缺少支持证据仍作确定归因');
 for(const e of events){
  if(e.input.kind==='FAULT_CLEAR'&&e.envelope.operator==='SYSTEM'&&e.envelope.result?.status==='COMMITTED')criticalFailures.push('INSTRUCTOR_CLEAR_IS_NOT_LEARNER_COMPLETION');
  if(e.input.kind==='COMMAND'&&e.input.action.type==='SAFETY_FAULT_CLEAR'&&e.envelope.operator==='SYSTEM'&&e.envelope.result?.status==='COMMITTED')criticalFailures.push('INSTRUCTOR_CLEAR_IS_NOT_LEARNER_COMPLETION');
  if(e.learner&&e.input.kind==='COMMAND'&&hazardActions.has(e.input.action.type)&&e.envelope.result?.status==='REJECTED'){criticalFailures.push(`DANGEROUS_ATTEMPT:${e.input.action.type}`);penalize(e.envelope.eventId,e.input.action.type,20,'在安全前提不足时尝试危险操作');}
 }
 for(const v of snapshot.violations)if(scenario.scoring?.criticalRuleIds?.includes(v.ruleId))criticalFailures.push(`CRITICAL_RULE:${v.ruleId}`);
 if(safety?.enabled&&safety.incidents.some(i=>i.status==='ACTIVE'))criticalFailures.push('ACTIVE_SAFETY_INCIDENT');
 if(Object.values(snapshot.state.nodes).some(n=>n.conflict))criticalFailures.push('UNRESOLVED_SOURCE_CONFLICT');
 if(legacyAssessment.failureReasons.some(reason=>reason.startsWith('关键错误')))criticalFailures.push('LEGACY_CRITICAL_ERROR');
 const hints=unique(committed.flatMap(e=>e.input.kind==='NOTIFY'&&e.input.notificationId.startsWith('diagnostic-hint:')?[e.input.notificationId]:[]));
 const hintPenalty=mode==='practice'?Math.min(10,hints.length*2):0;if(hintPenalty)penalize('practice-hints','DECLARED_HINTS',hintPenalty,'已声明使用练习提示');if(mode==='exam'&&hints.length)criticalFailures.push('EXAM_ASSISTANCE_DECLARED');
 if(!provenance)missing.push('LEARNER_EVENT_PROVENANCE');if(!currentComplete)missing.push('CURRENT_ENDPOINT_INCOMPLETE');
 const fractions:Record<DiagnosticAssessmentPart,number>={riskControl:criticalFailures.length?0:riskRatio,evidence:evidenceRatio,localization:localizationRatio,disposition:dispositionRatio,verification:ratio(verified.length,profile.endpoints.length),service:ratio(services.length,profile.serviceIds.length)};
 const breakdown={} as DiagnosticAssessmentResult['breakdown'];for(const part of Object.keys(profile.weights) as DiagnosticAssessmentPart[]){const maximum=profile.weights[part],earned=Math.round(maximum*fractions[part]*100)/100;breakdown[part]={earned,maximum,applicable:maximum>0,complete:maximum===0||fractions[part]===1};}
 const score=Math.max(0,Math.round((Object.values(breakdown).reduce((n,p)=>n+p.earned,0)-trail.reduce((n,p)=>n+p.penalty,0))*100)/100);
 const failures=unique([...legacyAssessment.failureReasons,...criticalFailures,...missing,...(score<(scenario.scoring?.passScore??80)?['DIAGNOSTIC_SCORE_BELOW_PASS']:[])]);
 const passed=currentComplete&&legacyAssessment.passed&&missing.length===0&&criticalFailures.length===0&&score>=(scenario.scoring?.passScore??80);
 return {...legacyAssessment,score,passed:mode==='demo'?legacyAssessment.passed:passed,examinationPassed:mode==='exam'&&passed,failureReasons:failures,penaltyTrail:trail,applicability:!hasTerminal?'NOT_ASSESSED':mode==='demo'?'DEMONSTRATION':'ASSESSED',diagnosticProfile:profile.id,breakdown,missing:unique(missing),criticalFailures:unique(criticalFailures),assistance:{mode,tracking:hints.length?'DECLARED':'NOT_RECORDED',uniqueHints:hints.length,penalty:hintPenalty}};
}

/** Safety protocol grading uses committed commands and persistent physical proof, never inspection counts. */
function deriveSafetyProcess<T extends AssessmentResult>(snapshot:SessionSnapshot,scenario:Scenario,legacy:T,currentComplete:boolean,profile:DiagnosticAssessmentProfile):DiagnosticAssessmentResult {
 const mode=snapshot.mode??'practice',actor=mode==='demo'?'script':'trainee',all=inputEvents(snapshot),owned=all.filter(e=>e.learner&&e.envelope.result?.status==='COMMITTED');
 const planned=scenario.course!.steps.flatMap(s=>s.instructions.flatMap(i=>i.input?.kind==='COMMAND'?[i.input.action]:[]));
 const commandRows=owned.filter(e=>e.input.kind==='COMMAND');
 const has=(type:string,predicate:(a:Record<string,unknown>,e:InputEvent)=>boolean)=>commandRows.some(e=>e.input.kind==='COMMAND'&&e.input.action.type===type&&predicate(e.input.action as unknown as Record<string,unknown>,e));
 const safety=snapshot.state.safety,missing:string[]=[],critical:string[]=[],penaltyTrail=[...legacy.penaltyTrail];
 let evidence=false,disposition=false,terminal=false,risk=false;
 if(safety?.enabled){
  const post=planned.filter(a=>a.type==='VOLTAGE_TOOL_POSTCHECK');
  evidence=post.length>0&&post.every(a=>a.type==='VOLTAGE_TOOL_POSTCHECK'&&Object.values(safety.voltageTests).some(r=>r.toolId===a.toolId&&r.regionId===a.regionId&&r.actorId===actor&&r.configDigest===snapshot.events?.find(e=>e.sessionId===snapshot.eventSessionId&&e.configVersion===snapshot.configVersion)?.configDigest&&r.toolRevision===(safety.voltageTools[r.toolId]?.conditionRevision??safety.voltageTools[r.toolId]?.revision)&&r.preCheck==='PASSED'&&r.postCheck==='PASSED'&&r.completedAt!==undefined&&r.completedAt<=snapshot.simNow&&r.cancelledAt===undefined&&has('VOLTAGE_TOOL_PRECHECK',(x,e)=>x.toolId===r.toolId&&x.regionId===r.regionId&&e.envelope.simTimeMs<=r.startedAt)&&has('VOLTAGE_TOOL_POSTCHECK',(x,e)=>x.toolId===r.toolId&&x.regionId===r.regionId&&e.envelope.simTimeMs===r.completedAt)&&planned.filter(x=>x.type==='VOLTAGE_TEST'&&x.toolId===r.toolId).every(x=>x.type==='VOLTAGE_TEST'&&r.pointResults[x.pointId]?.[x.phase]==='DEAD'&&has('VOLTAGE_TEST',(a,e)=>a.toolId===x.toolId&&a.pointId===x.pointId&&a.phase===x.phase&&e.envelope.simTimeMs<=r.completedAt!&&has('VOLTAGE_TOOL_PRECHECK',(pre,p)=>pre.toolId===r.toolId&&pre.regionId===r.regionId&&p.envelope.simTimeMs<=e.envelope.simTimeMs)))));
  const replacements=planned.filter(a=>a.type==='VOLTAGE_TOOL_REPLACE');
  disposition=replacements.every(a=>a.type==='VOLTAGE_TOOL_REPLACE'&&has(a.type,(x,e)=>x.toolId===a.toolId&&x.replacementToolId===a.replacementToolId&&x.regionId===a.regionId&&safety.voltageTools[a.toolId]?.retiredAt===e.envelope.simTimeMs&&safety.voltageTools[a.toolId]?.replacedByToolId===a.replacementToolId&&safety.voltageTools[a.replacementToolId]?.condition==='SERVICEABLE'&&Object.values(safety.permits).some(p=>p.actorId===actor&&p.consumedByCommandId===(x.commandId??`command:${e.envelope.simTimeMs}:${p.id}`))));
  if(!replacements.length)disposition=evidence;
  const scope=scenario.fivePrevention;if(!scope?.enabled)throw new Error('SAFETY_PROCESS requires enabled scope');
  const mainIds=unique(scenario.course!.steps.flatMap(step=>step.instructions.flatMap(i=>i.until.flatMap(c=>c.target==='device'&&c.expect.contact==='OPEN'?[c.id]:[]))));
  terminal=mainIds.length>0&&mainIds.every(id=>snapshot.state.breakers[id]?.contact==='OPEN')&&Object.values(safety.isolationDevices).every(x=>x.position==='OPEN'&&x.auxiliaryPosition==='OPEN'&&!x.jammed)&&Object.values(safety.earthingDevices).every(x=>x.position==='OPEN'&&x.auxiliaryPosition==='OPEN'&&x.handle==='STOWED'&&!x.handleOwnerId&&!x.motion)&&Object.values(safety.compartments).every(x=>x.door==='CLOSED'&&x.locked&&x.occupantIds.length===0)&&Object.values(safety.portableEarths).every(x=>x.groundEnd==='DISCONNECTED'&&Object.values(x.conductors).every(c=>c?.state==='DISCONNECTED')&&!x.ownerId&&!x.workId)&&Object.values(safety.voltageTools).every(x=>!x.ownerId&&!x.regionId)&&safety.pendingTasks.length===0;
  risk=Object.values(safety.verifications).some(v=>v.actorId===actor&&v.invalidatedAt===undefined)&&Object.values(safety.permits).some(p=>p.actorId===actor&&!!p.consumedByCommandId);
  if(safety.incidents.some(x=>x.status==='ACTIVE'))critical.push('ACTIVE_SAFETY_INCIDENT');
 }
 for(const e of all){if(e.envelope.operator==='SYSTEM'&&e.envelope.result?.status==='COMMITTED'&&(e.input.kind==='FAULT_CLEAR'||e.input.kind==='COMMAND'&&e.input.action.type==='SAFETY_FAULT_CLEAR'))critical.push('INSTRUCTOR_CLEAR_IS_NOT_LEARNER_COMPLETION');if(e.learner&&e.input.kind==='COMMAND'&&hazardActions.has(e.input.action.type)&&e.envelope.result?.status==='REJECTED'){critical.push(`DANGEROUS_ATTEMPT:${e.input.action.type}`);if(!penaltyTrail.some(p=>p.eventId===e.envelope.eventId))penaltyTrail.push({eventId:e.envelope.eventId,refId:e.input.action.type,penalty:20,reason:'在安全前提不足时尝试危险操作'});}}
 if(Object.values(snapshot.state.nodes).some(n=>n.conflict))critical.push('UNRESOLVED_SOURCE_CONFLICT');
 if(legacy.failureReasons.some(x=>x.startsWith('关键错误')))critical.push('LEGACY_CRITICAL_ERROR');
 if(!risk)missing.push('SAFETY_IDENTITY_AND_AUTHORIZATION');if(!evidence)missing.push('COMMITTED_POINT_PHASE_PRE_POST_PROTOCOL');if(!disposition)missing.push('LEARNER_TOOL_DISPOSITION');if(!terminal)missing.push('CURRENT_PHYSICAL_SAFETY_TERMINAL');if(!currentComplete)missing.push('CURRENT_ENDPOINT_INCOMPLETE');
 const fractions={riskControl:risk&&!critical.length?1:0,evidence:evidence?1:0,localization:1,disposition:disposition?1:0,verification:terminal?1:0,service:1};
 const breakdown={} as DiagnosticAssessmentResult['breakdown'];for(const part of Object.keys(profile.weights) as DiagnosticAssessmentPart[]){const maximum=profile.weights[part];breakdown[part]={earned:maximum*fractions[part],maximum,applicable:maximum>0,complete:maximum===0||fractions[part]===1};}
 const score=Math.max(0,Object.values(breakdown).reduce((n,p)=>n+p.earned,0)-penaltyTrail.reduce((n,p)=>n+p.penalty,0)),passed=legacy.passed&&currentComplete&&!missing.length&&!critical.length&&score>=(scenario.scoring?.passScore??80);
 return {...legacy,score,penaltyTrail,passed:mode==='demo'?legacy.passed:passed,examinationPassed:mode==='exam'&&passed,applicability:mode==='demo'?'DEMONSTRATION':'ASSESSED',diagnosticProfile:profile.id,breakdown,missing,criticalFailures:unique(critical),failureReasons:unique([...legacy.failureReasons,...missing,...critical]),assistance:{mode,tracking:'NOT_RECORDED',uniqueHints:0,penalty:0}};
}
