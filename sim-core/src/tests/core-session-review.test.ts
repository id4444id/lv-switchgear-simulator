import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock, SessionClock } from '../engine/SimulationClock';
import { ServiceEngine } from '../engine/ServiceEngine';

const loader = new ConfigLoader('./config-data');
const create = (clock: ManualClock) => new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'), clock });

test('倍速只换算一次，改变速度保持仿真截止时间', () => {
  jest.useFakeTimers();
  const clock = new SessionClock(0, { speed: 2 });
  let fired = false;
  clock.schedule(1000, () => { fired = true; });
  clock.start();
  jest.advanceTimersByTime(250);
  expect(fired).toBe(false);
  clock.setSpeed(1);
  jest.advanceTimersByTime(499);
  expect(fired).toBe(false);
  jest.advanceTimersByTime(26);
  expect(fired).toBe(true);
  clock.cancelAll();
  jest.useRealTimers();
});

test('真实场景等待中保存：恢复只等待剩余时间且不共享快照对象', () => {
  const clock = new ManualClock();
  const runner = create(clock);
  runner.start();
  const delay = loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3').parameters.gen_start_delay_ms;
  clock.advance(delay / 2);
  const saved = runner.exportSession();
  expect(saved.pendingEvents.some(p => p.remainingMs === delay / 2)).toBe(true);
  runner.stop();
  const restoredClock = new ManualClock(0);
  const restored = create(restoredClock);
  restored.restoreSession(saved);
  restoredClock.advance(delay / 2 - 1);
  expect(restored.getState().gen.ready).toBe(false);
  restoredClock.advance(1);
  expect(restored.getState().gen.ready).toBe(true);
  expect(saved.state.gen.ready).toBe(false);
  restored.stop();
});

test('备用路径恢复及恢复中保存保留剩余时间', () => {
  const clock = new ManualClock();
  const state: any = { nodes: { A: { energized: false }, B: { energized: false } }, switches: {}, breakers: {} };
  const config = { version: 'teaching', branches: [{ id: 'it', service: 'it', label: '教学IT', busId: 'A', loadId: 'IT', backup: { busId: 'B' } }], recovery: { defaultDelayMs: 1000 } };
  const services = new ServiceEngine(config, clock, () => state);
  services.refresh(state);
  state.nodes.B.energized = true;
  services.refresh(state);
  clock.advance(400);
  const saved = services.exportState();
  const restored = new ServiceEngine(config, clock, () => state);
  restored.restoreState(saved);
  clock.advance(599);
  expect(restored.getViews()[0].status).toBe('PENDING_RECOVERY');
  clock.advance(1);
  expect(restored.getViews()[0]).toMatchObject({ status: 'AVAILABLE', fedBy: 'backup', outageSince: undefined });
});

test('持续设备故障真实阻止合闸，复位和保存恢复不清除故障', () => {
  const runner = create(new ManualClock());
  runner.faults!.registerFault({ id: 'jam', title: '教学机构异常', symptom: '合闸未完成', target: 'deviceState', targetId: '1AA0', checks: ['read-protection'], mode: 'persist' });
  runner.faults!.inject({ faultId: 'jam', operator: 'COURSE' }, 0);
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).reasonCode).toBe('ACTIVE_FAULT');
  runner.executeAction({ type: 'BREAKER_RESET', breakerId: '1AA0' });
  const saved = runner.exportSession();
  runner.restoreSession(saved);
  expect(runner.faults!.isActive('jam')).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).reasonCode).toBe('ACTIVE_FAULT');
});

