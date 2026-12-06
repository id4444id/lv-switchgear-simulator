import { MeasurementEngine } from '../engine/MeasurementEngine';
import { DiagnosticEngine } from '../engine/DiagnosticEngine';
import { HISTORY_LIMITS } from '../engine/HistoryCapacity';
import type { DiagnosticContext } from '../types/Diagnostics';

const context:DiagnosticContext={actorId:'actor',sessionId:'long',epoch:1,configDigest:'digest',simTime:1,dependencies:{}};
test('容量耗尽前真实采样，拒绝后不读取/丢失历史，完整导出恢复仍可核验证据',()=>{
 let reads=0;
 const engine=new MeasurementEngine([{id:'unsupported',targetId:'device',checkItems:['position'],unit:null,sourceId:'source',capability:'SUPPORTED',dependencyKeys:[]}],()=>{reads++;return {value:null,unit:null,quality:'UNKNOWN',sourceId:'source',message:'unknown'};});
 const diagnostic=new DiagnosticEngine();
 for(let n=0;n<HISTORY_LIMITS.observations;n++) diagnostic.recordObservation(engine.observe({targetId:'device',pointId:'unsupported',checkItem:'position'},context));
 const before=engine.exportState(), evidence=diagnostic.exportState();
 expect(()=>engine.observe({targetId:'device',pointId:'unsupported',checkItem:'position'},context)).toThrow('HISTORY_CAPACITY_EXCEEDED');
 expect(reads).toBe(HISTORY_LIMITS.observations);expect(engine.exportState()).toEqual(before);
 expect(()=>diagnostic.recordObservation(before.observations[0])).toThrow('HISTORY_CAPACITY_EXCEEDED');
 expect(diagnostic.exportState()).toEqual(evidence);
 const restored=new DiagnosticEngine();restored.restoreState(evidence);expect(restored.getEvidence()).toHaveLength(HISTORY_LIMITS.evidence);
 expect(restored.verify([evidence.evidence[0].id],0,context,'SAFE_HANDOFF',true).ok).toBe(false);
 const copy=new MeasurementEngine([],()=>{throw Error('must not read');});copy.restoreState(before);expect(copy.getCapacity().remaining).toBe(0);
 expect(()=>copy.restoreState({...before,observations:[...before.observations,before.observations[0]]})).toThrow();expect(copy.exportState()).toEqual(before);
});

test('判断达到上限仍可导出报告数据、查询旧判断与校验，拒绝不消耗ID',()=>{
 const diagnostic=new DiagnosticEngine();
 const submission={targetId:'device',causeCategory:'unresolved',conclusion:'INSUFFICIENT_EVIDENCE' as const,evidenceIds:[],counterEvidenceIds:[],missingInformation:['现场资料'],recommendation:'隔离交接',scope:'本教学设备'};
 for(let n=0;n<HISTORY_LIMITS.diagnoses;n++) diagnostic.submit(submission,context);
 const saved=diagnostic.exportState();
 expect(()=>diagnostic.submit(submission,context)).toThrow('HISTORY_CAPACITY_EXCEEDED');
 expect(diagnostic.exportState()).toEqual(saved);
 expect(diagnostic.getDiagnosis('diagnosis:1')!.status).toBe('INSUFFICIENT');
 const restored=new DiagnosticEngine();restored.restoreState(saved);expect(restored.exportState()).toEqual(saved);
 expect(restored.verify([],0,context,'SAFE_HANDOFF',true).ok).toBe(false);
});
