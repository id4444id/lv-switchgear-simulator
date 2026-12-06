import { diagnosticFixture, DiagnosticFixtureKind } from './helpers/diagnosticFixture';
import { ScenarioRunner, TeachingResult } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ConfigLoader } from '../config/ConfigLoader';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import type { EvidenceRecord, DiagnosisResult } from '../types/Diagnostics';

type Fixture = ReturnType<typeof diagnosticFixture>;
const snapshot = (f: Fixture) => ({ breakers: f.runner.getState().breakers, safety: f.runner.getState().safety, faults: f.runner.exportSession().faults, diagnostic: f.runner.exportSession().diagnostic });
function submit(f: Fixture, ids: string[]) {
  return f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'SUBMIT', submission: { targetId: '1AA0', causeCategory: 'controlPower', conclusion: 'DEVICE_FAULT', evidenceIds: ids, counterEvidenceIds: [], missingInformation: [], recommendation: '申请授权核查', scope: '控制供电' } });
}
function repairRequest(f: Fixture, ids: string[]) {
  const result = submit(f, ids); expect(result.success).toBe(false); expect((result.data as DiagnosisResult).status).toBe('INSUFFICIENT');
  return { targetId: '1AA0', componentId: 'controlPower', actionId: 'repair-controlPower', evidenceIds: ids, diagnosisId: (result.data as DiagnosisResult).id };
}

test.each<DiagnosticFixtureKind>(['normal', 'single', 'multiple', 'normal-interlock', 'invalid-tool', 'insufficient'])('public fixture %s preserves observation truth', kind => {
  const f = diagnosticFixture(kind);
  try {
    const before = snapshot(f), result = f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: f.request });
    expect(result.success).toBe(kind !== 'invalid-tool' && kind !== 'insufficient');
    const evidence = (result.data as { evidence: EvidenceRecord }).evidence;
    if (kind === 'invalid-tool' || kind === 'insufficient') {
      expect(evidence.observation.quality).not.toBe('VALID');
      expect((submit(f, [evidence.id]).data as DiagnosisResult).status).toBe('INSUFFICIENT');
    } else expect(evidence.observation).toMatchObject({ quality: 'VALID', value: kind === 'single' || kind === 'multiple' ? 'UNAVAILABLE' : 'AVAILABLE' });
    if (kind === 'normal-interlock') expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
    expect(f.runner.getState().breakers).toEqual(before.breakers);
    expect(f.runner.exportSession().faults).toEqual(before.faults);
    expect(f.runner.getDiagnosticView('1AA0')!.progress.verified).toBe(false);
  } finally { f.runner.stop(); }
});

test('unrelated check cannot unlock repair; instructor clearance cannot verify it', () => {
  const f = diagnosticFixture('single');
  try {
    f.prepare(); expect(f.authorize('unrelated-permit').success).toBe(true);
    const observed = f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: '1AA0:confirm-position', checkItem: 'confirm-position' } });
    const id = (observed.data as { evidence: EvidenceRecord }).evidence.id;
    const repair = repairRequest(f, [id]), before = snapshot(f);
    expect(f.maintain(repair, 'unrelated-repair').success).toBe(false); expect(snapshot(f)).toEqual(before);
    expect(f.runner.checkDeviceFault('1AA0', 'confirm-position').success).toBe(true);
    expect(f.runner.clearDeviceFault('1AA0', 'SYSTEM').success).toBe(true);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(false);
    const fresh = f.observe();
    expect(f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'VERIFY', targetId: '1AA0', evidenceIds: [fresh.id], endpoint: 'DEVICE_READY' }).success).toBe(false);
    expect(f.runner.getDiagnosticView('1AA0')!.progress).toMatchObject({ maintenanceCompleted: false, verified: false });
  } finally { f.runner.stop(); }
});

test('authorized repair removes one root cause and duplicate command cannot execute again', () => {
  const f = diagnosticFixture('multiple');
  try {
    f.prepare(); const repair = f.diagnose(); expect(f.authorize('multi-permit').success).toBe(true);
    expect(f.maintain(repair, 'single-commit').success).toBe(true);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(false);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'chargeMotor')).toBe(true);
    const before = snapshot(f);
    expect(f.maintain(repair, 'single-commit').status).toBe('DUPLICATE'); expect(snapshot(f)).toEqual(before);
    const fresh = f.observe();
    expect(f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'VERIFY', targetId: '1AA0', evidenceIds: [fresh.id], endpoint: 'DEVICE_READY' }).success).toBe(false);
  } finally { f.runner.stop(); }
});

test('permit expiry between diagnosis and repair rejects atomically', () => {
  const f = diagnosticFixture('single');
  try {
    f.prepare(); expect(f.authorize('expiring-permit').success).toBe(true);
    const repair = f.diagnose(); f.clock.advance(f.ticket.validForMs + 1); const before = snapshot(f);
    expect(f.maintain(repair, 'expired').success).toBe(false); expect(snapshot(f)).toEqual(before);
  } finally { f.runner.stop(); }
});

