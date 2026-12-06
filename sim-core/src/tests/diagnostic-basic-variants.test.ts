import fs from 'fs';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { profilesForScenario } from '../config/ConfigProvider';
import { bundleProvider } from '../config/ConfigProvider';
import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { planSafetyFault } from '../engine/SafetyFaultEngine';
import { basicDiagnosticObservation } from '../engine/BasicDiagnosticProjection';
import { conditionSatisfied } from '../engine/CourseRunner';

const baseBundles=new Map<string,ReturnType<ConfigLoader['loadBundle']>>();
function fixture(id:string, mode:'demo'|'practice'|'exam') {
 const baseId=id==='DX05_TRANSIENT'?'DX03_RESET':id==='DX02_PUMP'?'DX02_SERVICE_RECOVERY':id.startsWith('DX01_')||id.startsWith('DX06_')||id.startsWith('DX07_')||id.endsWith('_STOP')?'DX05_SAFE_HANDOFF':'DX04_AUTHORIZED';
 if(!baseBundles.has(baseId))baseBundles.set(baseId,new ConfigLoader('./config-data').loadBundle(baseId));
 const bundle=structuredClone(baseBundles.get(baseId)!);
 bundle.scenario=JSON.parse(fs.readFileSync(`./config-data/scenario_${id}.json`,'utf8'));bundle.deviceProfiles=profilesForScenario(bundle.scenario,bundle.deviceProfiles);
 const patch=JSON.parse(fs.readFileSync('../docs/diagnostic-evidence/batch-g-basic/catalog-patch.json','utf8'));
 bundle.diagnostics!.catalog.templates.push(...patch.templates.filter((t:{id:string})=>!bundle.diagnostics!.catalog.templates.some(x=>x.id===t.id)));
 bundle.diagnostics!.catalog.diagnosisRules.push(...patch.diagnosisRules.filter((r:{id:string})=>!bundle.diagnostics!.catalog.diagnosisRules.some(x=>x.id===r.id)));bundle.diagnostics!.catalog.maintenanceDefinitions.push(...patch.maintenanceDefinitions.filter((x:{id:string})=>!bundle.diagnostics!.catalog.maintenanceDefinitions.some(y=>y.id===x.id)));
 const points=JSON.parse(fs.readFileSync('../docs/diagnostic-evidence/batch-g-basic/measurement-points-patch.json','utf8')).points.filter((p:{targetId:string})=>p.targetId==='1AA0');bundle.diagnostics!.measurement.points.push(...points.filter((p:{id:string})=>!bundle.diagnostics!.measurement.points.some(x=>x.id===p.id)));
 const template=bundle.diagnostics!.catalog.templates.find(x=>x.id===id)!;template.assessmentReady=true;template.modes=['demo','practice','exam'];
 bundle.scenario.modeOptions={demo:true,practice:true,exam:true};
 const clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode});runner.start();return {bundle,clock,runner};
}
for(const id of ['DX04_AUTHORIZED','DX04_MOTOR','DX04_COMBINED','DX05_TRANSIENT','DX02_PUMP','DX01_BOUNDARY_A','DX01_BOUNDARY_B','DX06_RESPONSE_A','DX06_RESPONSE_B','DX07_POSITION_A','DX07_POSITION_B','DX07_FEEDBACK_STOP','DX07_MECHANISM_STOP','DX03_TAG_STOP','DX03_KEY_STOP','DX05_INDICATION_STOP','DX01_BRANCH_STOP']) for(const mode of ['demo','practice','exam'] as const) test(`${id}: ${mode} uses canonical learner commands`,()=>{
 if(process.env.DIAGNOSTIC_PROGRESS)process.stderr.write(`${id} ${mode} start\n`);
 const f=fixture(id,mode);try {
 if(id==='DX01_BRANCH_STOP')expect(f.runner.getState().nodes['BUS1'].energized).toBe(true);
 const runtime={getState:()=>f.runner.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>f.runner.getSafetyFields(kind,id,'TRAINEE'),getServiceFields:(id:string)=>({...f.runner.services!.getViews().find(x=>x.branchId===id)}),isCheckValid:()=>false,dispatchInput:()=>({}),isComplete:()=>f.runner.isComplete(),getDiagnosticFields:(id:string)=>f.runner.getDiagnosticView(id)?.progress ?? undefined};
 // Demo's script executor and assessment modes receive identical public inputs.
 if(mode==='demo'){f.runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});for(let n=0;n<1200&&!f.runner.course!.getView().complete&&!f.runner.course!.getView().failure;n++)f.clock.advance(100);}
 else for(const step of f.bundle.scenario.course!.steps) for(const ins of step.instructions){
  if(ins.input){const r=f.runner.dispatchInput(ins.input,'TRAINEE');if(!('accepted' in r?r.accepted:r.success))throw Error(JSON.stringify({step:step.id,input:ins.input,result:r}));}
  if(step.id.endsWith(':mch-recharge')){expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');f.clock.advance(499);expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');f.clock.advance(1);expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');}
  for(let i=0;i<100&&!ins.until.every(c=>conditionSatisfied(c,runtime));i++)f.clock.advance(100);
  if(!ins.until.every(c=>conditionSatisfied(c,runtime)))throw Error(JSON.stringify({step:step.id,until:ins.until,diagnostics:f.runner.exportSession().diagnostic,course:f.runner.course!.getView()}));
  if(id==='DX04_COMBINED'&&step.id==='DX04_AUTHORIZED:repair'){const faults=f.runner.exportSession().faults??[];expect(faults.some(x=>x.faultId.includes('chargeMotor'))).toBe(true);expect(faults.some(x=>x.faultId.includes('controlPower'))).toBe(false);}
 }
 if(id.endsWith('_STOP')){const safety=f.runner.getState().safety;if(!safety?.enabled)throw Error('missing safety');if(id.startsWith('DX07_'))expect(safety.faults[id+':initial'].active).toBe(true);expect(safety.compartments['compartment-cart']).toMatchObject({door:'CLOSED',locked:true,occupantIds:[]});expect(safety.earthingDevices['earthing-cart'].position).toBe('OPEN');}
 if(id==='DX04_MOTOR'||id==='DX04_COMBINED')expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
 if(id==='DX03_TAG_STOP')expect(f.runner.getState().breakers['1AA0'].tag_LOTO).toBe('ON');
 if(id==='DX03_KEY_STOP')expect(f.runner.getState().breakers['1AA0'].keySlot).toBe('KEY_T1_LINK');
 if(id==='DX05_INDICATION_STOP')expect(f.runner.getState().breakers['1AA0']).toMatchObject({protection_indication:'TRIPPED',trip_state:'NOT_TRIPPED'});
 f.clock.advance(200);
 if(!f.runner.isComplete())throw Error(JSON.stringify({course:f.runner.course!.getView(),recent:f.runner.getSessionEvents().slice(-5),diag:f.runner.exportSession().diagnostic}));expect(f.runner.getAssessmentResult().passed).toBe(true);
 expect(f.runner.exportSession().diagnostic?.verifications?.['1AA0'].endpoint).toBe(id==='DX02_PUMP'?'SERVICE_RESTORED':id.endsWith('_STOP')?'SAFE_STOP':id.startsWith('DX01_')||id.startsWith('DX06_')||id.startsWith('DX07_')?'SAFE_HANDOFF':'DEVICE_READY');
 if(id.endsWith('_STOP')){
  const saved=f.runner.exportSession();f.runner.restoreSession(saved);expect(f.runner.isComplete()).toBe(true);
  const denied=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'VERIFY',targetId:'1AA0',evidenceIds:[id==='DX01_BRANCH_STOP'?'evidence:4':'evidence:3'],endpoint:'DEVICE_READY'},'TRAINEE');expect('success' in denied&&denied.success).toBe(false);
  if(mode==='practice'){const result=new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(id,saved));expect(result.status).toBe('VERIFIED');}
 }
 }finally{f.runner.stop();}
});

