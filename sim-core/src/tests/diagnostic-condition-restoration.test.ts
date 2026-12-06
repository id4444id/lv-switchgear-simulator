import { DeviceDiagnosticRuntime } from '../engine/DeviceDiagnosticRuntime';
import { FaultEngine } from '../engine/FaultEngine';
import { ManualClock } from '../engine/SimulationClock';
import type { GlobalState } from '../types';
function fixture(tripped = false, readiness: boolean | null = true) {
  const state = { breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN', spring_energy: 'DISCHARGED', trip_state: tripped ? 'TRIPPED' : 'NOT_TRIPPED', protection_indication: 'NORMAL' } } } as unknown as GlobalState;
  const context = { sessionId: 's', epoch: 1, actorId: 'a', simTime: 10, configDigest: 'c', dependencies: {} };
  const faults = new FaultEngine(new ManualClock(10));
  const runtime = new DeviceDiagnosticRuntime(faults, { getState: () => state, getContext: () => context, getControlPower: () => true, ...(readiness === null ? {} : { isOperatingConditionReady: (targetId: string, actorId: string) => targetId === 'd' && actorId === 'a' && readiness }), getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: {} }) });
  const observe = (check = 'spring-energy') => runtime.observe({ targetId: 'd', pointId: `d:${check}`, checkItem: check }).evidence.id;
  const evidenceIds = [tripped ? 'trip-state' : 'spring-energy', 'control-power', 'protection'].map(observe);
  runtime.submit({ targetId: 'd', causeCategory: 'normalInterlock', conclusion: 'NORMAL_INTERLOCK', evidenceIds, counterEvidenceIds: [], missingInformation: [], recommendation: 'restore condition', scope: 'd' });
  return { state, context, faults, runtime, observe, evidenceIds };
}
test('changed charge condition records diagnosis and requires new evidence; snapshot round trip', () => {
  const { runtime, state, observe, evidenceIds } = fixture();
  const noop = runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')!;
  expect(noop()).toBe(false);
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')!;
  state.breakers.d.spring_energy = 'CHARGED'; runtime.refreshFacts();
  expect(commit()).toBe(true); expect(commit()).toBe(false);
  expect(runtime.verify('d', evidenceIds, 'DEVICE_READY').ok).toBe(false);
  expect(runtime.verify('d', [observe()], 'DEVICE_READY').ok).toBe(true);
  const saved = runtime.exportState(); runtime.restoreState(saved);
  expect(runtime.getProgress('d').verified).toBe(true);
  expect(saved.maintenance.d).toMatchObject({ kind: 'CONDITION_CHARGE', actorId: 'a', diagnosisId: 'diagnosis:1' });
});
test.each(['actor', 'epoch', 'session', 'observation', 'restore', 'time'] as const)('closure rejects changed %s', change => {
  const { runtime, state, context, observe } = fixture();
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')!;
  if (change === 'actor') context.actorId = 'b';
  if (change === 'epoch') context.epoch++;
  if (change === 'session') context.sessionId = 'other';
  if (change === 'observation') observe();
  if (change === 'restore') runtime.restoreState(runtime.exportState());
  if (change === 'time') context.simTime++;
  state.breakers.d.spring_energy = 'CHARGED';
  expect(commit()).toBe(false); expect(runtime.getProgress('d').maintenanceCompleted).toBe(false);
});
test('malformed and future condition snapshots fail atomically; legacy absence accepted', () => {
  const { runtime, state } = fixture();
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')!;
  state.breakers.d.spring_energy = 'CHARGED'; expect(commit()).toBe(true);
  const before = runtime.exportState();
  for (const mutate of [
    (s: typeof before) => { delete s.maintenance.d.actorId; },
    (s: typeof before) => { s.maintenance.d.sessionId = 'forged'; },
    (s: typeof before) => { s.maintenance.d.simTime = 11; },
    (s: typeof before) => { s.maintenance.d.observationSequence = 0; },
    (s: typeof before) => { s.maintenance.d.diagnosisId = 'diagnosis:999'; }
  ]) {
    const bad = JSON.parse(JSON.stringify(before)); mutate(bad);
    expect(() => runtime.restoreState(bad)).toThrow(/INVALID_DIAGNOSTIC_SNAPSHOT/);
    expect(runtime.exportState()).toEqual(before);
  }
  const legacy = JSON.parse(JSON.stringify(before)); legacy.maintenance = {}; delete legacy.verifications;
  expect(() => runtime.restoreState(legacy)).not.toThrow();
});
test('reset changes no protection root cause and cannot prove readiness while discharged', () => {
  const { runtime, state, faults, observe } = fixture(true);
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_RESET')!;
  faults.registerFault({ id: 'protection', title: 'p', symptom: 'p', target: 'deviceState', targetId: 'd', checks: [], mode: 'persist' });
  faults.inject({ faultId: 'protection', operator: 'COURSE' }, 1);
  state.breakers.d.trip_state = 'NOT_TRIPPED'; expect(commit()).toBe(true);
  expect(faults.isActive('protection')).toBe(true);
  expect(runtime.exportState().maintenance.d.kind).toBe('CONDITION_RESET');
  expect(runtime.verify('d', [observe()], 'DEVICE_READY').ok).toBe(false);
});
test('stale diagnosis, other target, and absent condition are refused', () => {
  const { runtime, state } = fixture();
  expect(runtime.prepareOperatingConditionAction('other', 'BREAKER_CHARGE')).toBeUndefined();
  expect(runtime.prepareOperatingConditionAction('d', 'BREAKER_RESET')).toBeUndefined();
  state.breakers.d.contact = 'CLOSED'; runtime.refreshFacts();
  expect(runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')).toBeUndefined();
});
test('ordinary charge never clears injected control-power or motor faults', () => {
  const { runtime, state, faults, observe } = fixture();
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')!;
  for (const target of ['controlPower', 'chargeMotor'] as const) {
    faults.registerFault({ id: target, title: target, symptom: target, target, targetId: 'd', checks: [], mode: 'persist' });
    faults.inject({ faultId: target, operator: 'COURSE' }, 1);
  }
  state.breakers.d.spring_energy = 'CHARGED'; expect(commit()).toBe(true);
  expect(faults.isActive('controlPower')).toBe(true); expect(faults.isActive('chargeMotor')).toBe(true);
  expect(runtime.verify('d', [observe()], 'DEVICE_READY').ok).toBe(false);
});

test.each([false, null])('condition readiness callback must explicitly authorize: %s', readiness => {
  const { runtime, state, observe } = fixture(false, readiness);
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')!;
  state.breakers.d.spring_energy = 'CHARGED'; expect(commit()).toBe(true);
  expect(runtime.verify('d', [observe()], 'DEVICE_READY').ok).toBe(false);
});
test('a reset diagnosis cannot authorize charge without discharged spring evidence', () => {
  const { runtime } = fixture(true);
  expect(runtime.prepareOperatingConditionAction('d', 'BREAKER_CHARGE')).toBeUndefined();
});
test('reset needs new trip evidence and authoritative readiness before DEVICE_READY', () => {
  const { runtime, state, observe, evidenceIds } = fixture(true);
  const commit = runtime.prepareOperatingConditionAction('d', 'BREAKER_RESET')!;
  state.breakers.d.trip_state = 'NOT_TRIPPED'; expect(commit()).toBe(true);
  expect(runtime.verify('d', evidenceIds, 'DEVICE_READY').ok).toBe(false);
  expect(runtime.verify('d', [observe('trip-state')], 'DEVICE_READY').ok).toBe(false);
  state.breakers.d.spring_energy = 'CHARGED'; runtime.refreshFacts();
  expect(runtime.verify('d', [observe('trip-state')], 'DEVICE_READY').ok).toBe(true);
});