test('expired evidence and an unknown reference from another session cannot support diagnosis', () => {
  const f = diagnosticFixture('single', 10), other = diagnosticFixture('single');
  try {
    const old = f.observe(); f.clock.advance(11);
    expect((submit(f, [old.id]).data as DiagnosisResult).status).toBe('INSUFFICIENT');
    const before = snapshot(other);
    expect(submit(other, [old.id])).toMatchObject({ success: false, status: 'REJECTED', reasonCode: 'INVALID_DIAGNOSTIC_INPUT' });
    expect(snapshot(other)).toEqual(before);
    expect(other.runner.getDiagnosticView('1AA0')!.evidence).toEqual([]);
  } finally { f.runner.stop(); other.runner.stop(); }
});

test('wrong phase and mismatched target reject without physical or diagnostic mutation', () => {
  const f = diagnosticFixture('single');
  try {
    for (const request of [{ ...f.request, phase: 'L4' }, { ...f.request, targetId: '2AA0' }]) {
      const before = snapshot(f);
      expect((f.runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request } as never) as unknown as TeachingResult).success).toBe(false);
      expect(f.runner.getState().breakers).toEqual(before.breakers);
      expect(f.runner.getState().safety).toEqual(before.safety);
      expect(f.runner.exportSession().faults).toEqual(before.faults);
      expect(f.runner.getDiagnosticView('1AA0')!.progress.verified).toBe(false);
    }
  } finally { f.runner.stop(); }
});

test('bad save and digest reject atomically; restored command is idempotent and replay agrees', () => {
  const f = diagnosticFixture('single'), restored = new ScenarioRunner({ ...f.bundle, clock: new ManualClock(), mode: 'practice' });
  try {
    const input = { kind: 'DIAGNOSTIC', operation: 'OBSERVE', commandId: 'persisted-observe', request: f.request } as const;
    expect(f.runner.dispatchInput(input).success).toBe(true);
    const saved = f.runner.exportSession(); restored.restoreSession(saved); const before = restored.exportSession();
    for (const corrupt of [
      (s: typeof saved) => { s.diagnostic!.diagnostic.evidence[0].id = 'forged'; },
      (s: typeof saved) => { s.sessionDigest = 'mismatch'; }
    ]) {
      const bad = structuredClone(saved); corrupt(bad);
      expect(() => restored.restoreSession(bad)).toThrow(); expect(restored.exportSession()).toEqual(before);
    }
    expect(restored.dispatchInput(input).status).toBe('DUPLICATE');
    expect(restored.exportSession().diagnostic).toEqual(saved.diagnostic);
    expect(new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(f.bundle.scenario.id, saved)).status).toBe('VERIFIED');
  } finally { f.runner.stop(); restored.stop(); }
});

test.each(['S1_T1_MAINT_TO_T2', 'WF1_VIRTUAL_TRUCK'])('legacy %s does not enable diagnostics', id => {
  const runner = new ScenarioRunner({ ...new ConfigLoader('./config-data').loadBundle(id), clock: new ManualClock() });
  try {
    expect(runner.exportSession().diagnostic).toBeUndefined(); expect(runner.getDiagnosticView('1AA0')).toBeNull();
    expect((runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: '1AA0:control-power', checkItem: 'control-power' } }) as TeachingResult).success).toBe(false);
  } finally { runner.stop(); }
});

test('normal spring interlock uses three visible facts rather than absence of injected faults', () => {
  const f = diagnosticFixture('normal-interlock');
  try {
    const ids = ['spring-energy', 'control-power', 'protection'].map(checkItem => {
      const result = f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: `1AA0:${checkItem}`, checkItem } });
      expect(result.success).toBe(true); return (result.data as { evidence: EvidenceRecord }).evidence.id;
    });
    const result = f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'SUBMIT', submission: { targetId: '1AA0', causeCategory: 'normalInterlock', conclusion: 'NORMAL_INTERLOCK', evidenceIds: ids, counterEvidenceIds: [], missingInformation: [], recommendation: '按正常操作条件处理', scope: '储能闭锁' } });
    expect(result.success).toBe(true); expect((result.data as DiagnosisResult).status).toBe('SUPPORTED');
    expect(f.runner.getDiagnosticView('1AA0')!.progress).toMatchObject({ maintenanceCompleted: false, verified: false });
  } finally { f.runner.stop(); }
});

test('authorized permission lost by official compartment exit rejects maintenance without consuming permit', () => {
  const f = diagnosticFixture('single');
  try {
    f.prepare(); expect(f.authorize('exit-permit').success).toBe(true); const repair = f.diagnose();
    expect(f.runner.dispatchInput({ kind: 'COMMAND', action: { type: 'COMPARTMENT_EXIT', compartmentId: 'compartment-cart' } }, 'TRAINEE').success).toBe(true);
    const before = snapshot(f);
    expect(f.maintain(repair, 'after-exit').success).toBe(false); expect(snapshot(f)).toEqual(before);
    expect(f.permit('exit-permit').consumedByCommandId).toBeUndefined();
  } finally { f.runner.stop(); }
});

test('legacy text checks never create normal diagnostic proof or unlock repair', () => {
  const f = diagnosticFixture('single');
  try {
    const before = f.runner.exportSession().diagnostic;
    expect(f.runner.checkDeviceFault('1AA0', 'read-protection').success).toBe(true);
    expect(f.runner.exportSession().diagnostic).toEqual(before);
    expect(f.runner.getDiagnosticView('1AA0')!.progress).toMatchObject({ supportedDiagnosis: false, maintenanceCompleted: false, verified: false });
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(true);
  } finally { f.runner.stop(); }
});
