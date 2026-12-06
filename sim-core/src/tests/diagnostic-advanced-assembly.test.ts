import { ConfigLoader } from '../config/ConfigLoader';
import { bundleProvider } from '../config/ConfigProvider';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import type { CaseConclusion } from '../types/DiagnosticCases';

for (const id of ['DX09_RECORDS','DX13_RECORDS']) {
 const base=new ConfigLoader('./config-data').loadBundle(id);
 for(let seed=0;seed<base.caseMaterials!.variants.length;seed++)test(`${id} seed ${seed}: official inputs, atomic restoration and replay`,()=>{
  const bundle=structuredClone(base);bundle.scenario.diagnosticCase!.seed=seed;
  const runner=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
  const restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
  try {
   runner.start();restored.start();expect(runner.isComplete()).toBe(false);
   const v=bundle.caseMaterials!.variants[seed];
   const conclusion:CaseConclusion={hypotheses:v.acceptable,scope:'仅虚拟教学报告覆盖的区域、时间窗与测点',support:v.evidence.filter(e=>e.supports.some(h=>v.acceptable.includes(h))).map(e=>e.id),counterEvidence:v.evidence.filter(e=>!e.supports.some(h=>v.acceptable.includes(h))&&e.contradicts.some(h=>!v.acceptable.includes(h))).map(e=>e.id),controls:v.requiredControls,disposition:v.id==='normal'?'monitor':'handoff',handoff:'将原始报告、质量与时序交给授权专业人员；未实施设备维修或复役',missingInformation:v.requiredMissingInformation??[]};
   runner.dispatchInput({kind:'SESSION_CONTROL',control:'PAUSE'});
   expect(runner.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'READ',reportId:v.evidence[0].id}).success).toBe(false);
   runner.dispatchInput({kind:'SESSION_CONTROL',control:'RESUME'});
   for(const e of v.evidence)expect(runner.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'READ',reportId:e.id}).success).toBe(true);
   expect(runner.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'SUBMIT',conclusion}).success).toBe(true);
   expect(runner.isComplete()).toBe(true);expect(runner.getAssessmentResult().passed).toBe(true);
   const saved=runner.exportSession();restored.restoreSession(saved);
   expect(restored.getCaseView()).toEqual(runner.getCaseView());
   const corrupt=structuredClone(saved);corrupt.diagnosticCase!.passed=false;
   const before=restored.exportSession();expect(()=>restored.restoreSession(corrupt)).toThrow();expect(restored.exportSession()).toEqual(before);
   const comparison=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(bundle.scenario.id,saved));
   expect({status:comparison.status,reason:comparison.reason,difference:comparison.firstDifference}).toMatchObject({status:'VERIFIED'});
  }finally{runner.stop();restored.stop();}
 });
}
