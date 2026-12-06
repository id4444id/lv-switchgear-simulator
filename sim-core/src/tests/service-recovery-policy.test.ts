import { ManualClock } from '../engine/SimulationClock';
import { ServiceEngine, ServiceMapConfig } from '../engine/ServiceEngine';
import type { GlobalState } from '../types';

function fixture() {
  const clock = new ManualClock();
  const state = { nodes: { A: { energized: true }, B: { energized: false } }, switches: {}, breakers: {} } as unknown as GlobalState;
  const config: ServiceMapConfig = { version: 'teaching-service-policies', recovery: { defaultDelayMs: 500 }, branches: [
    { id: 'light', service: 'lighting', label: '照明', busId: 'A', loadId: 'LIGHT', recovery: { delayMs: 0 } },
    { id: 'lift', service: 'elevator', label: '电梯', busId: 'A', loadId: 'LIFT', recovery: { delayMs: 300, requiresConfirm: true, requiresRestart: true } },
    { id: 'pump', service: 'water', label: '水泵', busId: 'A', loadId: 'PUMP', recovery: { delayMs: 200, requiresRestart: true } },
    { id: 'it', service: 'it', label: 'IT', busId: 'A', loadId: 'IT', backup: { busId: 'B' }, recovery: { delayMs: 100 } }
  ] };
  const recovered: string[] = [];
  const engine = new ServiceEngine(config, clock, () => state, id => recovered.push(id));
  engine.refresh(state);
  const outage = () => { state.nodes.A.energized = false; state.nodes.B.energized = false; engine.refresh(state); };
  const power = () => { state.nodes.A.energized = true; engine.refresh(state); };
  return { engine, state, clock, config, recovered, outage, power };
}
test('四类教学策略明确区分供电、人工确认、设备启动和服务可用', () => {
  const { engine, clock, outage, power, recovered } = fixture();
  expect(engine.getViews().every(v => v.status === 'AVAILABLE')).toBe(true);
  outage();
  expect(engine.restart('pump')).toMatchObject({ status: 'REJECTED', reasonCode: 'NO_POWER' });
  power();
  const views = Object.fromEntries(engine.getViews().map(v => [v.branchId, v]));
  expect(views.light).toMatchObject({ powerAvailable: true, status: 'AVAILABLE' });
  expect(views.lift).toMatchObject({ powerAvailable: true, running: false, pendingReason: 'CONFIRMATION_REQUIRED', canConfirm: true, canRestart: false });
  expect(views.pump).toMatchObject({ pendingReason: 'RESTART_REQUIRED', canRestart: true });
  expect(views.it).toMatchObject({ pendingReason: 'RECOVERING', recoveryRemainingMs: 100 });
  expect(engine.restart('lift')).toMatchObject({ reasonCode: 'CONFIRMATION_REQUIRED' });
  expect(engine.confirm('lift').status).toBe('COMMITTED');
  expect(engine.getViews().find(v => v.branchId === 'lift')).toMatchObject({ pendingReason: 'RESTART_REQUIRED', canRestart: true });
  expect(engine.restart('lift').status).toBe('COMMITTED');
  expect(engine.restart('pump').status).toBe('COMMITTED');
  expect(engine.restart('pump').status).toBe('NO_CHANGE');
  clock.advance(100); expect(engine.getViews().find(v => v.branchId === 'it')!.status).toBe('AVAILABLE');
  clock.advance(100); expect(engine.getViews().find(v => v.branchId === 'pump')!.status).toBe('AVAILABLE');
  clock.advance(100); expect(engine.getViews().every(v => v.status === 'AVAILABLE')).toBe(true);
  expect(recovered.sort()).toEqual(['it', 'lift', 'light', 'pump']);
});

test('再次失电取消旧恢复任务并清除人工步骤，旧截止时间不能把服务恢复', () => {
  const { engine, clock, outage, power, recovered } = fixture();
  outage(); power(); engine.confirm('lift'); engine.restart('lift'); engine.restart('pump');
  clock.advance(50); outage();
  clock.advance(1000);
  expect(engine.getViews().every(v => v.status === 'INTERRUPTED')).toBe(true);
  expect(recovered).toEqual(['light']);
  power();
  clock.advance(500);
  expect(engine.getViews().find(v => v.branchId === 'lift')).toMatchObject({ status: 'PENDING_RECOVERY', pendingReason: 'CONFIRMATION_REQUIRED' });
  expect(engine.getViews().find(v => v.branchId === 'pump')).toMatchObject({ status: 'PENDING_RECOVERY', pendingReason: 'RESTART_REQUIRED' });
});

