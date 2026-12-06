import { GeneratorProcess, GeneratorProcessState, generatorPhaseState, TeachingGeneratorPolicy } from '../engine/GeneratorProcess';
import { ManualClock } from '../engine/SimulationClock';

function generator(policy: TeachingGeneratorPolicy = {}, clock = new ManualClock(), initial = generatorPhaseState('STOPPED')) {
  let state: GeneratorProcessState = initial;
  const transitions: GeneratorProcessState[] = [];
  const process = new GeneratorProcess({ clock, getState: () => state, commit(next) { state = next; transitions.push(next); } }, policy);
  return { process, clock, get state() { return state; }, transitions };
}
test('教学启动两阶段只在就绪后提供可用电源，重复请求不改变原截止时间', () => {
  const g = generator({ startDelayMs: 100, readyDelayMs: 200 });
  expect(g.process.start().status).toBe('COMMITTED');
  expect(g.state).toEqual({ phase: 'STARTING', running: false, ready: false });
  g.clock.advance(99); expect(g.state.ready).toBe(false);
  expect(g.process.start().status).toBe('NO_CHANGE');
  g.clock.advance(1); expect(g.state).toEqual({ phase: 'RUNNING_NOT_READY', running: true, ready: false });
  g.clock.advance(199); expect(g.state.ready).toBe(false);
  g.clock.advance(1); expect(g.state).toEqual({ phase: 'READY', running: true, ready: true });
});
test('首次启动失败按配置解释，重试成功；失败不伪造running/ready', () => {
  const g = generator({ startDelayMs: 100, readyDelayMs: 200, failStartAttempts: 1, failureReason: '教学启动条件未满足' });
  g.process.start(); g.clock.advance(100);
  expect(g.state).toEqual({ phase: 'FAILED', running: false, ready: false, failureReason: '教学启动条件未满足' });
  g.process.start(); g.clock.advance(100); expect(g.state.phase).toBe('RUNNING_NOT_READY');
  g.clock.advance(200); expect(g.state.phase).toBe('READY');
  expect(g.process.exportState().attempt).toBe(2);
});
test('运行后电压建立失败、停机和再次尝试均有明确阶段', () => {
  const g = generator({ readyDelayMs: 100, failReadyAttempts: 1 });
  g.process.start(); expect(g.state.phase).toBe('RUNNING_NOT_READY');
  g.clock.advance(100); expect(g.state).toMatchObject({ phase: 'FAILED', running: false, ready: false });
  g.process.stop(); expect(g.state).toEqual({ phase: 'STOPPED', running: false, ready: false });
  g.process.start(); g.clock.advance(100); expect(g.state.phase).toBe('READY');
});
test('启动中恢复保留剩余时间及本次自定义就绪延时，坏任务恢复保持原子性', () => {
  const policy = { startDelayMs: 100, readyDelayMs: 999 };
  const original = generator(policy);
  original.process.start(200); original.clock.advance(40);
  const saved = original.process.exportState();
  expect(saved.pending).toEqual({ kind: 'RUN', remainingMs: 60, readyDelayMs: 200 });
  const before = original.process.exportState();
  expect(() => original.process.restoreState({ ...saved, pending: { kind: 'RUN', remainingMs: -1 } })).toThrow(/任务损坏/);
  expect(original.process.exportState()).toEqual(before);
  original.process.dispose();
  const next = generator(policy, new ManualClock(), original.state);
  next.process.restoreState(saved);
  next.clock.advance(59); expect(next.state.phase).toBe('STARTING');
  next.clock.advance(1); expect(next.state.phase).toBe('RUNNING_NOT_READY');
  next.clock.advance(199); expect(next.state.ready).toBe(false);
  next.clock.advance(1); expect(next.state.ready).toBe(true);
});
test('停机废弃已取消但仍被底层投递的旧启动/就绪回调', () => {
  const callbacks: Array<() => void> = [];
  const clock = { now: () => 0, schedule(_delay: number, callback: () => void) { callbacks.push(callback); return { cancel() {} }; } };
  let state = generatorPhaseState('STOPPED');
  const process = new GeneratorProcess({ clock, getState: () => state, commit(next) { state = next; } }, { readyDelayMs: 100 });
  process.start(); process.stop(); callbacks[0]();
  expect(state.phase).toBe('STOPPED');
});

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ATS_ASCO_BYPASS, atsTransferPhase } from '../models/ATS_ASCO_BYPASS';
import { reduceATSSetSource, reduceATSCloseOutput } from '../state/reducers';

