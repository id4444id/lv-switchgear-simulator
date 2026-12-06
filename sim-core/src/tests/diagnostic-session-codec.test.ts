import { validateDiagnosticSnapshot } from '../engine/diagnosticSessionCodec';
import { DeviceDiagnosticRuntime } from '../engine/DeviceDiagnosticRuntime';
import { FaultEngine } from '../engine/FaultEngine';
import { ManualClock } from '../engine/SimulationClock';
import type { GlobalState } from '../types';
function fixture() {
  const runtime = new DeviceDiagnosticRuntime(new FaultEngine(new ManualClock()), { getState: () => ({ breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN' } } }) as unknown as GlobalState, getContext: () => ({ simTime: 1, sessionId: 's', epoch: 1, actorId: 'a', configDigest: 'c', dependencies: {} }), getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: {} }) });
  runtime.observe({ targetId: 'd', pointId: 'd:position', checkItem: 'position' });
  return runtime;
}
test('合法诊断快照可往返且校验返回独立对象', () => {
  const runtime = fixture(), snapshot = runtime.exportState(), validated = validateDiagnosticSnapshot(snapshot);
  expect(validated).toEqual(snapshot); expect(validated).not.toBe(snapshot);
  runtime.restoreState(validated); expect(runtime.exportState()).toEqual(snapshot);
});
test.each(['counter', 'duplicate', 'orphan', 'nonfinite', 'quality', 'shape', 'scope', 'maintenance'])('拒绝损坏的 %s 快照并保留全部运行时状态', corruption => {
  const runtime = fixture(), before = runtime.exportState(), snapshot = JSON.parse(JSON.stringify(before));
  switch (corruption) {
    case 'counter': snapshot.measurements.nextObservationId = 0; break;
    case 'duplicate': snapshot.measurements.observations.push(snapshot.measurements.observations[0]); break;
    case 'orphan': snapshot.diagnostic.evidence[0].observation.id = 'observation:999'; break;
    case 'nonfinite': snapshot.measurements.observations[0].observedAt = Infinity; break;
    case 'quality': snapshot.measurements.observations[0].quality = 'invented'; break;
    case 'shape': snapshot.measurements.observations[0].faultId = 'hidden'; break;
    case 'scope': snapshot.diagnostic.nextDiagnosisId = 1; snapshot.diagnostic.diagnoses.push({ id: 'diagnosis:1', status: 'INSUFFICIENT', submittedAt: 1, evidenceIds: ['evidence:1'], submission: { targetId: 'd', causeCategory: 'x', conclusion: 'INSUFFICIENT_EVIDENCE', evidenceIds: ['evidence:1'], counterEvidenceIds: [], missingInformation: [], recommendation: '', scope: 3 } }); break;
    case 'maintenance': snapshot.maintenance.d = { simTime: 1, observationSequence: 3, kind: 'repair-controlPower' }; break;
  }
  expect(() => runtime.restoreState(snapshot)).toThrow('INVALID_DIAGNOSTIC_SNAPSHOT');
  expect(runtime.exportState()).toEqual(before);
});
