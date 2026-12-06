import {ConfigLoader} from '../config/ConfigLoader';
import {ScenarioRunner} from '../engine/ScenarioRunner';
import {ManualClock,SessionClock} from '../engine/SimulationClock';

test('both clocks keep nested teaching waits monotonic and execute each due task once',()=>{
  for(const clock of [new ManualClock(),new SessionClock()]) {
    const log:number[]=[];
    clock.schedule(10,()=>{log.push(clock.now());clock.advance(30);log.push(clock.now());});
    clock.schedule(20,()=>log.push(clock.now()));clock.schedule(35,()=>log.push(clock.now()));
    clock.advance(15);expect(log).toEqual([10,20,35,40]);expect(clock.now()).toBe(40);expect(clock.pendingCount()).toBe(0);
    expect(()=>clock.advance(-1)).toThrow('INVALID_CLOCK_ADVANCE');
    if(clock instanceof SessionClock)clock.cancelAll();
  }
});

test('audit hard limit rejects before changing physical facts, retains all admitted events and marks the recording incomplete',()=>{
  const bundle=new ConfigLoader('./config-data').loadBundle('S1_T1_MAINT_TO_T2'),clock=new SessionClock();
  const runner=new ScenarioRunner({...bundle,clock,mode:'practice'});
  try {
    for(let index=0;index<24000;index++)runner.dispatchInput({kind:'SESSION_CONTROL',control:'SET_SPEED',speed:1});
    const before=runner.exportSession();expect(before.events).toHaveLength(24000);
    const result=runner.dispatchInput({kind:'COMMAND',action:{type:'SOURCE_CHANGE',payload:{utilityA_ok:false}}},'SYSTEM');
    expect(result).toMatchObject({success:false,status:'REJECTED',reasonCode:'SESSION_HISTORY_CAPACITY'});
    const after=runner.exportSession();expect(after.events).toEqual(before.events);expect(after.state).toEqual(before.state);
    expect(after.recordingStatus).toBe('LEGACY_LOG_INCOMPLETE');expect(clock.isPaused()).toBe(true);
  }finally{runner.stop();clock.cancelAll();}
},60000);

test('diagnostic command identity survives beyond the old 256 limit and restoration never samples a duplicate',()=>{
  const bundle=new ConfigLoader('./config-data').loadBundle('DX03'),clock=new ManualClock();
  const runner=new ScenarioRunner({...bundle,clock,mode:'practice'}),restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
  try {
    const request={targetId:'1AA0',pointId:'1AA0:spring-energy',checkItem:'spring-energy'};
    for(let index=0;index<300;index++)runner.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request,commandId:`retained:${index}`});
    const snapshot=runner.exportSession();expect(snapshot.seenCommandIds).toHaveLength(300);
    restored.restoreSession(snapshot);
    const duplicate=restored.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request,commandId:'retained:0'});
    expect(duplicate).toMatchObject({status:'DUPLICATE'});expect(restored.exportSession().diagnostic!.measurements.observations).toHaveLength(300);
    const before=restored.getState(),bad=structuredClone(snapshot);bad.seenCommandIds=Array.from({length:24001},(_,index)=>`overflow:${index}`);
    expect(()=>restored.restoreSession(bad)).toThrow('去重容量');expect(restored.getState()).toEqual(before);
  } finally {runner.stop();restored.stop();}
});