test('主备路径切换重排稳定延时，完成状态沿备用供电；无旧任务二次恢复', () => {
  const { engine, state, clock, outage, power, recovered } = fixture();
  outage(); power(); clock.advance(40);
  state.nodes.A.energized = false; state.nodes.B.energized = true; engine.refresh(state);
  expect(engine.getViews().find(v => v.branchId === 'it')).toMatchObject({ fedBy: 'backup', recoveryRemainingMs: 100 });
  clock.advance(60); expect(engine.getViews().find(v => v.branchId === 'it')!.status).toBe('PENDING_RECOVERY');
  clock.advance(40); expect(engine.getViews().find(v => v.branchId === 'it')).toMatchObject({ fedBy: 'backup', status: 'AVAILABLE' });
  expect(recovered.filter(id => id === 'it')).toHaveLength(1);
});

test('确认/启动和恢复剩余时间可保存，恢复前校验失败保持原任务和状态', () => {
  const { engine, state, clock, config, outage, power } = fixture();
  outage(); power(); engine.confirm('lift'); engine.restart('lift'); clock.advance(100);
  const saved = engine.exportState();
  expect(saved.find(s => s.branchId === 'lift')).toMatchObject({ confirmed: true, restarted: true, recoveryRemainingMs: 200 });
  const before = engine.exportState(), pending = clock.pendingCount();
  expect(() => engine.restoreState(saved.map(s => s.branchId === 'lift' ? { ...s, recoveryRemainingMs: -1 } : s))).toThrow(/非负/);
  expect(engine.exportState()).toEqual(before); expect(clock.pendingCount()).toBe(pending);
  engine.dispose();
  const nextClock = new ManualClock();
  const next = new ServiceEngine(config, nextClock, () => state);
  next.observe(state); next.restoreState(saved);
  expect(next.getViews().find(v => v.branchId === 'lift')).toMatchObject({ pendingReason: 'RECOVERING', recoveryRemainingMs: 200 });
  nextClock.advance(199); expect(next.getViews().find(v => v.branchId === 'lift')!.status).toBe('PENDING_RECOVERY');
  nextClock.advance(1); expect(next.getViews().find(v => v.branchId === 'lift')!.status).toBe('AVAILABLE');
  expect(next.getViews().find(v => v.branchId === 'pump')!.pendingReason).toBe('RESTART_REQUIRED');
  next.dispose();
});

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';

test('服务确认和重启是可重放正式输入，恢复存档后保留人工步骤及派生因果', () => {
  const loader = new ConfigLoader('./config-data');
  const scenario = structuredClone(loader.loadScenario('S1_T1_MAINT_TO_T2'));
  delete scenario.course; scenario.scriptHints = [];
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario,
    serviceMap: { version: 'manual-recovery', branches: [{ id: 'lift', service: 'elevator', label: '教学电梯', busId: 'BUS1', loadId: 'LIFT', recovery: { requiresConfirm: true, requiresRestart: true, delayMs: 100 } }] } };
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock() });
  runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' });
  runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' });
  runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
  expect(runner.dispatchInput({ kind: 'SERVICE_RESTART', serviceId: 'lift' }).status).toBe('REJECTED');
  expect(runner.dispatchInput({ kind: 'SERVICE_CONFIRM', serviceId: 'lift' }).status).toBe('COMMITTED');
  const saved = runner.exportSession(); runner.stop();
  const next = new ScenarioRunner({ ...config, clock: new ManualClock() });
  next.restoreSession(saved);
  expect(next.services!.getViews()[0]).toMatchObject({ pendingReason: 'RESTART_REQUIRED', canRestart: true });
  expect(next.dispatchInput({ kind: 'SERVICE_RESTART', serviceId: 'lift' }).status).toBe('COMMITTED');
  const restartId = next.getSessionEvents().slice(-1)[0].eventId;
  next.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 100 });
  expect(next.services!.getViews()[0].status).toBe('AVAILABLE');
  const final = next.exportSession();
  expect(final.events!.find(event => event.event.kind === 'SERVICE_RECOVERED')).toMatchObject({ causeId: restartId, origin: 'DERIVED' });
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(scenario.id, final))).toMatchObject({ verified: true, replay: { tasksRemaining: 0 } });
  next.stop();
});
