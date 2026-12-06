import { createHash } from 'crypto';
import { ConfigLoader } from '../config';
import { bundleProvider, canonicalJson, configDigest, sha256 } from '../config/ConfigProvider';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { validateEventStream } from '../types/events';
import type { ConfigBundle } from '../config/ConfigProvider';

const loader = new ConfigLoader('./config-data');
function bundle(): ConfigBundle {
  const topology = loader.loadTopology();
  const scenario = structuredClone(loader.loadScenario('S1_T1_MAINT_TO_T2'));
  scenario.scriptHints = [];
  delete scenario.course;
  scenario.scoring.requiredCheckIds = ['CONFIRM_CLOSED'];
  scenario.events = [{ id: 'utility-restored', type: 'EXTERNAL_TRIGGER', triggerName: 'GRID_RESTORED', payload: { utilityA_ok: true } }];
  scenario.procedure = { ...scenario.procedure!, steps: [{ id: 'CONFIRM_CLOSED', title: '确认合闸', requiresEvidence: true, deviceId: '1AA0', expect: { contact: 'CLOSED' } }] };
  const deviceProfiles = structuredClone(loader.loadDeviceProfiles(topology)!);
  const instance = deviceProfiles.instances.find(i => i.id === '1AA0')!;
  const profile = deviceProfiles.behaviors.find(p => p.id === instance.profileId)!;
  profile.capabilities.electricRecharge = true;
  profile.parameters.electricRechargeMs = 200;
  profile.attachments = [{ id: 'chargeMotor', installed: true }, { id: 'controlPower', installed: true, parameters: { powered: true } }];
  return { topology, rules: loader.loadRules(), scenario, deviceProfiles,
    serviceMap: { version: 'replay-test', branches: [{ id: 'it', service: 'it', label: '教学IT', busId: 'BUS1', loadId: 'IT' }], recovery: { defaultDelayMs: 300 } } };
}
function recording() {
  const config = bundle();
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock(), sessionId: 'recorded-session' });
  runner.start();
  expect(runner.injectDeviceFault('1AA0', 'protection', 'SYSTEM').success).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(false);
  expect(runner.clearDeviceFault('1AA0', 'SYSTEM').success).toBe(false);
  expect(runner.checkDeviceFault('1AA0', 'read-protection').success).toBe(true);
  expect(runner.clearDeviceFault('1AA0', 'SYSTEM').success).toBe(true);
  runner.startGenerator(500);
  expect(runner.executeAction({ type: 'BREAKER_RESET', breakerId: '1AA0' }).success).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' }).success).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0', commandId: 'close-once' }).success).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0', commandId: 'close-once' }).status).toBe('DUPLICATE');
  expect(runner.submitCheck('CONFIRM_CLOSED').accepted).toBe(true);
  runner.trigger('GRID_RESTORED');
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 100 });
  runner.dispatchInput({ kind: 'SESSION_CONTROL', control: 'PAUSE' });
  expect(runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 999 }).status).toBe('NO_CHANGE');
  runner.dispatchInput({ kind: 'SESSION_CONTROL', control: 'SET_SPEED', speed: 2 });
  runner.dispatchInput({ kind: 'SESSION_CONTROL', control: 'RESUME' });
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 100 });
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 100 });
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 200 });
  const saved = runner.exportSession();
  runner.stop();
  return { config, saved };
}

