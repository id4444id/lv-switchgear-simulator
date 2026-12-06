import {ConfigLoader} from '../config/ConfigLoader';
import {ScenarioRunner} from '../engine/ScenarioRunner';
import {ManualClock} from '../engine/SimulationClock';
import {SafetyRuntime} from '../engine/SafetyRuntime';
import {ActionExecutor} from '../engine/ActionExecutor';
import {RuleEngine} from '../engine/RuleEngine';
import {PowerFlowSolver} from '../engine/PowerFlowSolver';
import {DeviceModelManager} from '../models/DeviceModelManager';
import type {Action,SessionSnapshot,SessionInput,SafetyEvaluationContext} from '../types';
const bundle=new ConfigLoader('./config-data').loadBundle('DX08');let prepared:SessionSnapshot;
beforeAll(()=>{const clock=new ManualClock(),r=new ScenarioRunner({...bundle,clock,mode:'practice'});r.start();try{
 for(const step of bundle.scenario.course!.steps.slice(0,9))for(const i of step.instructions)if(i.input){if(i.input.kind!=='COMMAND')throw Error('expected command prefix');expect(r.dispatchInput(i.input,'TRAINEE').success).toBe(true);clock.advance(1000);}prepared=r.exportSession();
}finally{r.stop();}});
function fixture(){
 const clock=new ManualClock(),r=new ScenarioRunner({...bundle,clock,mode:'practice'});r.restoreSession(prepared);let serial=0;
 const send=(action:Action)=>r.dispatchInput({kind:'COMMAND',action:{...action,commandId:action.commandId??`async-permit-${++serial}`}},'TRAINEE');
 const auth=(n:number)=>{const o=r.getSafetyActionOptions('cabinet-cart','TRAINEE').find(o=>o.action.type==='AUTHORIZE_OPERATION'&&o.action.stepId===`WF1_VIRTUAL_TRUCK_ACTION_${String(n).padStart(2,'0')}`);if(!o||o.action.type!=='AUTHORIZE_OPERATION')throw Error('authorization');expect(send(o.action).success).toBe(true);return o.action.permitId;};
 const state=()=>{const s=r.getState().safety;if(!s?.enabled)throw Error('safety');return s;};
 const l1:Action={type:'VOLTAGE_TEST',toolId:'voltage-tool-spare',pointId:'test-point-cart',phase:'L1',commandId:'original-l1'};
 const l2:Action={type:'VOLTAGE_TEST',toolId:'voltage-tool-spare',pointId:'test-point-cart',phase:'L2',commandId:'next-l2'};
 const firstPermit=auth(9);expect(send(l1).success).toBe(true);const secondPermit=auth(10);
 return {clock,r,send,state,l1,l2,firstPermit,secondPermit,stop:()=>{r.stop();expect(clock.pendingCount()).toBe(0);}};
}
test('异步L1完成不消费后授同point同type L2票，L2能正式提交',()=>{const f=fixture();try{
 expect(f.state().permits[f.firstPermit].consumedByCommandId).toBe('original-l1');f.clock.advance(499);expect(f.state().permits[f.secondPermit].consumedByCommandId).toBeUndefined();f.clock.advance(1);expect(f.state().permits[f.secondPermit].consumedByCommandId).toBeUndefined();
 expect(Object.values(f.state().voltageTests).at(-1)!.phaseResults.L1).toBe('DEAD');expect(f.send(f.l2).success).toBe(true);expect(f.state().permits[f.secondPermit].consumedByCommandId).toBe('next-l2');
}finally{f.stop();}});
test('pending保存恢复后完成不偷取已领L2票',()=>{const f=fixture();let restored:ScenarioRunner|undefined;try{
 f.clock.advance(200);const snapshot=f.r.exportSession(),clock=new ManualClock();f.r.stop();restored=new ScenarioRunner({...bundle,clock,mode:'practice'});restored.restoreSession(snapshot);clock.advance(299);clock.advance(1);const s=restored.getState().safety;if(!s?.enabled)throw Error('safety');expect(s.permits[f.secondPermit].consumedByCommandId).toBeUndefined();expect(s.permits[f.firstPermit].consumedByCommandId).toBe('original-l1');expect(restored.dispatchInput({kind:'COMMAND',action:f.l2},'TRAINEE').success).toBe(true);restored.stop();expect(clock.pendingCount()).toBe(0);
}finally{restored?.stop();f.stop();}});
test('旧commandId改相重放不消费后授票或改变事实',()=>{const f=fixture();try{
 f.clock.advance(500);const before=f.r.getState();expect(f.send({...f.l2,commandId:'original-l1'})).toMatchObject({status:'DUPLICATE',noChange:true});expect(f.r.getState()).toEqual(before);expect(f.state().permits[f.secondPermit].consumedByCommandId).toBeUndefined();
}finally{f.stop();}});
test.each(['actor','operator','action','target']as const)('完成仍拒绝不匹配的%s且保持许可',mismatch=>{const f=fixture();try{
 const state=f.r.getState(),s=state.safety;if(!s?.enabled)throw Error('safety');const task=s.pendingTasks.find(t=>t.kind==='VOLTAGE_TEST')!;
 const models=new DeviceModelManager();models.initFromTopology(bundle.topology);const runtime=new SafetyRuntime(bundle.topology,bundle.fivePrevention!,bundle.scenario.fivePrevention as Extract<NonNullable<typeof bundle.scenario.fivePrevention>,{enabled:true}>,models);
 const executor=new ActionExecutor({deviceModelManager:models,ruleEngine:new RuleEngine(bundle.rules,{topology:bundle.topology}),powerFlowSolver:new PowerFlowSolver(bundle.topology),safetyRuntime:runtime});
 const context:SafetyEvaluationContext={simNow:f.r.getSimTime(),actorId:task.actorId,operator:task.operator,mode:'practice',configDigest:s.configDigest,inputKind:'CONTROLLABLE_COMMAND'};const before=structuredClone(state);
 if(mismatch==='action')expect(()=>runtime.plan({...f.l1,phase:'L2'},state,context,task.id)).toThrow('安全任务与待完成动作不匹配');else if(mismatch==='target')expect(()=>runtime.plan({...f.l1,pointId:'test-point-fixed'},state,context,task.id)).toThrow();else expect(executor.completeSafetyTask(task.id,state,{...context,...(mismatch==='actor'?{actorId:'other'}:{operator:'SCRIPT' as const})}).result).toMatchObject({success:false,reasonCode:'SAFETY_TASK_MISMATCH'});
 expect(state).toEqual(before);expect(s.permits[f.secondPermit].consumedByCommandId).toBeUndefined();
}finally{f.stop();}});
test('检测期间真实工具故障仍拒绝完成，不形成有效证据或偷取消费',()=>{const f=fixture();try{
 expect(f.r.dispatchInput({kind:'COMMAND',action:{type:'SAFETY_FAULT_INJECT',faultId:'midflight',targetId:'voltage-tool-spare',faultKind:'VOLTAGE_TOOL_FAILURE'}},'SYSTEM').success).toBe(true);f.clock.advance(500);expect(f.r.getSafetyFields('voltageTest','region-cart-work')?.valid).not.toBe(true);expect(f.state().pendingTasks).toHaveLength(0);expect(f.state().permits[f.secondPermit].consumedByCommandId).toBeUndefined();
}finally{f.stop();}});

