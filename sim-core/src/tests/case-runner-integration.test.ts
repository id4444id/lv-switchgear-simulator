import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import path from 'path';

test.each(['CA01','CA02','CA03','CA04'])('%s accepted report remains incomplete until its configured physical safety endpoint', id => {
 const bundle=new ConfigLoader(path.resolve(__dirname,'../../config-data')).loadBundle(id),clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode:'practice'});runner.start();
 try{
 expect(bundle.scenario.fivePrevention?.enabled).toBe(true);expect(bundle.scenario.diagnosticCase?.requiredPhysicalEndpoint).toEqual({targetId:'1AA0',endpoint:'SAFE_STOP'});
 const materials=bundle.caseMaterials!,variant=materials.variants[bundle.scenario.diagnosticCase!.seed%materials.variants.length];
 for(const e of variant.evidence)expect(runner.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'READ',reportId:e.id},'TRAINEE').success).toBe(true);
 const c={hypotheses:variant.acceptable,scope:'仅教学报告所列设备和时间窗，独立虚拟柜不映射为高压实机',support:variant.evidence.filter(e=>e.supports.some(h=>variant.acceptable.includes(h))).map(e=>e.id),counterEvidence:variant.evidence.filter(e=>e.contradicts.length).map(e=>e.id),controls:variant.requiredControls,missingInformation:variant.requiredMissingInformation??[],disposition:'handoff' as const,handoff:'向专业人员交接原始报告、待补资料与未决风险'};
 expect(runner.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'SUBMIT',conclusion:c},'TRAINEE').success).toBe(true);expect(runner.getCaseView()?.state).toMatchObject({reportAccepted:true,passed:false});expect(runner.isComplete()).toBe(false);expect(runner.getAssessmentResult().passed).toBe(false);
 const runtime={getState:()=>runner.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>runner.getSafetyFields(kind,id,'TRAINEE'),getServiceFields:()=>undefined,isCheckValid:()=>false,dispatchInput:()=>({}),isComplete:()=>runner.isComplete(),getDiagnosticFields:(id:string)=>runner.getDiagnosticView(id)?.progress??undefined,getCaseFields:()=>({...runner.getCaseView()?.state})};
 for(const step of bundle.scenario.course!.steps)for(const ins of step.instructions){if(ins.input?.kind==='CASE_DIAGNOSTIC')continue;if(ins.input){const r=runner.dispatchInput(ins.input,'TRAINEE');expect('accepted'in r?r.accepted:r.success).toBe(true);}for(let i=0;i<100&&!ins.until.every(c=>conditionSatisfied(c,runtime));i++)clock.advance(100);expect(ins.until.every(c=>conditionSatisfied(c,runtime))).toBe(true);}
 expect(runner.isComplete()).toBe(true);expect(runner.getAssessmentResult().passed).toBe(true);
 }finally{runner.stop();}
});