test.each(['', 'abc', '配电室与会话重放', 'a'.repeat(10000)])('浏览器安全SHA256与Node标准实现对照 %#', text => {
  expect(sha256(text)).toBe(createHash('sha256').update(text).digest('hex'));
});
test('canonical JSON不依赖对象键顺序或运行时语言排序', () => {
  expect(canonicalJson({ b: 1, A: 2, a: 3 })).toBe('{"A":2,"a":3,"b":1}');
  expect(configDigest(bundle())).toMatch(/^[a-f0-9]{64}$/);
});
test('故障/诊断/拒绝/检查/通知/发电机/暂停和全部派生效果使用同一路由完整重放', () => {
  const { config, saved } = recording();
  expect(saved.recordingStatus).toBe('COMPLETE');
  expect(() => validateEventStream(saved.events)).not.toThrow();
  const external = saved.events!.filter(e => e.origin === 'EXTERNAL');
  expect(external.filter(e => e.event.kind === 'FAULT_INJECT')).toHaveLength(1);
  expect(external.some(e => e.event.kind === 'COMMAND' && e.event.action.source === 'PROTECTION')).toBe(false);
  const counts = Object.fromEntries(['GENERATOR_READY', 'RECHARGE_COMPLETED', 'SERVICE_RECOVERED', 'SCENARIO_EVENT'].map(kind => [kind, saved.events!.filter(e => e.origin === 'DERIVED' && e.event.kind === kind).length]));
  expect(counts).toEqual({ GENERATOR_READY: 1, RECHARGE_COMPLETED: 1, SERVICE_RECOVERED: 1, SCENARIO_EVENT: 1 });
  const engine = new ReplayEngine(bundleProvider(config));
  const comparison = engine.compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, saved));
  expect(comparison).toMatchObject({ status: 'VERIFIED', verified: true, replay: { ok: true, tasksRemaining: 0 } });
  expect(comparison.replay!.events).toHaveLength(saved.events!.length);
});
test('篡改合法参数后，两次重放仍一致但与原始关键点对账失败并定位字段', () => {
  const { config, saved } = recording();
  const input = replayInputFromSnapshot(config.scenario.id, saved);
  const changed = structuredClone(input);
  const command = changed.events!.find(e => e.origin === 'EXTERNAL' && e.event.kind === 'START_GENERATOR')!;
  if (command.origin === 'EXTERNAL' && command.event.kind === 'START_GENERATOR') command.event.delayMs = 900;
  // 原派生记录仍期待500ms就绪，不能被静默当成新的外部命令再次投喂。
  const engine = new ReplayEngine(bundleProvider(config));
  const mismatch = engine.compareWithRecordedSession(changed);
  expect(mismatch.status).toBe('MISMATCH');
  expect(mismatch.firstDifference!.eventId).toBeTruthy();
  expect(mismatch.firstDifference!.field).toMatch(/events|generator|pending/);
  expect(mismatch.replay!.tasksRemaining).toBe(0);
  const selfOnly = { ...changed, events: changed.events!.filter(e => e.origin === 'EXTERNAL').map((e, i) => ({ ...e, sequence: i + 1, eventId: `x:${i + 1}` })) };
  expect(engine.compareWithRecordedSession({ ...selfOnly, recordedSummary: undefined }).status).toBe('INCOMPLETE');
});
test('记录缺失、断序、非法时间、错误配置在明确边界失败且无遗留任务', () => {
  const { config, saved } = recording();
  const engine = new ReplayEngine(bundleProvider(config));
  const input = replayInputFromSnapshot(config.scenario.id, saved);
  expect(engine.compareWithRecordedSession({ scenarioId: config.scenario.id, configVersion: saved.configVersion, steps: [] }).status).toBe('INCOMPLETE');
  const healthy = engine.replay(input);
  if (!healthy.ok) throw new Error(JSON.stringify({ reason: healthy.failureReason, step: healthy.failureAtStep, field: healthy.failureField }));
  const gap = structuredClone(input); gap.events![2].sequence += 1;
  expect(engine.replay(gap)).toMatchObject({ ok: false, failureAtStep: 2, tasksRemaining: 0 });
  const time = structuredClone(input); time.events![1].simTimeMs = -1;
  expect(engine.replay(time)).toMatchObject({ ok: false, failureAtStep: 1, tasksRemaining: 0 });
  expect(engine.replay({ ...input, configDigest: 'a'.repeat(64) })).toMatchObject({ ok: false, failureField: 'configDigest', tasksRemaining: 0 });
  expect(new ReplayEngine({ loadBundle() { throw new Error('缺少配置'); } }).replay(input)).toMatchObject({ ok: false, tasksRemaining: 0 });
});
test('显式SYSTEM保护信号可完整录制；旧省略身份保护直调保留行为但不冒充完整记录', () => {
  const config = bundle();
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock() });
  expect(runner.dispatchInput({ kind: 'PROTECTION_SIGNAL', deviceId: '1AA0' }, 'TRAINEE').success).toBe(false);
  const next = new ScenarioRunner({ ...config, clock: new ManualClock() });
  next.executeAction({ type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' }, 'SYSTEM');
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, next.exportSession())).verified).toBe(true);
  const legacy = new ScenarioRunner({ ...config, clock: new ManualClock() });
  expect(legacy.executeAction({ type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' }).success).toBe(true);
  expect(legacy.getRecordingStatus()).toBe('LEGACY_LOG_INCOMPLETE');
  runner.stop(); next.stop(); legacy.stop();
});

test('两次重放一致仅证明自身稳定，仍必须对照原会话摘要', () => {
  const { config, saved } = recording();
  const engine = new ReplayEngine(bundleProvider(config));
  const original = replayInputFromSnapshot(config.scenario.id, saved);
  const steps = saved.events!.filter(e => e.origin === 'EXTERNAL').map(e => ({ input: e.event, operator: e.operator }));
  const generator = steps.find(s => s.input.kind === 'START_GENERATOR')!;
  if (generator.input.kind === 'START_GENERATOR') generator.input = { ...generator.input, delayMs: 900 };
  const self = engine.verifyDeterminism({ scenarioId: config.scenario.id, configVersion: saved.configVersion, steps });
  expect(self.deterministic).toBe(true);
  const comparison = engine.compareWithRecordedSession({ ...original, events: self.first!.events, eventSessionId: self.first!.events![0].sessionId, recordedCheckpoints: [] });
  expect(comparison).toMatchObject({ status: 'MISMATCH', verified: false, reason: '原会话最终摘要与重放不一致' });
  expect(comparison.firstDifference!.field).toMatch(/gen|pending|evidence/);
});

test('任务等待中保存恢复保留输入因果与同一录制初态，继续后可完整对账', () => {
  const config = bundle();
  const source = new ScenarioRunner({ ...config, clock: new ManualClock(), sessionId: 'restored-recording' });
  source.startGenerator(1000);
  source.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 400 });
  const saved = source.exportSession();
  source.stop();
  const next = new ScenarioRunner({ ...config, clock: new ManualClock() });
  next.restoreSession(saved);
  next.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 600 });
  const final = next.exportSession();
  expect(final.events!.filter(e => e.event.kind === 'GENERATOR_READY')).toHaveLength(1);
  expect(final.events!.find(e => e.event.kind === 'GENERATOR_READY')).toMatchObject({ origin: 'DERIVED', causeId: saved.events![0].eventId });
  expect(final.recordingSeed).toEqual(saved.recordingSeed);
  expect('events' in final.recordingSeed!).toBe(false);
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, final)).verified).toBe(true);
  next.stop();
});

