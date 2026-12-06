import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import type { Action, OperatorType } from '../types';
import { safetyFixture } from './fixtures/fivePrevention';

// Explicit initial fixture configuration; no runtime state writes.
function fixture(secondPoint = false, externalSupply = false) {
  const base = safetyFixture(), loader = new ConfigLoader('./config-data');
  const scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
  scenario.fivePrevention = base.scope; scenario.events = []; scenario.course = undefined;
  scenario.procedure = undefined; scenario.scriptHints = []; scenario.scoring.requiredCheckIds = [];
  if (secondPoint) base.definition.voltageTestPoints.push({ ...base.definition.voltageTestPoints.find(p => p.id === 'test-point-cart')!, id: 'test-point-cart-second' });
  if (externalSupply) {
    const isolation = base.scope.initialState.isolationDevices['isolation-cart'];
    isolation.position = isolation.auxiliaryPosition = 'CLOSED';
    scenario.initState.sources = { utilityA_ok: false, utilityB_ok: false };
  }
  const spare = { ...base.definition.voltageTools[0], id: 'tool-spare' }; base.definition.voltageTools.push(spare);
  base.scope.initialState.voltageTools[spare.id] = {...base.scope.initialState.voltageTools['voltage-tool-shared'], id:spare.id};
  const clock = new ManualClock(), runner = new ScenarioRunner({ topology: base.topology, rules: loader.loadRules(), scenario, fivePrevention: base.definition, clock });
  const run = (action: Action, operator: OperatorType = 'TRAINEE') => runner.dispatchInput({ kind: 'COMMAND', action }, operator);
  const must = (action: Action, operator: OperatorType = 'TRAINEE') => { const result = run(action, operator); if (!result.success) throw new Error(JSON.stringify({action,result})); return result; };
  const pre = () => must({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-cart-work' });
  const sample = (phase: 'L1' | 'L2' | 'L3', pointId = 'test-point-cart') => { must({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId, phase }); clock.advance(500); };
  const samples = (pointId = 'test-point-cart') => { for (const phase of ['L1', 'L2', 'L3'] as const) sample(phase, pointId); };
  const postAction: Action = { type: 'VOLTAGE_TOOL_POSTCHECK', toolId: 'voltage-tool-shared', regionId: 'region-cart-work' };
  const evidence = () => runner.getSafetyFields('voltageTest', 'region-cart-work')!;
  const complete = () => { pre(); samples(); if (secondPoint) samples('test-point-cart-second'); must(postAction); expect(evidence().valid).toBe(true); };
  const fault = (id: string, kind: 'VOLTAGE_TOOL_FAILURE' | 'INDICATOR_FAILURE') => must({ type: 'SAFETY_FAULT_INJECT', faultId: id, targetId: kind === 'VOLTAGE_TOOL_FAILURE' ? 'voltage-tool-shared' : 'test-point-cart', faultKind: kind }, 'SYSTEM');
  const clear = (id: string) => must({ type: 'SAFETY_FAULT_CLEAR', faultId: id }, 'SYSTEM');
  const closeAction: Action = { type: 'EARTHING_CLOSE', earthingDeviceId: 'earthing-cart' };
  const insertHandle = () => must({ type: 'EARTHING_HANDLE_INSERT', earthingDeviceId: 'earthing-cart' });
  const rejectAtomic = (action: Action, operator: OperatorType = 'TRAINEE') => { const before = runner.getState(), result = run(action, operator); expect(result.success).toBe(false); expect(runner.getState()).toEqual(before); return result; };
  return { runner, clock, run, must, pre, sample, samples, complete, evidence, fault, clear, postAction, closeAction, insertHandle, rejectAtomic };
}


const replace: Action = {type:'VOLTAGE_TOOL_REPLACE',toolId:'voltage-tool-shared',replacementToolId:'tool-spare',regionId:'region-cart-work'};
test('故障工具停用保留历史，备件必须重新完整验电，恢复拒绝损坏关联', () => {
 const f=fixture(); try {
 f.complete(); f.fault('failed-old','VOLTAGE_TOOL_FAILURE');
 f.must(replace);
 expect(f.runner.getSafetyFields('tool','voltage-tool-shared')!.replacedByToolId).toBe('tool-spare');
 expect(f.evidence().valid).toBe(false);
 f.rejectAtomic({type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-shared',regionId:'region-cart-work'});
 f.rejectAtomic({type:'VOLTAGE_TOOL_POSTCHECK',toolId:'tool-spare',regionId:'region-cart-work'});
 const saved=f.runner.exportSession(); f.runner.restoreSession(saved);
 f.must({type:'VOLTAGE_TOOL_PRECHECK',toolId:'tool-spare',regionId:'region-cart-work'});
 for(const phase of ['L1','L2','L3'] as const) { f.must({type:'VOLTAGE_TEST',toolId:'tool-spare',pointId:'test-point-cart',phase}); f.clock.advance(500); }
 f.must({type:'VOLTAGE_TOOL_POSTCHECK',toolId:'tool-spare',regionId:'region-cart-work'});
 expect(f.evidence().valid).toBe(true);
 const state=f.runner.getState().safety; expect(state?.enabled && state.faults['failed-old'].active).toBe(true);
 const bad=JSON.parse(JSON.stringify(f.runner.exportSession()));
 bad.state.safety.voltageTools['voltage-tool-shared'].replacedByToolId='missing';
 const before=f.runner.getState(); expect(()=>f.runner.restoreSession(bad)).toThrow(); expect(f.runner.getState()).toEqual(before);
 }finally {f.runner.stop();}
});
test('SYSTEM与健康工具更换均原子拒绝',()=>{const f=fixture();try{ f.rejectAtomic(replace); f.fault('failure','VOLTAGE_TOOL_FAILURE'); f.rejectAtomic(replace,'SYSTEM'); }finally{f.runner.stop();}});
test('真实取消标记与完成不同：首采样前取消可恢复，损坏取消时间原子拒绝',()=>{const f=fixture();try{f.pre();f.must({type:'VOLTAGE_TOOL_CANCEL',toolId:'voltage-tool-shared'});const safety=f.runner.getState().safety;if(!safety?.enabled)throw Error('missing safety');const record=Object.values(safety.voltageTests)[0];expect(record).toMatchObject({status:'FAILED',cancelledAt:0});expect(record.expiresAt).toBeUndefined();expect(record.completedAt).toBeUndefined();expect(f.runner.getSafetyView().state.enabled&&f.runner.getSafetyView().state).toBeTruthy();const saved=f.runner.exportSession();f.runner.restoreSession(saved);const bad=JSON.parse(JSON.stringify(saved));bad.state.safety.voltageTests[record.id].cancelledAt=999999;const before=f.runner.getState();expect(()=>f.runner.restoreSession(bad)).toThrow();expect(f.runner.getState()).toEqual(before);}finally{f.runner.stop();}});
test('工具流程投影区分已选、检测中、已取消、有效完成和故障，不污染持久事实',()=>{const f=fixture();try{const status=()=>{const view=f.runner.getSafetyView().state;if(!view.enabled)throw Error('missing');return view.voltageTools['voltage-tool-shared'].presentationStatus;};expect(status()).toBe('UNSELECTED');f.pre();expect(status()).toBe('SELECTED');f.must({type:'VOLTAGE_TEST',toolId:'voltage-tool-shared',pointId:'test-point-cart',phase:'L1'});expect(status()).toBe('TESTING');f.must({type:'VOLTAGE_TOOL_CANCEL',toolId:'voltage-tool-shared'});expect(status()).toBe('CANCELLED');f.complete();expect(status()).toBe('COMPLETE');const state=f.runner.getState().safety;expect(state?.enabled&&state.voltageTools['voltage-tool-shared'].presentationStatus).toBeUndefined();f.clock.advance(60001);expect(status()).toBe('UNSELECTED');f.fault('fault','VOLTAGE_TOOL_FAILURE');expect(status()).toBe('FAULTED');f.must(replace);f.runner.restoreSession(f.runner.exportSession());}finally{f.runner.stop();}});