test('外部伪造completingTaskId或真实任务完成事件均不能绕过授权及任务信任边界',()=>{
 const clock=new ManualClock(),r=new ScenarioRunner({...bundle,clock,mode:'practice'});r.restoreSession(prepared);
 try{
  const phase:Action={type:'VOLTAGE_TEST',toolId:'voltage-tool-spare',pointId:'test-point-cart',phase:'L1',commandId:'external-forged-completion'};
  const before=r.getState();
  const forged={kind:'COMMAND',action:{...phase,completingTaskId:'forged-task'}} as unknown as SessionInput;
  expect(r.dispatchInput(forged,'TRAINEE')).toMatchObject({success:false});
  expect(r.getState()).toEqual(before);
  const auth=r.getSafetyActionOptions('cabinet-cart','TRAINEE').find(o=>o.action.type==='AUTHORIZE_OPERATION'&&o.action.stepId==='WF1_VIRTUAL_TRUCK_ACTION_09');
  if(!auth)throw Error('missing actual authorization');
  expect(r.dispatchInput({kind:'COMMAND',action:auth.action},'TRAINEE').success).toBe(true);
  expect(r.dispatchInput({kind:'COMMAND',action:{...phase,commandId:'actual-pending-l1'}},'TRAINEE').success).toBe(true);
  const pendingState=r.getState(),s=pendingState.safety;if(!s?.enabled)throw Error('safety');
  const task=s.pendingTasks.find(t=>t.kind==='VOLTAGE_TEST');if(!task)throw Error('missing actual pending task');
  expect(r.dispatchInput({kind:'SAFETY_TASK_COMPLETED',taskId:task.id} as unknown as SessionInput,'TRAINEE')).toMatchObject({success:false,reasonCode:'INVALID_SESSION_INPUT'});
  expect(r.getState()).toEqual(pendingState);
 }finally{r.stop();expect(clock.pendingCount()).toBe(0);}
});
