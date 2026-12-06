import {learnerDiagnosticJournal} from '../engine/LearnerDiagnosticReport';
import type {SessionSnapshot} from '../types';

test('learner journal omits undisclosed faults, model answers and archive internals while preserving cited evidence',()=>{
  const observation={id:'observation:1',targetId:'1AA0',pointId:'1AA0:control-power',checkItem:'control-power',value:'UNAVAILABLE',unit:null,quality:'VALID',sourceId:'teaching-topology',observedAt:10};
  const snapshot={events:[],faultDefinitions:[{id:'secret-fault',title:'hidden answer'}],state:{secret:'private'},diagnostic:{diagnostic:{evidence:[{id:'evidence:1',kind:'CURRENT',observation}],diagnoses:[{id:'diagnosis:1',submittedAt:20,status:'SUPPORTED',evidenceIds:['evidence:1'],submission:{targetId:'1AA0',causeCategory:'learner-choice',conclusion:'DEVICE_FAULT',counterEvidenceIds:[],scope:'current device',missingInformation:[],recommendation:'check permit'}}]},maintenance:{},verifications:{}}} as unknown as SessionSnapshot;
  const ongoing=learnerDiagnosticJournal(snapshot,false),text=JSON.stringify(ongoing);
  expect(text).not.toMatch(/secret-fault|hidden answer|private|SUPPORTED|faultDefinitions|configDigest/);
  expect(ongoing.timeline).toHaveLength(2);expect(text).toContain('evidence:1');expect(text).toContain('learner-choice');
  expect(JSON.stringify(learnerDiagnosticJournal(snapshot,true))).toContain('SUPPORTED');
  expect(snapshot.diagnostic!.diagnostic.evidence[0].observation).toEqual(observation);
});

test('learner journal retains both repairs, settings and case choices without claiming verified replay',()=>{
 const event=(sequence:number,input:unknown,status='COMMITTED',operator='TRAINEE')=>({protocolVersion:1,sessionId:'s',eventId:`e:${sequence}`,sequence,simTimeMs:sequence,configVersion:'v',configDigest:'d',operator,origin:'EXTERNAL',event:input,result:{status}});
 const maintain=(actionId:string,diagnosisId:string)=>({kind:'DIAGNOSTIC',operation:'MAINTAIN',request:{targetId:'1AA0',componentId:'controlPower',actionId,diagnosisId,evidenceIds:['evidence:1']}});
 const conclusion={hypotheses:['learner-choice'],scope:'read window',support:['R1'],counterEvidence:['R2'],controls:['handoff'],disposition:'handoff',handoff:'professional review'};
 const snapshot={mode:'demo',recordingStatus:'COMPLETE',events:[event(1,maintain('repair-first','d:1')),event(2,maintain('repair-second','d:2')),event(3,maintain('rejected','d:2'),'REJECTED'),event(4,{kind:'TEACHING_SETTING',modelId:'model',settingId:'setting'}),event(5,{kind:'SERVICE_RESTART',serviceId:'pump'}),event(6,{kind:'FAULT_CLEAR',deviceId:'1AA0'},'COMMITTED','SYSTEM')],diagnosticCase:{caseId:'CA01',variantId:'secret-answer',readEvidence:['R1','R2'],conclusion,passed:true,feedback:['secret expected choice']},diagnostic:{diagnostic:{evidence:[],diagnoses:[]},maintenance:{'1AA0':{simTime:2,kind:'REPAIR',diagnosisId:'d:2'}},verifications:{}}} as unknown as SessionSnapshot;
 const journal=learnerDiagnosticJournal(snapshot,false),serialized=JSON.stringify(journal);
 expect(journal.timeline.filter(item=>item.kind==='DISPOSITION')).toHaveLength(2);expect(serialized).toContain('repair-first');expect(serialized).toContain('repair-second');expect(serialized).not.toContain('rejected');
 expect(journal.timeline.some(item=>item.kind==='MODEL_SETTING')).toBe(true);expect(journal.timeline.some(item=>item.kind==='SERVICE_RESTART')).toBe(true);
 expect(journal.teaching).toMatchObject({demonstration:true,teacherCleanupCount:1,cleanupCountsAsLearnerRepair:false});expect(journal.replay.status).toBe('NOT_VERIFIED');
 expect(journal.caseSummary?.conclusion).toEqual(conclusion);expect(serialized).not.toMatch(/secret-answer|secret expected choice|"accepted"/);expect(JSON.stringify(learnerDiagnosticJournal(snapshot,true))).toContain('"accepted":true');
});
