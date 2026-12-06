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

test('灯灭、普通检查和设备核验不生成DEAD证书，地刀拒绝原子', () => {
  const f = fixture(); try {
    expect(f.runner.getSafetyView().topology!.regions['region-cart-work'].voltage).toBe('DEAD');
    for (const checkId of ['observe-indicator', 'check-control-power', 'confirm-position']) {
      expect(f.runner.dispatchInput({ kind: 'FAULT_CHECK', deviceId: '1AA0', checkId }).success).toBe(true);
    }
    f.must({ type: 'VERIFY_DEVICE', deviceId: 'cabinet-cart' });
    expect(f.evidence().valid).toBe(false);
    const safety = f.runner.getState().safety; expect(safety?.enabled && Object.values(safety.voltageTests)).toEqual([]);
    f.insertHandle(); expect(f.rejectAtomic(f.closeAction).reasonCode).toBe('VOLTAGE_EVIDENCE_REQUIRED');
  } finally { f.runner.stop(); }
});

for (const kind of ['VOLTAGE_TOOL_FAILURE', 'INDICATOR_FAILURE'] as const) {
  for (const moment of ['before-precheck', 'after-precheck-before-first-sample', 'pending-sample', 'after-samples', 'after-postcheck'] as const) {
    test(`${kind} at ${moment}: repair requires fresh inspection`, () => {
      const f = fixture(); try {
        if (moment !== 'before-precheck') f.pre();
        if (moment === 'pending-sample') f.must({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-cart', phase: 'L1' });
        if (moment === 'after-samples' || moment === 'after-postcheck') f.samples();
        if (moment === 'after-postcheck') f.must(f.postAction);
        f.fault('failure', kind); expect(f.evidence().valid).toBe(false);
        if (kind === 'VOLTAGE_TOOL_FAILURE') expect(f.run({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-cart-work' }).reasonCode).toBe('VOLTAGE_TOOL_UNSERVICEABLE');
        if (moment === 'before-precheck' && kind === 'INDICATOR_FAILURE') { f.pre(); f.sample('L1'); expect(f.evidence().phaseResults).toEqual({ L1: 'UNKNOWN' }); }
        f.clear('failure'); f.clock.advance(1000); expect(f.evidence().valid).toBe(false);
        f.rejectAtomic({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-cart', phase: 'L1' });
        expect(f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.ownerId).toBeNull();
        f.rejectAtomic(f.postAction);
        f.insertHandle(); f.rejectAtomic(f.closeAction); f.complete(); f.must(f.closeAction); f.clock.advance(500);
        expect(f.runner.getSafetyFields('earthing', 'earthing-cart')!.position).toBe('CLOSED');
      } finally { f.runner.stop(); }
    });
  }
}

test.each(['VOLTAGE_TOOL_FAILURE', 'INDICATOR_FAILURE'] as const)('overlapping %s faults survive clearing one', kind => {
  const f = fixture(); try {
    f.complete(); const old = f.evidence(); f.fault('first', kind); f.fault('second', kind); f.clear('first');
    expect(f.evidence().valid).toBe(false); f.insertHandle(); expect(f.rejectAtomic(f.closeAction).safety?.conclusion).toBe('UNKNOWN');
    if (kind === 'VOLTAGE_TOOL_FAILURE') expect(f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.condition).toBe('FAULTED');
    else { f.pre(); f.samples(); f.must(f.postAction); expect(f.evidence().status).toBe('UNKNOWN'); expect(f.evidence().valid).toBe(false); }
    f.clear('second'); expect(f.evidence().valid).toBe(false); f.complete(); expect(f.evidence().inspectionSequence).toBeGreaterThan(old.inspectionSequence as number);
  } finally { f.runner.stop(); }
});

test('漏相及漏点拒绝postcheck，补齐逐点逐相才有效', () => {
  const f = fixture(true); try {
    f.pre(); f.sample('L1'); expect(f.rejectAtomic(f.postAction).reasonCode).toBe('VOLTAGE_PHASES_MISSING');
    f.sample('L2'); f.sample('L3'); expect(f.rejectAtomic(f.postAction).reasonCode).toBe('VOLTAGE_POINT_PHASES_MISSING');
    f.sample('L1', 'test-point-cart-second'); f.sample('L2', 'test-point-cart-second'); expect(f.rejectAtomic(f.postAction).reasonCode).toBe('VOLTAGE_POINT_PHASES_MISSING');
    f.sample('L3', 'test-point-cart-second'); f.must(f.postAction); expect(f.evidence().valid).toBe(true);
  } finally { f.runner.stop(); }
});

test('取消中途采样释放工具，延时到点不发布完成记录', () => {
  const f = fixture(); try {
    f.pre(); f.sample('L1'); f.must({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-cart', phase: 'L2' });
    f.clock.advance(200); f.must({ type: 'VOLTAGE_TOOL_CANCEL', toolId: 'voltage-tool-shared' }); f.clock.advance(1000);
    const tool = f.runner.getSafetyFields('tool', 'voltage-tool-shared')!;
    expect(tool.ownerId).toBeNull(); expect(tool.regionId).toBeNull(); expect(tool.preCheck).toBe('NOT_DONE');
    expect(f.evidence().status).toBe('FAILED'); expect(f.evidence().completedAt).toBeUndefined(); expect(f.evidence().expiresAt).toBeUndefined(); expect(f.evidence().valid).toBe(false);
    const safety = f.runner.getState().safety; expect(safety?.enabled && safety.pendingTasks).toEqual([]); f.rejectAtomic(f.postAction); f.complete();
  } finally { f.runner.stop(); }
});

test('证据准确到期拒绝地刀且原子，完整重检恢复许可', () => {
  const f = fixture(); try {
    f.complete(); f.insertHandle(); f.clock.advance((f.evidence().expiresAt as number) - f.runner.getSimTime());
    expect(f.evidence().valid).toBe(false); expect(f.rejectAtomic(f.closeAction).reasonCode).toBe('VOLTAGE_EVIDENCE_STALE');
    f.complete(); f.must(f.closeAction); f.clock.advance(500); expect(f.runner.getSafetyFields('earthing', 'earthing-cart')!.position).toBe('CLOSED');
  } finally { f.runner.stop(); }
});

test('证据绑定actor和region，跨操作者及跨区postcheck不放行', () => {
  const f = fixture(); try {
    f.pre(); f.rejectAtomic({ type: 'VOLTAGE_TOOL_POSTCHECK', toolId: 'voltage-tool-shared', regionId: 'region-ring-work' });
    f.samples(); f.must(f.postAction); expect(f.runner.getSafetyFields('voltageTest', 'region-cart-work', 'SCRIPT')!.valid).toBe(false);
    f.must({ type: 'EARTHING_HANDLE_INSERT', earthingDeviceId: 'earthing-cart' }, 'SCRIPT'); f.rejectAtomic(f.closeAction, 'SCRIPT');
    expect(f.evidence().valid).toBe(true); expect(f.runner.getSafetyFields('voltageTest', 'region-ring-work')!.valid).toBe(false);
  } finally { f.runner.stop(); }
});

test('外部来电使证据失效并原子拒地刀，停电隔离后须完整重检', () => {
  const f = fixture(false, true); try {
    f.complete(); f.insertHandle(); f.must({ type: 'SOURCE_CHANGE', payload: { utilityA_ok: true } }, 'SYSTEM');
    expect(f.runner.getSafetyView().topology!.regions['region-cart-work'].voltage).toBe('LIVE'); expect(f.evidence().valid).toBe(false);
    const result = f.rejectAtomic(f.closeAction); expect(result.safety?.diagnostics.some(d => d.reasonCode === 'REGION_LIVE')).toBe(true);
    f.must({ type: 'SOURCE_CHANGE', payload: { utilityA_ok: false } }, 'SYSTEM');
    f.must({ type: 'BREAKER_OPEN', breakerId: '1AA0' });
    f.must({ type: 'SAFETY_KEY_INSERT', keyId: 'key-cart', lockId: 'isolation-cart' });
    f.must({ type: 'SAFETY_KEY_TURN', keyId: 'key-cart', lockId: 'isolation-cart', target: 'LOCKED' });
    f.must({ type: 'ISOLATION_OPEN', isolationDeviceId: 'isolation-cart' }); f.clock.advance(1000);
    f.rejectAtomic(f.closeAction); f.complete(); f.must(f.closeAction); f.clock.advance(500); expect(f.runner.getSafetyFields('earthing', 'earthing-cart')!.position).toBe('CLOSED');
  } finally { f.runner.stop(); }
});

test('conditionRevision只随工具健康变化，跨区域合法会话不污染既有证据', () => {
  const f = fixture(); try {
    f.complete(); const old = f.evidence(), originalTool = f.runner.getSafetyFields('tool', 'voltage-tool-shared')!;
    f.must({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-ring-work' });
    expect(f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.conditionRevision).toBe(originalTool.conditionRevision);
    expect(f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.revision).toBeGreaterThan(originalTool.revision as number);
    f.rejectAtomic(f.postAction); f.rejectAtomic({ type: 'VOLTAGE_TOOL_CANCEL', toolId: 'voltage-tool-shared' }, 'SCRIPT');
    // A point fault in cart must not cancel a different region's active inspection.
    f.fault('cart-point', 'INDICATOR_FAILURE');
    expect(f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.regionId).toBe('region-ring-work');
    f.clear('cart-point'); f.must({ type: 'VOLTAGE_TOOL_CANCEL', toolId: 'voltage-tool-shared' });
    expect(f.evidence().valid).toBe(false); // cart point changed; old cart certificate stays stale.
    f.complete(); const healthyRevision = f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.conditionRevision;
    expect(f.evidence().toolRevision).toBe(healthyRevision); expect(f.evidence().inspectionSequence).toBeGreaterThan(old.inspectionSequence as number);
    f.fault('physical-tool', 'VOLTAGE_TOOL_FAILURE'); f.clear('physical-tool');
    expect(f.runner.getSafetyFields('tool', 'voltage-tool-shared')!.conditionRevision).toBeGreaterThan(healthyRevision as number);
    expect(f.evidence().valid).toBe(false);
  } finally { f.runner.stop(); }
});
