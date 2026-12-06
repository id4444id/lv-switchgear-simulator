import { ConfigLoader } from '../config/ConfigLoader';
import { bundleProvider } from '../config/ConfigProvider';
import { validateConfigBundle } from '../config/validate';
import { ScenarioRunner, TeachingResult } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import type { Action, EvidenceRecord } from '../types';
function fixture() {
 const bundle=new ConfigLoader('./config-data').loadBundle('DX08'),clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode:'practice'});runner.start();let serial=0;
 const runtime={getState:()=>runner.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>runner.getSafetyFields(kind,id),getDiagnosticFields:(id:string)=>runner.getDiagnosticView(id)?.progress,isCheckValid:()=>false,dispatchInput:()=>({}),isComplete:()=>runner.isComplete()};
 const cmd=(action:Action,operator:'TRAINEE'|'SYSTEM'='TRAINEE')=>runner.dispatchInput({kind:'COMMAND',action},operator);
 const steps=(from:number,to:number)=>{for(const step of bundle.scenario.course!.steps.slice(from-1,to))for(const i of step.instructions){if(i.input)expect((runner.dispatchInput(i.input) as TeachingResult).success).toBe(true);for(let n=0;n<2000&&!i.until.every(c=>conditionSatisfied(c,runtime));n++)clock.advance(100);expect(i.until.every(c=>conditionSatisfied(c,runtime))).toBe(true);}};
 const auth=(n:number,action:Action)=>{expect(cmd({type:'AUTHORIZE_OPERATION',permitId:`projection-${++serial}`,ticketId:'ticket-WF1_VIRTUAL_TRUCK',stepId:`WF1_VIRTUAL_TRUCK_ACTION_${String(n).padStart(2,'0')}`,deviceId:'cabinet-cart'}).success).toBe(true);expect(cmd(action).success).toBe(true);};
 const full=()=>{auth(8,{type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-spare',regionId:'region-cart-work'});for(const [index,phase] of (['L1','L2','L3']as const).entries()){auth(9+index,{type:'VOLTAGE_TEST',toolId:'voltage-tool-spare',pointId:'test-point-cart',phase});clock.advance(500);}auth(12,{type:'VOLTAGE_TOOL_POSTCHECK',toolId:'voltage-tool-spare',regionId:'region-cart-work'});};
 const observe=(field:'voltage-tool-condition'|'voltage-test-status',toolId='voltage-tool-spare')=>{const result=runner.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:`1AA0:${toolId==='voltage-tool-shared'?field:field==='voltage-tool-condition'?'voltage-tool-spare-condition':'voltage-test-spare-status'}`,checkItem:toolId==='voltage-tool-shared'?field:field==='voltage-tool-condition'?'voltage-tool-spare-condition':'voltage-test-spare-status',toolId}})as TeachingResult;return {result,evidence:(result.data as {evidence:EvidenceRecord}).evidence};};
 const fault=(active:boolean)=>cmd(active?{type:'SAFETY_FAULT_INJECT',faultId:'projection-failure',faultKind:'VOLTAGE_TOOL_FAILURE',targetId:'voltage-tool-spare'}:{type:'SAFETY_FAULT_CLEAR',faultId:'projection-failure'},'SYSTEM');
 return {bundle,runner,clock,cmd,steps,full,observe,fault};
}
test('healthy tool inspection and ordinary indication never generate a voltage certificate',()=>{
 const f=fixture();try{
  const before=f.runner.getState();
  expect(f.observe('voltage-tool-condition').evidence.observation).toMatchObject({quality:'VALID',value:'SERVICEABLE'});
  expect(f.observe('voltage-test-status').evidence.observation).toMatchObject({quality:'UNKNOWN',value:null});
  expect(f.observe('voltage-test-status','not-the-bound-tool').evidence.observation).toMatchObject({quality:'UNKNOWN',capability:'UNSUPPORTED',value:null});
  expect(f.runner.getState().safety).toEqual(before.safety);expect(f.runner.getSafetyFields('voltageTest','region-cart-work')!.valid).toBe(false);
 }finally{f.runner.stop();}
});
test('real failed tool is inspectable but its voltage measurement fails; restoration cannot revive evidence',()=>{
 const f=fixture();try{
  const old=f.observe('voltage-tool-condition').evidence;
  expect(f.fault(true).success).toBe(true);
  const inspection=f.observe('voltage-tool-condition').evidence;
  expect(inspection.observation).toMatchObject({quality:'VALID',value:'FAULTED'});
  expect(f.observe('voltage-test-status').evidence.observation).toMatchObject({quality:'FAILED',value:null});
  const diagnosis=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'voltageTool',conclusion:'DEVICE_FAULT',evidenceIds:[inspection.id],counterEvidenceIds:[],scope:'仅绑定的教学验电工具',missingInformation:['现场器具校验记录'],recommendation:'停止检测并转交'}});
  expect(diagnosis.success).toBe(true);expect((diagnosis as TeachingResult).data).toMatchObject({status:'SUPPORTED'}); // 明确spare测点的独立alternative，不借原工具事实。
  expect(f.fault(false).success).toBe(true);expect(f.runner.getDiagnosticView('1AA0')!.evidence.find(e=>e.id===old.id)!.usable).toBe(false);
  expect(f.observe('voltage-test-status').evidence.observation.value).toBeNull();const noCertificate=f.runner.getState().safety;if(!noCertificate?.enabled)throw Error('missing safety');expect(Object.keys(noCertificate.voltageTests)).toEqual([]);
 }finally{f.runner.stop();}
});
test('only complete official checking certifies; failed, cleared, retested states and replay preserve scope',()=>{
 const f=fixture();try{
  f.steps(1,8);f.full();const before=f.runner.getState().safety;
  const certified=f.observe('voltage-test-status').evidence;
  expect(certified.observation).toMatchObject({quality:'VALID',value:'DEAD_VERIFIED'});expect(f.runner.getState().safety).toEqual(before);
  expect(f.fault(true).success).toBe(true);expect(f.observe('voltage-test-status').evidence.observation.quality).toBe('FAILED');
  expect(f.fault(false).success).toBe(true);expect(f.observe('voltage-test-status').evidence.observation).toMatchObject({quality:'STALE',value:null});
  expect(f.runner.getDiagnosticView('1AA0')!.evidence.find(e=>e.id===certified.id)!.usable).toBe(false);
  f.full();expect(f.observe('voltage-test-status').evidence.observation.value).toBe('DEAD_VERIFIED');
  const saved=f.runner.exportSession();const restored=new ScenarioRunner({...f.bundle,clock:new ManualClock(),mode:'practice'});
  try{restored.restoreSession(saved);expect(restored.getDiagnosticView('1AA0')).toEqual(f.runner.getDiagnosticView('1AA0'));
   const bad=structuredClone(saved);bad.diagnostic!.deviceFacts['safety-diagnostic:1AA0:voltage-test-spare-status'].revision=0;
   const unchanged=restored.exportSession();expect(()=>restored.restoreSession(bad)).toThrow();expect(restored.exportSession()).toEqual(unchanged);
  }finally{restored.stop();}
  const replay=new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot('DX08',saved));
  expect({status:replay.status,reason:replay.reason,difference:replay.firstDifference}).toMatchObject({status:'VERIFIED'});
 }finally{f.runner.stop();}
});
test('simulation expiry makes diagnostic evidence stale and never substitutes a fresh certificate',()=>{
 const f=fixture();try{f.steps(1,8);f.full();const record=f.observe('voltage-test-status').evidence;const safety=f.runner.getState().safety;if(!safety?.enabled)throw Error('missing safety');
  const expiry=Object.values(safety.voltageTests)[0].expiresAt!;f.clock.advance(expiry-f.runner.getSimTime());
  expect(f.observe('voltage-test-status').evidence.observation).toMatchObject({quality:'STALE',value:null});expect(f.runner.getDiagnosticView('1AA0')!.evidence.find(e=>e.id===record.id)!.usable).toBe(false);
 }finally{f.runner.stop();}
});
test('disabled safety scope cannot expose the global configured certificate measurement',()=>{
 const bundle=new ConfigLoader('./config-data').loadBundle('DX03'),r=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
 try{const result=r.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId:'1AA0',pointId:'1AA0:voltage-test-status',checkItem:'voltage-test-status',toolId:'voltage-tool-shared'}})as TeachingResult;expect((result.data as {evidence:EvidenceRecord}).evidence.observation).toMatchObject({quality:'UNKNOWN',value:null});expect(r.getState().safety?.enabled).not.toBe(true);}finally{r.stop();}
});
test('assembly rejects wrong tool, region, device domain and ordinary-point safety bindings',()=>{
 const base=new ConfigLoader('./config-data').loadBundle('DX08');
 for(const modify of [(p:any)=>p.safetyToolId='missing',(p:any)=>p.safetyRegionId='region-fixed-work',(p:any)=>p.toolIds=['other'],(p:any)=>p.field='contact']){
  const b=structuredClone(base),point=b.diagnostics!.measurement.points.find(p=>p.field==='voltage-test-status')!;modify(point);
  expect(validateConfigBundle({...b,scenarios:[b.scenario]}).some(p=>p.includes('measurement-points'))).toBe(true);
 }
});