test('电动再储能等待中跨会话恢复只等待剩余时间，旧会话任务已取消', () => {
  const profiles = JSON.parse(JSON.stringify(loader.loadDeviceProfiles(loader.loadTopology())!));
  const profileId = profiles.instances.find((i: any) => i.id === '1AA0').profileId;
  const profile = profiles.behaviors.find((p: any) => p.id === profileId);
  profile.capabilities.electricRecharge = true;
  profile.attachments = [{ id: 'chargeMotor', installed: true }, { id: 'controlPower', installed: true, parameters: { powered: true } }];
  profile.parameters.electricRechargeMs = 1000;
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'), deviceProfiles: profiles };
  const clock = new ManualClock();
  const runner = new ScenarioRunner({ ...config, clock });
  expect(runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' }).success).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' }).success).toBe(true);
  expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(true);
  clock.advance(400);
  const saved = runner.exportSession();
  runner.stop();
  const nextClock = new ManualClock();
  const next = new ScenarioRunner({ ...config, clock: nextClock });
  next.restoreSession(saved);
  nextClock.advance(599);
  expect(next.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
  nextClock.advance(1);
  expect(next.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
  clock.advance(1000);
  expect(runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
  next.stop();
});

test('手动发电机启动暂停保存恢复保留剩余时间且旧会话不再回调', () => {
  jest.useFakeTimers();
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') };
  const clock = new SessionClock();
  const runner = new ScenarioRunner({ ...config, clock });
  clock.start();
  expect(runner.startGenerator(1000).success).toBe(true);
  jest.advanceTimersByTime(400);
  expect(runner.startGenerator(1000).success).toBe(true); // 重复点击不会延后截止时间
  clock.pause();
  const saved = runner.exportSession();
  runner.stop();
  clock.cancelAll();
  const nextClock = new SessionClock();
  const next = new ScenarioRunner({ ...config, clock: nextClock });
  next.restoreSession(saved);
  jest.advanceTimersByTime(5000);
  expect(next.getState().gen.ready).toBe(false);
  nextClock.resume();
  jest.advanceTimersByTime(599);
  expect(next.getState().gen.ready).toBe(false);
  jest.advanceTimersByTime(26);
  expect(next.getState().gen.ready).toBe(true);
  expect(runner.getState().gen.ready).toBe(false);
  next.stop();
  nextClock.cancelAll();
  const exam = new ScenarioRunner({ ...config, mode: 'exam', clock: new ManualClock() });
  expect(exam.dispatchInput({kind:'START_GENERATOR'},'TRAINEE')).toMatchObject({success:true});
  expect(exam.getState().gen).toMatchObject({phase:'RUNNING_NOT_READY',ready:false});
  expect(exam.dispatchInput({kind:'START_GENERATOR',delayMs:1},'TRAINEE')).toMatchObject({success:false,reasonCode:'TIMING_OVERRIDE_FORBIDDEN'});
  exam.stop();
  jest.useRealTimers();
});

const invalidSnapshots: Array<[string, (snapshot: any) => void, RegExp]> = [
  ['非法事件引用', s => { s.pendingEvents = [{ eventId: 'unknown', remainingMs: 1 }]; }, /pendingEvents/],
  ['负剩余时间', s => { s.generatorRemainingMs = -1; }, /generatorRemainingMs/],
  ['非有限时间', s => { s.simNow = Infinity; }, /simNow/],
  ['重复事件', s => { s.triggeredEventIds = [s.pendingEvents[0].eventId, s.pendingEvents[0].eventId]; }, /triggeredEventIds/],
  ['重复命令', s => { s.seenCommandIds = ['same', 'same']; }, /seenCommandIds/],
  ['缺少状态映射', s => { delete s.state.keys; }, /state.keys/],
  ['陌生设备', s => { s.state.breakers.alien = { ...s.state.breakers['1AA0'], id: 'alien' }; }, /state.breakers/],
  ['配置不兼容', s => { s.configVersion += '-changed'; }, /配置不兼容/],
  ['未知版本', s => { s.schemaVersion = 999; }, /schema 版本不兼容/],
  ['错误评分结构', s => { s.assessment = false; }, /assessment/],
  ['错误时钟结构', s => { s.clock = false; }, /clock/],
  ['坏评分条目', s => { s.assessment.entries = [{ event: {}, appliedPenalty: 1 }]; }, /assessment.entries/],
  ['坏故障引用', s => { s.faults = [{ faultId: 'missing' }]; }, /faults/],
  ['坏证据', s => { s.evidence = [{ stepId: 'missing' }]; }, /evidence/],
  ['服务引用', s => { s.services = [{ branchId: 'missing', status: 'AVAILABLE' }]; }, /services/],
];

test.each(invalidSnapshots)('%s恢复被拒绝，设备/评分/故障/日志/待执行任务保持原子性', (_title, corrupt, message) => {
  const clock = new ManualClock();
  const runner = create(clock);
  runner.start();
  const before = runner.exportSession();
  const pending = clock.pendingCount();
  const invalid = structuredClone(before);
  corrupt(invalid);
  expect(() => runner.restoreSession(invalid)).toThrow(message);
  expect(runner.exportSession()).toEqual(before);
  expect(clock.pendingCount()).toBe(pending);
  runner.stop();
});

test('跨时钟基准恢复自动故障，二次保存仍只等待剩余时间', () => {
  const clock = new ManualClock(100);
  const runner = create(clock);
  runner.faults!.registerFault({ id: 'auto', title: '自动恢复', symptom: '等待', target: 'controlPower', targetId: '1AA0', checks: ['power'], mode: 'auto', autoClearMs: 1000 });
  runner.faults!.inject({ faultId: 'auto', operator: 'COURSE' }, runner.getStateVersion());
  clock.advance(400);
  const saved = runner.exportSession();
  runner.stop();
  const secondClock = new ManualClock();
  const second = create(secondClock);
  second.restoreSession(saved);
  secondClock.advance(200);
  const savedAgain = second.exportSession();
  expect(savedAgain.simNow).toBe(700);
  expect(savedAgain.faults![0].autoClearRemainingMs).toBe(400);
  const thirdClock = new ManualClock();
  const third = create(thirdClock);
  third.restoreSession(savedAgain);
  thirdClock.advance(399); expect(third.faults!.isActive('auto')).toBe(true);
  thirdClock.advance(1); expect(third.faults!.isActive('auto')).toBe(false);
  second.stop(); third.stop();
});
