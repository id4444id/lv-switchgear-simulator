import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import type { EvidenceRecord, DiagnosisResult } from '../types/Diagnostics';
import type { TeachingResult } from '../engine/ScenarioRunner';
const loader = new ConfigLoader('./config-data');
const make = () => { const bundle=loader.loadBundle('DX03'); const runner=new ScenarioRunner({...bundle, clock:new ManualClock(),mode:'practice'}); return {bundle,runner}; };
test('正式证据/诊断留存并重放；学员不能通用清场，未授权维修不改变故障',()=>{
 const {bundle,runner:r}=make();
 r.injectDeviceFault('1AA0','controlPower','SYSTEM');
 const o=r.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'1AA0:control-power',checkItem:'control-power'}}) as TeachingResult;
 expect(o.success).toBe(true);
 const evidence=(o.data as {evidence:EvidenceRecord}).evidence;
 const d=r.dispatchInput({kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'controlPower',conclusion:'DEVICE_FAULT',evidenceIds:[evidence.id],counterEvidenceIds:[],missingInformation:[],recommendation:'申请授权处置',scope:'控制供电'}}) as TeachingResult;
 expect(d.success).toBe(true);
 const diagnosis=d.data as DiagnosisResult;
 expect(r.clearDeviceFault('1AA0').success).toBe(false);
 const repair=r.dispatchInput({kind:'DIAGNOSTIC',operation:'MAINTAIN',request:{targetId:'1AA0',componentId:'controlPower',actionId:'repair-controlPower',diagnosisId:diagnosis.id,evidenceIds:[evidence.id]}}) as TeachingResult;
 expect(repair.success).toBe(false); expect(repair.message).toContain('CONDITION');
 expect(r.faults!.hasActiveTarget('1AA0','controlPower')).toBe(true);
 const saved=r.exportSession(); expect(saved.schemaVersion).toBe(4); expect(saved.diagnostic!.diagnostic.evidence).toHaveLength(1);
 const restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'}); restored.restoreSession(saved); expect(restored.exportSession().diagnostic).toEqual(saved.diagnostic);
 const before=restored.exportSession(); const bad=structuredClone(before);bad.diagnostic!.diagnostic.evidence[0].id='forged';
 expect(()=>restored.restoreSession(bad)).toThrow();expect(restored.exportSession()).toEqual(before);
 const result=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(bundle.scenario.id,saved));
 expect(result.status).toBe('VERIFIED');
 r.stop();restored.stop();
});
test('缺诊断配置/伪造观测与旧v3诊断档均拒绝',()=>{
 const {bundle,runner:r}=make();
 expect(()=>new ScenarioRunner({...bundle,diagnostics:undefined})).toThrow('diagnostics');
 const invalid=r.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'x',checkItem:'x',faultId:'hidden'}} as never) as unknown as TeachingResult;
 expect(invalid.success).toBe(false);
 const saved=r.exportSession();saved.schemaVersion=3;expect(()=>r.restoreSession(saved)).toThrow();r.stop();
});

test('附加字段不能污染正式观测或诊断存档',()=>{
 const {bundle,runner:r}=make();
 const before=r.exportSession().diagnostic;
 for(const event of [
 {kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'1AA0:position',checkItem:'position',phase:'invented'}},
 {kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'x',conclusion:'INSUFFICIENT_EVIDENCE',scope:'d',evidenceIds:[],counterEvidenceIds:[],missingInformation:[],recommendation:'',extra:true}}
 ]) expect((r.dispatchInput(event as never) as unknown as TeachingResult).success).toBe(false);
 expect(r.exportSession().diagnostic).toEqual(before);
 const saved=r.exportSession(); const candidate=new ScenarioRunner({...bundle,clock:new ManualClock()});expect(()=>candidate.restoreSession(saved)).not.toThrow();r.stop();candidate.stop();
});

test('正式诊断命令ID去重跨保存恢复，不重复生成证据',()=>{
 const {bundle,runner:r}=make();
 const input={kind:'DIAGNOSTIC',commandId:'measure-1',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'1AA0:position',checkItem:'position'}} as const;
 expect(r.dispatchInput(input).success).toBe(true);
 expect(r.dispatchInput(input).status).toBe('DUPLICATE');
 expect(r.exportSession().diagnostic!.diagnostic.evidence).toHaveLength(1);
 const saved=r.exportSession(),restored=new ScenarioRunner({...bundle,clock:new ManualClock()});restored.restoreSession(saved);
 expect(restored.dispatchInput(input).status).toBe('DUPLICATE');
 expect(restored.exportSession().diagnostic!.diagnostic.evidence).toHaveLength(1);
 r.stop();restored.stop();
});
