import { ConfigLoader } from '../config/ConfigLoader';
import { safetyFixture } from './fixtures/fivePrevention';
import { loadFrontendPure } from './helpers/loadFrontendPure';
async function setup(testDurationMs = 0) {
  const fixture=safetyFixture(),loader=new ConfigLoader('./config-data'),scenario=loader.loadScenario('S1_T1_MAINT_TO_T2');
  scenario.fivePrevention=fixture.scope;scenario.events=[];scenario.course=undefined;scenario.procedure=undefined;scenario.scoring.requiredCheckIds=[];
  fixture.definition.voltageTools.forEach(tool=>tool.testDurationMs=testDurationMs);fixture.definition.earthingDevices.forEach(device=>device.motionMs=0);fixture.definition.compartments.forEach(device=>device.motionMs=0);
  const provider={ shared:{ topology:fixture.topology,rules:loader.loadRules(),fivePrevention:fixture.definition },catalog:{ scenarios:[{ id:scenario.id,modeOptions:{ demo:true,practice:true,exam:true } }] },preloadScenario:async()=>({ scenario }) };
  const operations=loadFrontendPure('animation/deviceOperation.ts');
  const { SimBridge }=loadFrontendPure('bridge/SimBridge.ts',{ 'lv-switchgear-sim-core':require('../browser'),'./configProvider':{ BrowserConfigProvider:{ create:async()=>provider } },'../animation/deviceOperation':operations });
  const bridge=new SimBridge();await bridge.initialize();
  return { bridge,scenario,operations,load:()=>bridge.loadScenario(scenario.id,'practice') };
}
describe('WF22–25 real bridge/session integration (provider I/O isolated, no browser claim)',()=>{
  test('old/free sessions explicitly stay disabled with empty options, not a fabricated five-prevention pass',async()=>{
    const { bridge }=await setup();try { expect(bridge.getSafetyWorkspace('1AA0').runtime).toMatchObject({ enabled:false,state:{ enabled:false } });expect(bridge.getSafetyActionOptions('1AA0')).toEqual([]); } finally { bridge.stopScenario(); }
  });
  test('snapshots are stable between publications despite real clock/preview timestamps; returned state and definitions are protected',async()=>{
    const { bridge,load }=await setup();try { await load(); const snapshot=bridge.getSafetyWorkspace('cabinet-fixed');
      await new Promise(resolve=>setTimeout(resolve,5));expect(bridge.getSafetyWorkspace('cabinet-fixed')).toBe(snapshot);
      expect(Object.isFrozen(snapshot.runtime.state)).toBe(true);expect(Object.isFrozen(snapshot.definition)).toBe(true);expect(snapshot.actions.length).toBeGreaterThan(10);
      expect(()=>{ snapshot.definition.devices[0].label='changed'; }).toThrow();expect(bridge.getSafetyDefinition().devices[0].label).not.toBe('changed');
    } finally { bridge.stopScenario(); }
  });
  test('actual formal action submits once through core; conductor-before-ground rejection preserves mechanisms and tools and exposes official error',async()=>{
    const { bridge,load }=await setup();try { await load();let snapshot=bridge.getSafetyWorkspace('cabinet-fixed');
      const verify=snapshot.actions.find((option:any)=>option.action.type==='VERIFY_DEVICE');expect(verify.available).toBe(true);
      expect(bridge.dispatchSafetyAction('cabinet-fixed',verify.action,snapshot.epoch).success).toBe(true);
      snapshot=bridge.getSafetyWorkspace('cabinet-fixed');const ground=snapshot.actions.find((option:any)=>option.action.type==='PORTABLE_EARTH_PHASE_CONNECT');
      const before=bridge.getState().safety;const rejected=bridge.dispatchSafetyAction('cabinet-fixed',ground.action,snapshot.epoch);
      expect(rejected.success).toBe(false);expect(rejected.error).toBeTruthy();const after=bridge.getState().safety;
      for(const key of ['portableEarths','earthingDevices','isolationDevices','voltageTools','permits']) expect(after[key]).toEqual(before[key]);
    } finally { bridge.stopScenario(); }
  });
  test('device/main leases, pause, stale epoch and neighbouring target reject without consuming safety facts',async()=>{
    const { bridge,load,operations }=await setup();try { await load();const first=bridge.getSafetyWorkspace('cabinet-fixed'),option=first.actions.find((item:any)=>item.action.type==='VERIFY_DEVICE');
      const token=operations.deviceOperations.begin('2AA0','test-legacy-animation');expect(bridge.getSafetyWorkspace('cabinet-fixed').busy).toBe(true);
      expect(bridge.dispatchSafetyAction('cabinet-fixed',option.action,bridge.getSafetyEpoch()).reasonCode).toBe('DEVICE_BUSY');operations.deviceOperations.cancel(token);
      expect(bridge.getSafetyWorkspace('cabinet-fixed').busy).toBe(false);
      const before=bridge.getState().safety;bridge.interruptPendingActions();expect(bridge.dispatchSafetyAction('cabinet-fixed',option.action,first.epoch).reasonCode).toBe('STALE_OPERATION');
      expect(bridge.dispatchSafetyAction('cabinet-cart',option.action,bridge.getSafetyEpoch()).reasonCode).toBe('STALE_SAFETY_OPTION');
      bridge.pause();expect(bridge.dispatchSafetyAction('cabinet-fixed',option.action,bridge.getSafetyEpoch()).reasonCode).toBe('SESSION_PAUSED');expect(bridge.getState().safety).toEqual(before);
    } finally { bridge.stopScenario(); }
  });
  test('successful runtime replacement rejects old callbacks even when the same course/device is loaded again',async()=>{
    const { bridge,load }=await setup();try { await load();const old=bridge.getSafetyWorkspace('cabinet-fixed'),action=old.actions.find((item:any)=>item.action.type==='VERIFY_DEVICE').action;
      await load();expect(bridge.dispatchSafetyAction('cabinet-fixed',action,old.epoch).reasonCode).toBe('STALE_OPERATION');expect(Object.keys(bridge.getState().safety.verifications)).toHaveLength(0);
    } finally { bridge.stopScenario(); }
  });
  test('exam report metadata is withheld until completion rather than leaking the full safety trace',async()=>{
    const { bridge,scenario }=await setup();try { await bridge.loadScenario(scenario.id,'exam');expect(bridge.getReport().safety.coverage).toBe('WITHHELD_DURING_EXAM');expect(bridge.getReport().safety).not.toHaveProperty('sources'); } finally { bridge.stopScenario(); }
  });
  test('core pending test does not permanently lock its visible cancel option; cancelling releases the tool without certification',async()=>{
    const { bridge,load }=await setup(1000);try {
      await load();const act=(type:string,extra:Record<string,unknown>={})=>{
        const view=bridge.getSafetyWorkspace('cabinet-fixed'),option=view.actions.find((item:any)=>item.action.type===type&&Object.entries(extra).every(([key,value])=>item.action[key]===value));
        expect(option).toBeTruthy();expect(option.available).toBe(true);const result=bridge.dispatchSafetyAction('cabinet-fixed',option.action,view.epoch);expect(result.success).toBe(true);return result;
      };
      act('VERIFY_DEVICE');act('VOLTAGE_TOOL_PRECHECK',{regionId:'region-fixed-work'});act('VOLTAGE_TEST',{pointId:'test-point-fixed',phase:'L1'});
      const during=bridge.getSafetyWorkspace('cabinet-fixed');expect(during.runtime.state.pendingTasks.length).toBeGreaterThan(0);expect(during.busy).toBe(false);
      const cancel=during.actions.find((item:any)=>item.action.type==='VOLTAGE_TOOL_CANCEL');expect(cancel.available).toBe(true);act('VOLTAGE_TOOL_CANCEL');
      const labels=loadFrontendPure('components/hmi/reviewLabels.ts'),record=bridge.getReport().operations.find((entry:any)=>entry.action.type==='VOLTAGE_TOOL_CANCEL');
      expect(labels.operationTarget(record)).toContain('voltage-tool-shared');expect(labels.describeOperation(record)).toBe('取消未完成验电并归还工具');expect(labels.describeOperation({action:{type:'NOT_RECOGNIZED'}})).toContain('未知操作');
      const cancelled=bridge.getState().safety;expect(cancelled.voltageTools['voltage-tool-shared'].ownerId).toBeNull();expect(cancelled.pendingTasks).toEqual([]);
      await new Promise(resolve=>setTimeout(resolve,1100));expect(bridge.getState().safety.voltageTests).toEqual(cancelled.voltageTests);expect(Object.values(bridge.getState().safety.voltageTests).every((record:any)=>record.status!=='VALID')).toBe(true);
    } finally { bridge.stopScenario(); }
  });

  test('official previews remain read-only, scope checked and stale callbacks cannot preview replacement sessions', async()=>{
    const {bridge,load}=await setup();try {await load();
      const workspace=bridge.getSafetyWorkspace('cabinet-fixed'),before=bridge.getReport(),beforeState=bridge.exportSession().snapshot.state;
      const options=workspace.actions;
      const previews=options.map((option:any)=>bridge.getSafetyPreview('cabinet-fixed',option.action,workspace.epoch));
      expect(previews.some((preview:any)=>preview.candidate)).toBe(true);
      expect(previews.some((preview:any)=>!preview.candidate&&preview.unavailableReason)).toBe(true);
      for(const preview of previews)if(preview.candidate)expect(preview.actual).toBeDefined();
      const after=bridge.getReport();
      expect(after.snapshot).toBeUndefined();expect(bridge.exportSession().snapshot.state).toEqual(beforeState);expect(after.operations).toEqual(before.operations);
      expect(bridge.getSafetyWorkspace('cabinet-fixed')).toBe(workspace);
      const action=options[0].action;
      expect(bridge.getSafetyPreview('cabinet-cart',action,workspace.epoch).result.reasonCode).toBe('STALE_SAFETY_OPTION');
      await load();expect(bridge.getSafetyPreview('cabinet-fixed',action,workspace.epoch).result.reasonCode).toBe('STALE_OPERATION');
    }finally{bridge.stopScenario();}
  });

});

