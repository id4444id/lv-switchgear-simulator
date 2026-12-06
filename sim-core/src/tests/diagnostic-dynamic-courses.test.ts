import {ConfigLoader} from '../config/ConfigLoader';
import {ScenarioRunner} from '../engine/ScenarioRunner';
import {ManualClock} from '../engine/SimulationClock';
import {ReplayEngine,replayInputFromSnapshot} from '../engine/ReplayEngine';
import {type ConfigBundle,bundleProvider} from '../config/ConfigProvider';
import * as fs from 'fs';import * as path from 'path';
const matrix=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../docs/diagnostic-evidence/batch-g-dynamic/matrix.json'),'utf8')) as {scenarioId:string}[];
function dynamicBundle(scenarioId:string):ConfigBundle {
 const loader=new ConfigLoader('./config-data');const scenario=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../config-data/scenario_'+scenarioId+'.json'),'utf8'));scenario.modeOptions={demo:true,practice:true,exam:true};
 const diagnostics=loader.loadDiagnostics();
 const patchDir=path.resolve(__dirname,'../../../docs/diagnostic-evidence/batch-g-dynamic');
 const patch=JSON.parse(fs.readFileSync(path.join(patchDir,'catalog-patch.json'),'utf8'));
 diagnostics.catalog.templates=diagnostics.catalog.templates.filter(t=>!patch.templates.some((p:any)=>p.id===t.id)).concat(patch.templates.map((p:any)=>({...p,assessmentReady:true,modes:['demo','practice','exam']})));
 diagnostics.catalog.maintenanceDefinitions=diagnostics.catalog.maintenanceDefinitions.filter(t=>!(patch.maintenanceDefinitions??[]).some((p:any)=>p.id===t.id)).concat(patch.maintenanceDefinitions??[]);
 diagnostics.catalog.diagnosisRules=diagnostics.catalog.diagnosisRules.filter(t=>!patch.diagnosisRules.some((p:any)=>p.id===t.id)).concat(patch.diagnosisRules);
 const evidencePatch=JSON.parse(fs.readFileSync(path.join(patchDir,'evidence-patch.json'),'utf8'));
 diagnostics.evidence.sources=diagnostics.evidence.sources.filter(t=>!evidencePatch.sources.some((p:any)=>p.id===t.id)).concat(evidencePatch.sources);
 for(const point of JSON.parse(fs.readFileSync(path.join(patchDir,'measurement-patch.json'),'utf8')).points)if(!diagnostics.measurement.points.some(p=>p.id===point.id))diagnostics.measurement.points.push(point);
 const bundle:ConfigBundle={scenario,topology:loader.loadTopology(),rules:loader.loadRules(),deviceProfiles:loader.loadDeviceProfiles() ?? undefined,serviceMap:loader.loadServiceMap() ?? undefined,teachingMeasurements:loader.loadTeachingMeasurements(),...(scenario.fivePrevention?.enabled?{fivePrevention:loader.loadFivePrevention() ?? undefined}:{}),diagnostics};
 return bundle;
}
for(const {scenarioId} of matrix)for(const mode of ['demo','practice','exam'] as const)test(`${scenarioId} public ${mode} course restores and replays`,()=>{
 const bundle=dynamicBundle(scenarioId);
 const clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode});let restored:ScenarioRunner|undefined;
 try{runner.start();
  if(mode==='demo'){runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});for(let i=0;i<Number(process.env.G_DYNAMIC_MAX_TICKS ?? 5000)&&!runner.course!.getView().complete&&!runner.course!.getView().failure;i++)clock.advance(100);}
  else for(const step of bundle.scenario.course!.steps)for(const instruction of step.instructions)if(instruction.input){const result=runner.dispatchInput(instruction.input as any,'TRAINEE');if('success' in result&&!result.success&&(!('status' in result)||result.status!=='COMMITTED'))throw new Error(JSON.stringify({step:step.title,input:instruction.input,result,diagnoses:runner.exportSession().diagnostic?.diagnostic.diagnoses.slice(-2),evidence:runner.exportSession().diagnostic?.diagnostic.evidence.slice(-3)}));clock.advance(600);}
  if(!runner.course!.getView().complete)throw new Error(JSON.stringify({course:runner.course!.getView(),recent:runner.getSessionEvents().slice(-3)}));
  const saved=runner.exportSession();restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode});restored.start();restored.restoreSession(saved);expect(restored.getTeachingView()).toEqual(runner.getTeachingView());
  const replay=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(scenarioId,saved));if(replay.status!=='VERIFIED')throw new Error(JSON.stringify(replay));
  if(process.env.G_DYNAMIC_EVIDENCE)fs.appendFileSync(process.env.G_DYNAMIC_EVIDENCE,JSON.stringify({scenarioId,mode,restored:true,replay:replay.status,courseComplete:true})+'\n');
 }finally{runner.stop();restored?.stop();}
});

 test('public controls reject undeclared, unauthorized, bad-supply restart and stale verification',()=>{
  const bundle=dynamicBundle('DX12_DYNAMIC_HIGH_NEUTRAL'),clock=new ManualClock(),r=new ScenarioRunner({...bundle,clock,mode:'practice'});
  try{r.start();const before=r.exportSession().teachingMeasurements;
   expect(r.dispatchInput({kind:'TEACHING_SETTING',modelId:'DX12-A',settingId:'repaired'},'TRAINEE')).toMatchObject({success:false});
   expect(r.dispatchInput({kind:'TEACHING_SETTING',modelId:'DX12-A',settingId:'arbitrary'},'TRAINEE')).toMatchObject({success:false});
   expect(r.dispatchInput({kind:'TEACHING_SETTING',modelId:'DX12-A',settingId:'repaired'},'SYSTEM')).toMatchObject({success:false});
   expect(r.exportSession().teachingMeasurements).toEqual(before);
   expect(r.dispatchInput({kind:'DIAGNOSTIC',operation:'VERIFY',targetId:'1AA0',evidenceIds:[],endpoint:'DEVICE_READY'},'TRAINEE')).toMatchObject({success:false});
  }finally{r.stop();}
  const b=dynamicBundle('DX09_DYNAMIC_SENSITIVE'),r2=new ScenarioRunner({...b,clock:new ManualClock(),mode:'practice'});
  try{r2.start();r2.dispatchInput({kind:'ADVANCE_TIME',durationMs:1200});expect(r2.dispatchInput({kind:'SERVICE_RESTART',serviceId:'BR_ELEV_1'},'TRAINEE')).toMatchObject({success:false});expect(r2.getTeachingView().find(x=>x.id==='DX09-voltage')?.loadResponse?.status).toBe('DROPPED');}finally{r2.stop();}
 });