test('basic projection distinguishes generator running from ready and auxiliary feedback from actual contacts',()=>{
 const f=fixture('DX05_TRANSIENT','practice');try{const state=structuredClone(f.runner.getState());state.sources.gen={running:true,ready:false};
 expect(basicDiagnosticObservation(state,'GEN:basic:running','GEN')?.value).toBe(true);
 expect(basicDiagnosticObservation(state,'GEN:basic:ready','GEN')?.value).toBe(false);
 state.breakers['1AA0'].pos='CONNECTED';state.breakers['1AA0'].position_contacts={CE:false,CT:true,CD:false};
 expect(basicDiagnosticObservation(state,'1AA0:basic:actual-position','1AA0')?.value).toBe('CONNECTED');
 expect(basicDiagnosticObservation(state,'1AA0:basic:position-agreement','1AA0')?.value).toBe(false);
 delete state.breakers['1AA0'].position_contacts;
 expect(basicDiagnosticObservation(state,'1AA0:basic:position-agreement','1AA0')?.quality).toBe('UNKNOWN');
 expect(basicDiagnosticObservation(state,'GEN:basic:ready','1AA0')).toBeUndefined();
 }finally{f.runner.stop();}
});

for(const id of ['DX04_AUTHORIZED','DX04_MOTOR','DX04_COMBINED','DX05_TRANSIENT','DX02_PUMP','DX01_BOUNDARY_A','DX01_BOUNDARY_B','DX06_RESPONSE_A','DX06_RESPONSE_B','DX07_POSITION_A','DX07_POSITION_B','DX07_FEEDBACK_STOP','DX07_MECHANISM_STOP','DX03_TAG_STOP','DX03_KEY_STOP','DX05_INDICATION_STOP','DX01_BRANCH_STOP']) test(`${id}: evidence-free guess cannot authorize disposition or complete`,()=>{
 const f=fixture(id,'exam');try{
 const result=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'controlPower',conclusion:'DEVICE_FAULT',evidenceIds:[],counterEvidenceIds:[],missingInformation:['缺少当前观测'],recommendation:'继续检查',scope:'虚拟教学'}},'TRAINEE');
 expect('success' in result && result.success).toBe(false);
 expect(f.runner.getDiagnosticView('1AA0')?.diagnoses[0].status).toBe('INSUFFICIENT');
 expect(f.runner.exportSession().diagnostic?.maintenance['1AA0']).toBeUndefined();expect(f.runner.isComplete()).toBe(false);expect(f.runner.getAssessmentResult().passed).toBe(false);
 }finally{f.runner.stop();}
});