test('ATS受阻不改变接点；运行未就绪不可选应急源，正常选择保持原子BBM并可回切', () => {
  const loader = new ConfigLoader('./config-data');
  const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'), clock: new ManualClock() });
  const before = runner.getState();
  expect(runner.executeAction({ type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' }).success).toBe(false);
  expect(runner.getState()).toEqual(before);
  const state = runner.getState();
  state.gen = generatorPhaseState('RUNNING_NOT_READY'); state.sources.gen = state.gen;
  state.breakers['3AA8'] = { ...state.breakers['3AA8'], contact: 'CLOSED', pos: 'CONNECTED' };
  const model = new ATS_ASCO_BYPASS('3AA7');
  expect(model.canSetSource(state.ats['3AA7'], 'EMERGENCY', state).canDo).toBe(false);
  state.gen = generatorPhaseState('READY'); state.sources.gen = state.gen;
  expect(model.canSetSource(state.ats['3AA7'], 'EMERGENCY', state).canDo).toBe(true);
  state.ats['3AA7'].selectedSource = 'NORMAL'; state.ats['3AA7'].contacts.NORMAL_CONTACT = 'CLOSED';
  let selected = reduceATSSetSource(state, { type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' });
  expect(selected.ats['3AA7']).toMatchObject({ transferPhase: 'SOURCE_SELECTED', contacts: { NORMAL_CONTACT: 'OPEN', EMERG_CONTACT: 'CLOSED' } });
  selected = reduceATSCloseOutput(selected, { type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' });
  expect(atsTransferPhase(selected.ats['3AA7'])).toBe('SUPPLYING');
  const normal = reduceATSSetSource(selected, { type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'NORMAL' });
  expect(normal.ats['3AA7']).toMatchObject({ transferPhase: 'SUPPLYING', contacts: { NORMAL_CONTACT: 'CLOSED', EMERG_CONTACT: 'OPEN' } });
  expect(selected.ats['3AA7'].contacts.NORMAL_CONTACT).toBe('OPEN');
  expect(model.canSetSource(state.ats['3AA7'], 'UNKNOWN' as never).canDo).toBe(false);
  const invalid = structuredClone(state.ats['3AA7']); invalid.contacts.EMERG_CONTACT = 'CLOSED';
  expect(model.checkBBMConstraint(invalid).valid).toBe(false);
  expect(model.canCloseOutput(invalid).canDo).toBe(false);
  runner.stop();
});

import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';

test('配置失败分支不能被旧GEN_READY事件复活，启动中保存恢复及重试可完整对账', () => {
  const loader = new ConfigLoader('./config-data');
  const scenario = structuredClone(loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'));
  delete scenario.course;
  scenario.generatorPolicy = { startDelayMs: 100, readyDelayMs: 200, failStartAttempts: 1, failureReason: '教学启动失败' };
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario };
  const source = new ScenarioRunner({ ...config, clock: new ManualClock() });
  source.start(); source.startGenerator(); expect(source.getState().gen.phase).toBe('STARTING');
  source.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 100 });
  expect(source.getState().gen).toMatchObject({ phase: 'FAILED', running: false, ready: false });
  expect(source.getState().nodes.GEN_BUS.energized).toBe(false);
  source.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: scenario.parameters.gen_start_delay_ms - 100 });
  expect(source.getState().gen.phase).toBe('FAILED'); // 原GEN_READY截止时间不能复活失败机组
  expect(source.startGenerator().success).toBe(true);
  source.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 40 });
  const saved = source.exportSession();
  expect(saved.generatorRuntime!.pending).toMatchObject({ kind: 'RUN', remainingMs: 60, readyDelayMs: 200 });
  source.stop();
  const next = new ScenarioRunner({ ...config, clock: new ManualClock() });
  next.restoreSession(saved);
  next.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 60 });
  expect(next.getState().gen).toMatchObject({ phase: 'RUNNING_NOT_READY', ready: false });
  next.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 199 }); expect(next.getState().gen.ready).toBe(false);
  next.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 1 }); expect(next.getState().gen.phase).toBe('READY');
  const final = next.exportSession();
  const comparison = new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(scenario.id, final));
  expect(comparison).toMatchObject({ verified: true, replay: { tasksRemaining: 0 } });
  expect(final.events!.filter(e => e.event.kind === 'GENERATOR_PHASE_CHANGED' && e.event.phase === 'FAILED')).toHaveLength(1);
  next.stop();
});

test('正常S3统一课程、ATS应急转供及来电回切可完成并与原会话完整重放对账', () => {
  const loader = new ConfigLoader('./config-data');
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'), serviceMap: loader.loadServiceMap() };
  const runner = new ScenarioRunner({ ...config, clock: new ManualClock(), mode: 'demo' });
  runner.start(); runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
  for (let i = 0; i < 1000 && !runner.course!.getView().complete && !runner.course!.getView().failure; i++) runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 500 });
  expect(runner.course!.getView()).toMatchObject({ complete: true });
  expect(runner.course!.getView().failure).toBeUndefined();
  const saved = runner.exportSession();
  expect(new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(config.scenario.id, saved))).toMatchObject({ verified: true, replay: { tasksRemaining: 0 } });
  runner.stop();
});
