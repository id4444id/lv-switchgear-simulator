import { ConfigLoader } from '../config';
import { bundleProvider } from '../config/ConfigProvider';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { SessionClock } from '../engine/SimulationClock';
import { TrainingSession } from '../engine/TrainingSession';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

test('真实SessionClock非零起点和自然间隔，经暂停/保存/恢复仍与原会话完整对账且释放任务', async () => {
  const loader = new ConfigLoader('./config-data');
  const scenario = structuredClone(loader.loadScenario('S1_T1_MAINT_TO_T2'));
  delete scenario.course; scenario.scriptHints = []; scenario.procedure = { steps: [] }; scenario.scoring.requiredCheckIds = [];
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario };
  const source = new TrainingSession({ ...config, mode: 'practice', clock: new SessionClock(9876, { pumpIntervalMs: 5 }) });
  let restored: TrainingSession | undefined;
  try {
    source.start(); source.runner.startGenerator(1000);
    await sleep(20);
    source.runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
    await sleep(10); source.pause();
    const saved = source.runner.exportSession();
    expect(saved.simNow).toBeGreaterThan(9876);
    expect(saved.generatorRemainingMs).toBeGreaterThan(0);
    await sleep(15);
    expect(source.runner.exportSession().simNow).toBe(saved.simNow);
    source.destroy();
    restored = TrainingSession.fromSnapshot({ ...config, mode: 'practice', clock: new SessionClock(0, { pumpIntervalMs: 5 }) }, saved);
    expect(restored.clock.isPaused()).toBe(true);
    restored.resume();
    await sleep(1050); restored.pause();
    const final = restored.runner.exportSession();
    expect(final.state.gen.ready).toBe(true);
    const comparison = new ReplayEngine(bundleProvider(config)).compareWithRecordedSession(replayInputFromSnapshot(scenario.id, final));
    if (!comparison.verified) throw new Error(JSON.stringify({ status: comparison.status, reason: comparison.reason, difference: comparison.firstDifference, replayReason: comparison.replay?.failureReason }));
    expect(comparison.replay!.tasksRemaining).toBe(0);
  } finally {
    source.destroy(); restored?.destroy();
    expect(source.clock.pendingCount()).toBe(0);
    if (restored) expect(restored.clock.pendingCount()).toBe(0);
  }
});