test('DX07 feedback failure blocks earth permission; instructor feedback clearing is not mechanical restoration or course credit',()=>{
 const f=fixture('DX07_FEEDBACK_STOP','practice');try{
 const before=f.runner.getState();expect(basicDiagnosticObservation(before,'isolation-cart:basic:position-agreement','isolation-cart')?.value).toBe(false);
 expect(basicDiagnosticObservation(before,'isolation-cart:basic:position-feedback','isolation-cart')?.quality).toBe('UNKNOWN');
 const denied=f.runner.dispatchInput({kind:'COMMAND',action:{type:'EARTHING_CLOSE',earthingDeviceId:'earthing-cart'}},'TRAINEE');expect('accepted' in denied&&denied.accepted).toBe(false);
 const after=structuredClone(before);if(!after.safety?.enabled)throw Error('missing safety');
 // An isolated unit-model instructor repair changes feedback only, never learner state/credit.
 planSafetyFault({type:'SAFETY_FAULT_CLEAR',faultId:'DX07_FEEDBACK_STOP:initial'},after.safety,f.bundle.fivePrevention!,{operator:'SYSTEM',actorId:'system',mode:'practice',simNow:0,configDigest:after.safety.configDigest,inputKind:'DEVICE_FAULT'});if(!before.safety?.enabled||!after.safety?.enabled)throw Error('explicit virtual safety scope required');
 expect(after.safety.isolationDevices['isolation-cart'].position).toBe(before.safety.isolationDevices['isolation-cart'].position);
 expect(after.safety.earthingDevices['earthing-cart'].position).toBe(before.safety.earthingDevices['earthing-cart'].position);
 expect(f.runner.exportSession().diagnostic?.maintenance['1AA0']).toBeUndefined();expect(f.runner.isComplete()).toBe(false);expect(f.runner.getAssessmentResult().passed).toBe(false);
 }finally{f.runner.stop();}
});
