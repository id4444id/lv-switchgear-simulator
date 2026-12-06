import { ConfigLoader } from '../config/ConfigLoader';
import { bundleProvider } from '../config/ConfigProvider';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
function fixture() {
 const bundle=new ConfigLoader('./config-data').loadBundle('DX_MODEL_LAB');
 const runner=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});runner.start();return {bundle,runner};
}
test('model lab actual Runner advances time, records only past trace, and cools only disconnected region',()=>{
 const {runner}=fixture();
 try {
  const read=(pointId:string)=>runner.getTeachingView().find(x=>x.pointId===pointId)!.reading!.value as number;
  const before=[1,2,3,4].map(i=>read(`${i}AA0:teaching-temperature`));
  runner.dispatchInput({kind:'ADVANCE_TIME',durationMs:2500});
  const after=[1,2,3,4].map(i=>read(`${i}AA0:teaching-temperature`));expect(after).not.toEqual(before);
  const trace=runner.getTeachingView().find(x=>x.pointId==='virtual-lv-bus-A-N')!;
  expect(trace.history.map(x=>x.simTime)).toContain(2000);expect(trace.history.every(x=>x.simTime<=2500)).toBe(true);
  runner.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_OPEN',breakerId:'1AA0'}});
  expect(runner.getState().nodes.BUS1.energized).toBe(false);expect(runner.getState().nodes.BUS2.energized).toBe(true);
  runner.dispatchInput({kind:'ADVANCE_TIME',durationMs:60000});
  const cooled=[1,2,3,4].map(i=>read(`${i}AA0:teaching-temperature`));expect(cooled[0]).toBeLessThan(after[0]);
  for(let i=1;i<4;i++)expect(cooled[i]).toBeGreaterThan(after[i]);
  expect(runner.getTeachingView().find(x=>x.pointId==='virtual-lv-bus-A-N')!.reading!.quality).toBe('UNKNOWN');
 } finally {runner.stop();}
});
test('model lab saves and restores atomically and canonical replay verifies',()=>{
 const {runner,bundle}=fixture();let restored:ScenarioRunner|undefined;
 try {
  runner.dispatchInput({kind:'ADVANCE_TIME',durationMs:2500});
  const saved=runner.exportSession();
  restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});restored.start();restored.restoreSession(saved);
  expect(restored.getTeachingView()).toEqual(runner.getTeachingView());
  runner.dispatchInput({kind:'ADVANCE_TIME',durationMs:5000});restored.dispatchInput({kind:'ADVANCE_TIME',durationMs:5000});
  expect(restored.getTeachingView()).toEqual(runner.getTeachingView());
  const before=restored.exportSession(),invalid=structuredClone(before);invalid.teachingMeasurements!.histories['virtual-lv-bus-A-N'][0].value=Infinity;
  expect(()=>restored!.restoreSession(invalid)).toThrow();expect(restored.exportSession()).toEqual(before);
  const final=runner.exportSession();const comparison=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(bundle.scenario.id,final));
  if(comparison.status!=='VERIFIED')throw new Error(JSON.stringify({status:comparison.status,reason:comparison.reason,difference:comparison.firstDifference}));
  expect(comparison.status).toBe('VERIFIED');
 } finally {runner.stop();restored?.stop();}
});

test('free model lab cannot earn course pass solely from empty objectives',()=>{const {runner}=fixture();try{expect(runner.isComplete()).toBe(false);expect(runner.getAssessmentResult()).toMatchObject({passed:false,applicability:'NOT_ASSESSED'});}finally{runner.stop();}});

test('normal laboratory view distinguishes sensitive and tolerant loads through pause restore and replay',()=>{
 const {runner,bundle}=fixture();let restored:ScenarioRunner|undefined;
 try {
  const response=(r:ScenarioRunner,id:string)=>r.getTeachingView().find(p=>p.id===id)!.loadResponse!;
  expect(runner.getTeachingView()).toHaveLength(8);
  runner.dispatchInput({kind:'ADVANCE_TIME',durationMs:2200});
  expect(response(runner,'virtual-bus1-recording')).toMatchObject({status:'PENDING_MANUAL_RESTART',profile:{restart:'MANUAL',holdMs:100}});
  expect(response(runner,'virtual-bus1-tolerant-load')).toMatchObject({status:'HOLDING',profile:{restart:'AUTOMATIC',holdMs:300}});
  expect(response(runner,'virtual-bus1-recording').history).toContainEqual({simTime:2100,status:'DROPPED'});
  runner.dispatchInput({kind:'SESSION_CONTROL',control:'PAUSE'});
  const saved=runner.exportSession(),before=structuredClone(saved.teachingMeasurements);
  runner.getTeachingView();runner.getTeachingView();expect(runner.exportSession().teachingMeasurements).toEqual(before);
  restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});restored.start();restored.restoreSession(saved);
  expect(restored.getTeachingView()).toEqual(runner.getTeachingView());
  for(const r of [runner,restored]){r.dispatchInput({kind:'SESSION_CONTROL',control:'RESUME'});r.dispatchInput({kind:'ADVANCE_TIME',durationMs:1000});}
  expect(restored.getTeachingView()).toEqual(runner.getTeachingView());
  expect(response(restored,'virtual-bus1-recording').status).toBe('PENDING_MANUAL_RESTART');
  expect(response(restored,'virtual-bus1-tolerant-load').status).toBe('HOLDING');
  const replay=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(bundle.scenario.id,runner.exportSession()));
  expect(replay.status).toBe('VERIFIED');
 }finally{runner.stop();restored?.stop();}
});
