import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';

test('容量内事件与全部诊断证据完整保留，检查点数量受限且恢复不丢证据', () => {
  const bundle = new ConfigLoader('./config-data').loadBundle('DX03');
  const runner = new ScenarioRunner({ ...bundle, clock: new ManualClock(), checkpointLimit: 2, checkpointBytesLimit: 1024 * 1024 });
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    for (let n = 0; n < 200; n++) {
      expect(runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: '1AA0:position', checkItem: 'position' } }).success).toBe(true);
      if (n % 50 === 0) runner.takeSnapshot();
    }
    const snapshot = runner.exportSession();
    expect(snapshot.diagnostic!.diagnostic.evidence).toHaveLength(200);
    expect(snapshot.diagnostic!.measurements.observations).toHaveLength(200);
    expect(snapshot.events!.filter(e => e.event.kind === 'DIAGNOSTIC')).toHaveLength(200);
    expect(runner.getCheckpointStats().count).toBeLessThanOrEqual(2);
    expect(snapshot.recordedCheckpoints!.length).toBeLessThanOrEqual(32);
    expect(runner.getDiagnosticView('1AA0')!.progress.verified).toBe(false);
    const restored = new ScenarioRunner({ ...bundle, clock: new ManualClock() });
    try { restored.restoreSession(snapshot); expect(restored.getDiagnosticView('1AA0')!.evidence).toHaveLength(200); }
    finally { restored.stop(); }
  } finally { runner.stop(); log.mockRestore(); }
});
