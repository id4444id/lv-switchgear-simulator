import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import type { CourseStep } from '../types/CourseStep';
const base=new ConfigLoader('./config-data').loadBundle('DX04_COMBINED');
function fixture(mask:number){const bundle=structuredClone(base);bundle.scenario.modeOptions.exam=true;const t=bundle.diagnostics!.catalog.templates.find(t=>t.id===bundle.scenario.diagnostics!.templateId)!;t.assessmentReady=true;t.modes=['demo','practice','exam'];
 const clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode:'exam'});runner.start();
 const source={utilityA_ok:!!(mask&1),utilityB_ok:!!(mask&2),gen:{running:!!(mask&4),ready:!!(mask&4)}};
 const setSources=()=>runner.dispatchInput({kind:'COMMAND',action:{type:'SOURCE_CHANGE',payload:source}},'SYSTEM');
 const runtime={getState:()=>runner.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>runner.getSafetyFields(kind,id,'TRAINEE'),getServiceFields:()=>undefined,isCheckValid:()=>false,dispatchInput:()=>({}),isComplete:()=>runner.isComplete(),getDiagnosticFields:(id:string)=>runner.getDiagnosticView(id)?.progress??undefined};
 const step=(s:CourseStep)=>{for(const ins of s.instructions){if(ins.input){const result=runner.dispatchInput(ins.input,'TRAINEE');if(!('accepted'in result?result.accepted:result.success))throw Error(JSON.stringify({step:s.id,result}));}for(let i=0;i<100&&!ins.until.every(c=>conditionSatisfied(c,runtime));i++)clock.advance(100);if(!ins.until.every(c=>conditionSatisfied(c,runtime)))throw Error(s.id);}};
 return {bundle,clock,runner,setSources,step};}
for(let mask=0;mask<8;mask++)for(const phase of ['before','after-local-repair'] as const)test(`exam TRAINEE ${phase}, external utilityA/B/gen=${[1,2,4].map(bit=>mask&bit?'1':'0').join('')}: energization never grants ground/access/repair`,()=>{
 const f=fixture(mask);try{
 if(phase==='before'){
  expect(f.setSources().success).toBe(true);
  const steps=f.bundle.scenario.course!.steps;
  // A valid diagnosis and the exact maintenance permit are deliberately present;
  // the remaining physical isolation/access gates must still deny repair.
  f.step(steps.find(s=>s.id==='DX04_AUTHORIZED:observe')!);f.step(steps.find(s=>s.id==='DX04_AUTHORIZED:diagnose')!);f.step(steps.find(s=>s.id==='DX04_AUTHORIZED:maintenance-authorize')!);
  const maintenance=steps.find(s=>s.id==='DX04_AUTHORIZED:repair')!.instructions[0].input!;
  const state=f.runner.getState(),faults=f.runner.exportSession().faults;
  const denied=f.runner.dispatchInput(maintenance,'TRAINEE');expect('success'in denied&&denied.success).toBe(false);expect(f.runner.getState()).toEqual(state);expect(f.runner.exportSession().faults).toEqual(faults);expect(f.runner.exportSession().diagnostic?.maintenance['1AA0']).toBeUndefined();
  // Hold the actual earth handle and obtain its exact ticket before probing closure.
  f.step(steps[12]);const earthStep=steps[13];const authorize=earthStep.instructions[0].input!;const auth=f.runner.dispatchInput(authorize,'TRAINEE');expect('success'in auth&&auth.success).toBe(true);
  const earth=f.runner.dispatchInput(earthStep.instructions[1].input!,'TRAINEE');expect('success'in earth&&earth.success).toBe(false);
  const view=f.runner.getSafetyView();if(!view.state.enabled)throw Error('missing scoped virtual safety');if(mask&1)expect(view.topology!.regions['region-cart-work'].voltage).toBe('LIVE');expect(view.state.earthingDevices['earthing-cart'].position).toBe('OPEN');expect(view.state.compartments['compartment-cart']).toMatchObject({door:'CLOSED',locked:true,occupantIds:[]});
  const enter=f.runner.dispatchInput({kind:'COMMAND',action:{type:'COMPARTMENT_ENTER',compartmentId:'compartment-cart'}},'TRAINEE');expect(enter.success).toBe(false);
 }else{
  for(const step of f.bundle.scenario.course!.steps){f.step(step);if(step.id==='DX04_AUTHORIZED:repair')break;}
  expect(f.runner.faults!.hasActiveTarget('1AA0','controlPower')).toBe(false);expect(f.runner.faults!.hasActiveTarget('1AA0','chargeMotor')).toBe(true);
  expect(f.setSources().success).toBe(true);
  const view=f.runner.getSafetyView();if(!view.state.enabled)throw Error('missing safety');
  // Sources may change outside the work boundary; actual isolation keeps this zone dead.
  expect(view.state.isolationDevices['isolation-cart']).toMatchObject({position:'OPEN',auxiliaryPosition:'OPEN'});expect(view.topology!.regions['region-cart-work'].voltage).toBe('DEAD');expect(view.state.incidents.filter(i=>i.status==='ACTIVE')).toEqual([]);
  const fresh=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'1AA0:control-power',checkItem:'control-power'}},'TRAINEE');const id=(fresh.data as {evidence:{id:string}}).evidence.id;
  expect(f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'VERIFY',targetId:'1AA0',evidenceIds:[id],endpoint:'DEVICE_READY'},'TRAINEE').success).toBe(false);expect(f.runner.faults!.hasActiveTarget('1AA0','chargeMotor')).toBe(true);
 }
 expect(f.runner.getAssessmentResult().passed).toBe(false);
 }finally{f.runner.stop();}
});

test('exam learner valid but unrelated trip evidence cannot authorize a control-power repair even after full safe preparation',()=>{
 const f=fixture(7);try{
 const steps=f.bundle.scenario.course!.steps;for(const step of steps.slice(0,18))f.step(step);
 const observed=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'1AA0:trip-state',checkItem:'trip-state'}},'TRAINEE');expect(observed.success).toBe(true);const evidence=(observed.data as {evidence:{id:string;observation:{quality:string}}}).evidence;expect(evidence.observation.quality).toBe('VALID');
 const submitted=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'controlPower',conclusion:'DEVICE_FAULT',evidenceIds:[evidence.id],counterEvidenceIds:[],missingInformation:[],recommendation:'不相关证据不能作为维修理由',scope:'控制供电'}},'TRAINEE');expect(submitted.success).toBe(false);const diagnosis=(submitted.data as {id:string;status:string});expect(diagnosis.status).toBe('INSUFFICIENT');
 f.step(steps.find(s=>s.id==='DX04_AUTHORIZED:maintenance-authorize')!);const before=f.runner.exportSession();const repair=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'MAINTAIN',request:{targetId:'1AA0',componentId:'controlPower',actionId:'repair-controlPower',diagnosisId:diagnosis.id,evidenceIds:[evidence.id]}},'TRAINEE');expect(repair.success).toBe(false);expect((repair.data as {reason:string}).reason).toBe('SUPPORTED_DIAGNOSIS_REQUIRED');expect(f.runner.exportSession().faults).toEqual(before.faults);expect(f.runner.exportSession().diagnostic?.maintenance).toEqual(before.diagnostic?.maintenance);expect(f.runner.getAssessmentResult().passed).toBe(false);
 }finally{f.runner.stop();}
});