test('原会话关键点有界、初态无历史递归，坏事件恢复不破坏当前会话', () => {
  const config = bundle();
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock() });
  for (let i = 0; i < 40; i++) runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: i % 2 ? 'DOOR_CLOSE' : 'DOOR_OPEN' } });
  const saved = runner.exportSession();
  expect(saved.recordedCheckpoints).toHaveLength(32);
  expect(saved.recordingSeed).not.toHaveProperty('recordingSeed');
  const bad = structuredClone(saved); bad.events![0].sequence = 999;
  expect(() => runner.restoreSession(bad)).toThrow(/事件|乱序/);
  expect(runner.exportSession()).toEqual(saved);
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, saved)).verified).toBe(true);
  runner.stop();
});

test('显式撤销重放包含被撤销分支，评分/故障/证据/任务回祖先且保留去重审计', () => {
  const config = bundle();
  delete config.scenario.course; config.scenario.scriptHints = [];
  config.scenario.scoring.requiredCheckIds = ['CLOSED_CHECK'];
  config.scenario.procedure = { steps: [{ id: 'CLOSED_CHECK', title: '确认合闸', requiresEvidence: true, deviceId: '1AA0', expect: { contact: 'CLOSED' } }] };
  config.rules.rules.push({ id: 'TEACHING_BRANCH_DENIED_CLOSE', severity: 'BLOCK', appliesTo: { deviceIds: ['1AA0'], actions: ['CLOSE'] }, when: true, denyIf: true, denyMessage: '教学分支拒绝合闸', category: 'procedure' });
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock(), checkpointLimit: 12 });
  runner.startGenerator(1000);
  runner.injectDeviceFault('2AA0', 'controlPower', 'SYSTEM');
  expect(runner.submitCheck('CLOSED_CHECK').accepted).toBe(true);
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 400 });
  const checkpoint = runner.takeSnapshot();
  const ancestor = runner.exportSession();
  runner.checkDeviceFault('2AA0', 'check-control-power'); runner.clearDeviceFault('2AA0', 'SYSTEM');
  runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0', commandId: 'discarded-open' });
  runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' });
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).status).toBe('REJECTED');
  expect(runner.getScore()).toBeLessThan(ancestor.score);
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 300 });
  expect(runner.rollback(checkpoint)).toBe(true);
  expect(runner.getScore()).toBe(ancestor.score);
  expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
  expect(runner.procedure!.isEvidenceValid('CLOSED_CHECK')).toBe(true);
  expect(runner.getDeviceSymptoms('2AA0')).toHaveLength(1);
  expect(runner.exportSession().generatorRemainingMs).toBe(600);
  expect(runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0', commandId: 'discarded-open' }).status).toBe('DUPLICATE');
  expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
  runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 600 });
  const saved = runner.exportSession();
  expect(saved.recordingStatus).toBe('COMPLETE');
  expect(saved.branchEpoch).toBe(1);
  expect(saved.events!.some(e => e.event.kind === 'ROLLBACK_SESSION')).toBe(true);
  expect(saved.events!.length).toBeGreaterThan(ancestor.events!.length);
  expect(() => validateEventStream(saved.events)).not.toThrow();
  const comparison = new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, saved));
  if (!comparison.verified) throw new Error(JSON.stringify({ reason: comparison.reason, difference: comparison.firstDifference, replayReason: comparison.replay?.failureReason }));
  expect(comparison.replay!.rollbackAudit).toHaveLength(1);
  expect(comparison.replay!.rollbackAudit![0].discardedOperationLog!.some(log => log.action.type === 'BREAKER_CLOSE' && log.result === 'BLOCKED')).toBe(true);
  expect(comparison.replay!.tasksRemaining).toBe(0);
  runner.stop();
});

