import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock, SessionClock } from '../engine/SimulationClock';
import { TrainingSession } from '../engine/TrainingSession';
import { StateStore } from '../state/StateStore';

const loader = new ConfigLoader('./config-data');
const config = () => ({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') });
const door = (operation: 'DOOR_OPEN' | 'DOOR_CLOSE', commandId?: string) => ({ type: 'CABINET_CONTROL' as const, deviceId: '1AA0', payload: { operation }, commandId });

test('完整撤销恢复设备/评分/故障/证据/服务与剩余计时，分支日志独立保存', () => {
  const clock = new ManualClock();
  const runner = new ScenarioRunner({ ...config(), clock,
    serviceMap: { version: 'test', branches: [{ id: 'bus1-it', service: 'it', label: '教学IT', busId: 'BUS1', loadId: 'IT' }], recovery: { defaultDelayMs: 1000 } }
  });
  // 明确的无前置检查，验证检查证据不是空集合比较。
  const step = runner.procedure!.getSteps().find(s => !s.requiresEvidence || (s.deviceId && Object.entries(s.expect ?? {}).every(([key, value]) => (runner.getState().breakers[s.deviceId!] as any)?.[key] === value)));
  if (step) runner.submitCheck(step.id);
  const prepared = runner.exportSession();
  prepared.services = [{ branchId: 'bus1-it', status: 'PENDING_RECOVERY', recoveryRemainingMs: 1000, outageSince: 0, fedByCache: 'primary' }];
  prepared.score = 87;
  prepared.assessment!.score = 87;
  prepared.assessment!.seenEventIds = ['fixture-penalty'];
  prepared.assessment!.entries = [{ event: { eventId: 'fixture-penalty', type: 'VIOLATION', timestamp: 0, penalty: 13, refId: 'fixture-rule' }, appliedPenalty: 13 }];
  const evidenceStep = runner.procedure!.getSteps()[0];
  prepared.evidence = [{ stepId: evidenceStep.id, deviceId: evidenceStep.deviceId, stateVersion: prepared.stateVersion!, timestamp: 1, value: { ...evidenceStep.expect }, accepted: true }];
  runner.restoreSession(prepared);
  runner.faults!.registerFault({ id: 'before', title: '教学故障', symptom: '异常', target: 'controlPower', targetId: '1AA0', checks: ['power'], mode: 'persist' });
  runner.faults!.inject({ faultId: 'before', operator: 'COURSE' }, runner.getStateVersion());
  runner.startGenerator(1000);
  clock.advance(400);
  const checkpoint = runner.takeSnapshot();
  const saved = runner.exportSession();
  runner.faults!.clearFault('before', 'INSTRUCTOR');
  runner.faults!.registerFault({ id: 'after', title: '分支故障', symptom: '异常', target: 'controlPower', targetId: '1AA0', checks: ['power'], mode: 'persist' });
  runner.executeAction(door('DOOR_OPEN', 'branch-command'));
  clock.advance(300);
  const version = runner.getStateVersion();
  const epoch = runner.getOperationEpoch();
  expect(runner.rollback(checkpoint)).toBe(true);
  const restored = runner.exportSession();
  expect(restored.state.breakers).toEqual(saved.state.breakers);
  expect(restored.state.cabinets).toEqual(saved.state.cabinets);
  expect(restored.score).toBe(87);
  expect(restored.assessment).toEqual(saved.assessment);
  expect(restored.faults!.map(f => f.faultId)).toEqual(['before']);
  expect(restored.faultDefinitions!.map(f => f.id)).toEqual(['before']);
  expect(restored.evidence).toHaveLength(1);
  expect(restored.evidence![0].stepId).toBe(saved.evidence![0].stepId);
  expect(restored.evidence![0].accepted).toBe(true);
  expect(restored.evidence![0].stateVersion).toBe(saved.evidence![0].stateVersion + restored.stateVersion! - saved.stateVersion!);
  expect(restored.services).toHaveLength(1);
  expect(restored.services).toEqual(saved.services);
  expect(restored.generatorRemainingMs).toBe(600);
  expect(runner.getStateVersion()).toBeGreaterThan(version);
  expect(runner.getOperationEpoch()).toBeGreaterThan(epoch);
  expect(runner.getOperationLog()).toEqual(saved.operationLog);
  expect(runner.getRollbackAudit()[0].discardedOperationLog).toHaveLength(1);
  expect(runner.executeAction(door('DOOR_OPEN', 'branch-command')).noChange).toBe(true);
  expect(runner.getState().cabinets!['1AA0'].door).toBe(false);
  clock.advance(300); expect(runner.getState().gen.ready).toBe(false); // 被撤销分支的旧截止时间
  expect(runner.services!.getViews()[0].status).toBe('PENDING_RECOVERY');
  clock.advance(299); expect(runner.getState().gen.ready).toBe(false);
  clock.advance(1); expect(runner.getState().gen.ready).toBe(true);
  expect(runner.services!.getViews()[0].status).toBe('AVAILABLE');
  runner.stop();
});

test('考核学员及禁用撤销课程不能绕过入口，教员可恢复并留下审计', () => {
  const session = new TrainingSession({ ...config(), mode: 'exam' });
  const id = session.runner.takeSnapshot();
  session.runner.executeAction(door('DOOR_OPEN'));
  expect(session.restoreCheckpoint(id)).toBe(false);
  expect(session.runner.rollbackLast()).toBe(false);
  expect(session.runner.getState().cabinets!['1AA0'].door).toBe(true);
  expect(session.runner.getRollbackAudit().every(e => !e.allowed)).toBe(true);
  session.destroy();
  const instructor = new TrainingSession({ ...config(), mode: 'exam', role: 'INSTRUCTOR' });
  const checkpoint = instructor.runner.takeSnapshot();
  instructor.runner.executeAction(door('DOOR_OPEN'));
  expect(instructor.restoreCheckpoint(checkpoint)).toBe(true);
  instructor.destroy();
  const forbidden = new ScenarioRunner({ ...config(), allowUndo: false, clock: new ManualClock() });
  expect(forbidden.rollback(forbidden.takeSnapshot())).toBe(false);
  expect(() => new StateStore().rollbackToSnapshot('legacy')).toThrow(/设备级回滚已停用/);
});

test('旧底层已取消但仍被投递的回调被恢复代次阻断', () => {
  const callbacks: Array<() => void> = [];
  const clock = { now: () => 0, schedule: (_ms: number, fn: () => void) => { callbacks.push(fn); return { cancel() {} }; } };
  const runner = new ScenarioRunner({ ...config(), clock });
  runner.startGenerator(1000);
  const snapshot = runner.exportSession();
  runner.restoreSession(snapshot);
  callbacks[0]();
  expect(runner.getState().gen.ready).toBe(false);
  callbacks[1]();
  expect(runner.getState().gen.ready).toBe(true);
  runner.stop();
});

test('失败候选销毁全部任务，成功候选时钟保持暂停且保存倍速', () => {
  const clock = new SessionClock();
  const source = new TrainingSession({ ...config(), mode: 'practice', clock });
  source.setSpeed(2);
  source.runner.startGenerator(1000);
  const snapshot = source.runner.exportSession();
  const badClock = new SessionClock();
  expect(() => TrainingSession.fromSnapshot({ ...config(), mode: 'practice', clock: badClock }, { ...snapshot, configVersion: 'invalid' })).toThrow(/配置不兼容/);
  expect(badClock.pendingCount()).toBe(0);
  const next = TrainingSession.fromSnapshot({ ...config(), mode: 'practice' }, snapshot);
  expect(next.clock.isPaused()).toBe(true);
  expect(next.clock.getSpeed()).toBe(2);
  expect(next.clock.pendingCount()).toBe(1);
  source.destroy(); next.destroy();
});