test('UI lease-only publications reuse action projections, while core mutations invalidate them and commands remain authoritative',async()=>{
 const {bridge,load,operations}=await setup();try{
  await load();const session=(bridge as any).session,spy=jest.spyOn(session,'getSafetyActionOptions'),viewSpy=jest.spyOn(session,'getSafetyView');
  const initial=bridge.getSafetyWorkspace('cabinet-fixed');const evaluations=spy.mock.calls.length,viewEvaluations=viewSpy.mock.calls.length;expect(evaluations).toBeGreaterThan(0);expect(viewEvaluations).toBeGreaterThan(0);expect(bridge.getSafetyView()).toBe(initial.runtime);expect(viewSpy.mock.calls).toHaveLength(viewEvaluations);
  const token=operations.deviceOperations.begin('cabinet-fixed','projection-probe');expect(token).not.toBeNull();
  const busy=bridge.getSafetyWorkspace('cabinet-fixed');expect(busy.busy).toBe(true);expect(busy.actions).toBe(initial.actions);expect(busy.runtime).toBe(initial.runtime);expect(viewSpy.mock.calls).toHaveLength(viewEvaluations);expect(spy.mock.calls).toHaveLength(evaluations);
  operations.deviceOperations.phase(token,'INTERACTING');expect(bridge.getSafetyWorkspace('cabinet-fixed').actions).toBe(initial.actions);expect(spy.mock.calls).toHaveLength(evaluations);
  operations.deviceOperations.finish(token,'COMPLETED');
  const action=initial.actions.find((item:any)=>item.action.type==='VERIFY_DEVICE')!.action;
  let publications=0;const unsubscribe=bridge.subscribe(()=>publications++);
  expect(bridge.dispatchSafetyAction('cabinet-fixed',action,initial.epoch).success).toBe(true);expect(publications).toBe(1);unsubscribe();
  bridge.getSafetyWorkspace('cabinet-fixed');expect(spy.mock.calls.length).toBeGreaterThan(evaluations);expect(viewSpy.mock.calls.length).toBeGreaterThan(viewEvaluations);
  const earth=bridge.getSafetyActionOptions('cabinet-fixed').find((item:any)=>item.action.type==='PORTABLE_EARTH_PHASE_CONNECT');expect(earth).toBeTruthy();
  const before=bridge.exportSession().snapshot.state.safety;
  expect(bridge.dispatchSafetyAction('cabinet-fixed',earth.action,bridge.getSafetyEpoch()).success).toBe(false);
  expect(bridge.exportSession().snapshot.state.safety).toEqual(before);
 }finally{bridge.stopScenario();}
});
