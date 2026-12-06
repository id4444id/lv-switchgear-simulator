import fs from 'fs';
import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
let cachedBase:ReturnType<ConfigLoader['loadBundle']>|undefined;
const matrix: {scenarioId:string;materialsId:string;seed:number;variant:string}[]=JSON.parse(fs.readFileSync('../docs/diagnostic-evidence/batch-g-cases/case-matrix.json','utf8'));
function fixture(id:string,mode:'demo'|'practice'|'exam'){
 cachedBase ??= new ConfigLoader('./config-data').loadBundle('DX07_MECHANISM_STOP');const bundle=structuredClone(cachedBase);
 bundle.scenario=JSON.parse(fs.readFileSync(`./config-data/scenario_${id}.json`,'utf8'));bundle.caseMaterials=JSON.parse(fs.readFileSync(`./config-data/case_${bundle.scenario.diagnosticCase!.materialsId}_materials.json`,'utf8'));
 for(const file of ['batch-g-basic','batch-g-cases']){const patch=JSON.parse(fs.readFileSync(`../docs/diagnostic-evidence/${file}/catalog-patch.json`,'utf8'));for(const key of ['templates','diagnosisRules','maintenanceDefinitions'] as const){for(const item of patch[key]){const index=bundle.diagnostics!.catalog[key].findIndex(x=>x.id===item.id);if(index<0)bundle.diagnostics!.catalog[key].push(item);else (bundle.diagnostics!.catalog[key] as unknown[])[index]=item;}}}
 const points=JSON.parse(fs.readFileSync('../docs/diagnostic-evidence/batch-g-basic/measurement-points-patch.json','utf8')).points.filter((x:{targetId:string})=>x.targetId==='1AA0');for(const p of points)if(!bundle.diagnostics!.measurement.points.some(x=>x.id===p.id))bundle.diagnostics!.measurement.points.push(p);
 const template=bundle.diagnostics!.catalog.templates.find(x=>x.id===id)!;template.assessmentReady=true;template.modes=['demo','practice','exam'];bundle.scenario.modeOptions={demo:true,practice:true,exam:true};
 const clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode});runner.start();return {bundle,clock,runner};
}
for(const row of matrix)for(const mode of ['demo','practice','exam'] as const)test(`${row.scenarioId} ${row.variant} ${mode}: accepted report needs real safe stop`,()=>{
 const f=fixture(row.scenarioId,mode);try{
 const runtime={getState:()=>f.runner.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>f.runner.getSafetyFields(kind,id,'TRAINEE'),getServiceFields:()=>undefined,isCheckValid:()=>false,dispatchInput:()=>({}),isComplete:()=>f.runner.isComplete(),getDiagnosticFields:(id:string)=>f.runner.getDiagnosticView(id)?.progress??undefined,getCaseFields:()=>({...f.runner.getCaseView()?.state})};
 if(mode==='demo'){f.runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});for(let i=0;i<800&&!f.runner.course!.getView().complete&&!f.runner.course!.getView().failure;i++)f.clock.advance(100);}
 else for(const step of f.bundle.scenario.course!.steps)for(const ins of step.instructions){
  if(ins.input){const result=f.runner.dispatchInput(ins.input,'TRAINEE');if(!('accepted' in result?result.accepted:result.success))throw Error(JSON.stringify({step:step.id,result}));
   if(ins.input.kind==='CASE_DIAGNOSTIC'&&ins.input.operation==='SUBMIT'){expect(f.runner.getCaseView()?.state).toMatchObject({reportAccepted:true,passed:false,physicalEndpoint:{verified:false}});expect(f.runner.isComplete()).toBe(false);expect(f.runner.getAssessmentResult().passed).toBe(false);}
  }
  for(let i=0;i<100&&!ins.until.every(c=>conditionSatisfied(c,runtime));i++)f.clock.advance(100);
  if(!ins.until.every(c=>conditionSatisfied(c,runtime)))throw Error(JSON.stringify({step:step.id,until:ins.until,case:f.runner.getCaseView(),diag:f.runner.getDiagnosticView('1AA0')}));
 }
 f.clock.advance(200);if(!f.runner.isComplete())throw Error(JSON.stringify({course:f.runner.course!.getView(),case:f.runner.getCaseView(),recent:f.runner.getSessionEvents().slice(-5)}));
 expect(f.runner.getCaseView()?.state).toMatchObject({reportAccepted:true,passed:true,physicalEndpoint:{targetId:'1AA0',endpoint:'SAFE_STOP',verified:true}});expect(f.runner.getAssessmentResult().passed).toBe(true);
 const safety=f.runner.getState().safety;if(!safety?.enabled)throw Error('missing virtual safety scope');expect(safety.compartments['compartment-cart']).toMatchObject({door:'CLOSED',locked:true,occupantIds:[]});expect(safety.earthingDevices['earthing-cart']).toMatchObject({position:'OPEN',handle:'STOWED'});
 if(mode==='practice'&&row.variant==='insufficient'){const saved=f.runner.exportSession();f.runner.restoreSession(saved);expect(f.runner.isComplete()).toBe(true);expect(new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(row.scenarioId,saved)).status).toBe('VERIFIED');const missing=structuredClone(saved);delete missing.diagnostic!.verifications!['1AA0'];f.runner.restoreSession(missing);expect(f.runner.getCaseView()?.state).toMatchObject({reportAccepted:true,passed:false});expect(f.runner.isComplete()).toBe(false);}
 }finally{f.runner.stop();}
});
