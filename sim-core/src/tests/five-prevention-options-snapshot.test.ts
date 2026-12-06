import {ConfigLoader} from '../config/ConfigLoader';
import {ScenarioRunner} from '../engine/ScenarioRunner';
import {ManualClock} from '../engine/SimulationClock';
import type {GlobalState} from '../types';

for(const id of ['WF1_VIRTUAL_TRUCK','WF2_VIRTUAL_FIXED','WF3_VIRTUAL_RING','WF4_BACKFEED'])test(`${id}: one coherent options snapshot equals independent fresh preflights and remains read-only across real changes`,()=>{
 const bundle=new ConfigLoader('./config-data').loadBundle(id),clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode:'practice'});
 try{
  const devices=runner.getSafetyView().deviceIds;
  const snapshots=jest.spyOn(runner as unknown as {safetySnapshotState:()=>GlobalState},'safetySnapshotState');
  const check=()=>{
   const state=runner.getState(),history=runner.getOperationLog(),course=runner.getCourseView(),score=runner.getScore();
   for(const deviceId of devices){
    snapshots.mockClear();const options=runner.getSafetyActionOptions(deviceId);expect(options.length).toBeGreaterThan(0);expect(snapshots).toHaveBeenCalledTimes(1);
    for(const option of options){const independent=runner.evaluateSafetyAction(option.action);expect(option.result).toEqual(independent);expect(option.available).toBe(Boolean(independent.success&&independent.allowed));}
   }
   expect(runner.getState()).toEqual(state);expect(runner.getOperationLog()).toEqual(history);expect(runner.getCourseView()).toEqual(course);expect(runner.getScore()).toBe(score);
  };
  check();expect(runner.executeAction({type:'VERIFY_DEVICE',deviceId:devices[0]}).success).toBe(true);clock.advance(61001);check();
 }finally{runner.stop();}
});

test('disabled legacy options do not allocate a safety snapshot or fabricate safety capabilities',()=>{
 const runner=new ScenarioRunner({...new ConfigLoader('./config-data').loadBundle('S1_T1_MAINT_TO_T2'),clock:new ManualClock()});
 try{const snapshots=jest.spyOn(runner as unknown as {safetySnapshotState:()=>GlobalState},'safetySnapshotState');expect(runner.getSafetyActionOptions('1AA0')).toEqual([]);expect(snapshots).not.toHaveBeenCalled();}finally{runner.stop();}
});
