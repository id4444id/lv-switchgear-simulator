import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import { timedSafetyFixture } from './fixtures/fivePreventionSession';
test('验电使用配置500ms，完成前无采样；保存恢复只等剩余时间且完整重放对账', () => {
  const f = timedSafetyFixture();
  f.runner.dispatchInput({ kind: 'COMMAND', action: { type: 'BREAKER_OPEN', breakerId: '2AA0' } });
  expect(f.runner.dispatchInput({ kind: 'COMMAND', action: { type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' } }).success).toBe(true);
  expect(f.runner.dispatchInput({ kind: 'COMMAND', action: { type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed', phase: 'L1' } }).success).toBe(true);
  expect(f.runner.getSafetyFields('voltageTest', 'region-fixed-work')!.phaseResults).toBeUndefined();
  f.clock.advance(200);
  const saved = f.runner.exportSession(); expect(saved.state.safety?.enabled && saved.state.safety.pendingTasks[0].remainingMs).toBe(300);
  const restoredClock = new ManualClock(9000), restored = new ScenarioRunner({ ...f.bundle, clock: restoredClock });
  restored.restoreSession(saved); f.runner.stop();
  restoredClock.advance(299); expect(restored.getSafetyFields('voltageTest', 'region-fixed-work')!.phaseResults).toBeUndefined();
  restoredClock.advance(1); expect(restored.getSafetyFields('voltageTest', 'region-fixed-work')!.phaseResults).toEqual({ L1: 'DEAD' });
  for (const phase of ['L2','L3'] as const) { expect(restored.dispatchInput({ kind: 'COMMAND', action: { type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed', phase } }).success).toBe(true); restoredClock.advance(500); }
  expect(restored.dispatchInput({ kind: 'COMMAND', action: { type: 'VOLTAGE_TOOL_POSTCHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' } }).success).toBe(true);
  expect(restored.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(true);
  const recording = restored.exportSession(), comparison = new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(f.bundle.scenario.id, recording));
  expect({ status: comparison.status, reason: comparison.reason, field: comparison.firstDifference?.field }).toEqual({ status: 'VERIFIED', reason: undefined, field: undefined });
  expect(comparison.replay?.tasksRemaining).toBe(0);
  restored.stop(); expect(restoredClock.pendingCount()).toBe(0);
});