test('存档重载边界清除旧检查点且保留命名游标，之后拒绝旧点和新撤销均可对账', () => {
  const config = bundle(); delete config.scenario.course;
  const source = new ScenarioRunner({ ...config, clock: new ManualClock() });
  const old = source.takeSnapshot();
  source.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
  const saved = source.exportSession(); source.stop();
  const next = new ScenarioRunner({ ...config, clock: new ManualClock() });
  next.restoreSession(saved);
  expect(next.rollback(old)).toBe(false);
  const fresh = next.takeSnapshot();
  expect(fresh).not.toBe(old);
  next.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', commandId: 'branch-close-door', payload: { operation: 'DOOR_CLOSE' } });
  expect(next.rollback(fresh)).toBe(true);
  const final = next.exportSession();
  expect(final.events!.filter(e => e.event.kind === 'RESTORE_BOUNDARY')).toHaveLength(1);
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, final))).toMatchObject({ status: 'VERIFIED', verified: true, replay: { tasksRemaining: 0 } });
  next.stop();
});

test('检查点淘汰策略参与重放，拒绝恢复已淘汰目标不能被重放环境误判成功', () => {
  const config = bundle(); delete config.scenario.course;
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock(), checkpointLimit: 1 });
  const old = runner.takeSnapshot();
  runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
  expect(runner.rollback(old)).toBe(false);
  const saved = runner.exportSession();
  expect(saved.checkpointPolicy!.checkpointLimit).toBe(1);
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, saved))).toMatchObject({ verified: true });
  runner.stop();
});

test('自动课程分支撤销后再保存重载，课程/旧任务因果与最终结果可完整重放', () => {
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'), serviceMap: loader.loadServiceMap() };
  const source = new ScenarioRunner({ ...config, clock: new ManualClock(), mode: 'demo' });
  source.start(); source.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
  source.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 1000 });
  const checkpoint = source.takeSnapshot();
  source.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 1000 });
  expect(source.rollback(checkpoint)).toBe(true);
  const mid = source.exportSession(); source.stop();
  const next = new ScenarioRunner({ ...config, clock: new ManualClock(), mode: 'demo' });
  next.restoreSession(mid);
  for (let i = 0; i < 1000 && !next.course!.getView().complete && !next.course!.getView().failure; i++) next.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 500 });
  expect(next.course!.getView()).toMatchObject({ complete: true });
  const final = next.exportSession();
  expect(final.recordingStatus).toBe('COMPLETE');
  const comparison = new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, final));
  if (!comparison.verified) throw new Error(JSON.stringify({ reason: comparison.reason, difference: comparison.firstDifference, replayReason: comparison.replay?.failureReason }));
  expect(comparison.replay!.tasksRemaining).toBe(0);
  next.stop();
});