test('原工具和库存备件健康/验电测点严格分离，旧工具清场不会借备件证据复活',()=>{const f=fixture();try{expect(f.observe('voltage-tool-condition','voltage-tool-shared').evidence.observation.value).toBe('FAULTED');expect(f.observe('voltage-tool-condition').evidence.observation.value).toBe('SERVICEABLE');f.steps(1,8);f.full();expect(f.observe('voltage-test-status').evidence.observation.value).toBe('DEAD_VERIFIED');expect(f.observe('voltage-test-status','voltage-tool-shared').evidence.observation).toMatchObject({quality:'FAILED',value:null});const safety=f.runner.getState().safety;if(!safety?.enabled)throw Error('missing');const fault=Object.values(safety.faults).find(f=>f.active&&f.targetId==='voltage-tool-shared')!;expect(f.cmd({type:'SAFETY_FAULT_CLEAR',faultId:fault.id},'SYSTEM').success).toBe(true);expect(f.observe('voltage-tool-condition','voltage-tool-shared').evidence.observation.value).toBe('FAULTED');expect(f.observe('voltage-test-status','voltage-tool-shared').evidence.observation.value).toBeNull();expect(f.observe('voltage-test-status').evidence.observation.value).toBe('DEAD_VERIFIED');}finally{f.runner.stop();}});

test('仅备用工具健康不能支持原工具故障；不存在的tool不能借任一工具证据',()=>{const f=fixture();try{const spare=f.observe('voltage-tool-condition').evidence;expect(spare.observation.value).toBe('SERVICEABLE');const result=f.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'voltageTool',conclusion:'DEVICE_FAULT',evidenceIds:[spare.id],counterEvidenceIds:[],scope:'不能从备用健康推断原工具故障',missingInformation:['原工具独立观测'],recommendation:'补充对应身份的检查'}})as TeachingResult;expect(result.success).toBe(false);expect(result.data).toMatchObject({status:'INSUFFICIENT'});expect(f.observe('voltage-test-status','nonexistent').evidence.observation).toMatchObject({capability:'UNSUPPORTED',quality:'UNKNOWN',value:null});}finally{f.runner.stop();}});