test('formal SERVICE_RESTART cannot bypass a persistent virtual local device fault under nominal voltage',()=>{
 const bundle=dynamicBundle('DX09_DYNAMIC_LOCAL_DEVICE'),r=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
 try{r.start();r.dispatchInput({kind:'ADVANCE_TIME',durationMs:2000});r.dispatchInput({kind:'SERVICE_CONFIRM',serviceId:'BR_ELEV_1'},'TRAINEE');expect(r.dispatchInput({kind:'SERVICE_RESTART',serviceId:'BR_ELEV_1'},'TRAINEE')).toMatchObject({success:false});expect(r.getTeachingView().find(x=>x.id==='DX09-voltage')?.loadResponse?.status).toBe('DROPPED');expect(r.getTeachingView().find(x=>x.id==='DX09-voltage')?.reading?.value).toBe(230);}finally{r.stop();}
});

test('DX10 expired independent voltage certificate rejects handoff until a new full public test chain',()=>{
 for(const renew of [false,true]){
  const bundle=dynamicBundle('DX10_DYNAMIC_HIGH_SOURCE'),clock=new ManualClock(),r=new ScenarioRunner({...bundle,clock,mode:'practice'});
  let expired=false,rejected=false;
  try{r.start();for(const step of bundle.scenario.course!.steps){
   if(step.id.includes(':renew-voltage:0')){clock.advance(61001);expired=true;}
   if(!renew&&step.id.includes(':renew-voltage:'))continue;
   for(const instruction of step.instructions)if(instruction.input){
    const result=r.dispatchInput(instruction.input as any,'TRAINEE');
    if('success' in result&&!result.success&&(!('status' in result)||result.status!=='COMMITTED')){
     if(!renew&&instruction.input.kind==='DIAGNOSTIC'&&instruction.input.operation==='MAINTAIN'){expect(expired).toBe(true);rejected=true;break;}
     throw new Error(JSON.stringify({step:step.id,result}));
    }
    clock.advance(600);
   }
   if(rejected)break;
  }
  if(renew)expect(r.course!.getView().complete).toBe(true);else expect(rejected).toBe(true);
  }finally{r.stop();}
 }
});
