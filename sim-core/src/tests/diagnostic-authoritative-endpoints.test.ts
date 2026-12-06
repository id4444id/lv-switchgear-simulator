import { DeviceDiagnosticRuntime } from '../engine/DeviceDiagnosticRuntime';
import { FaultEngine } from '../engine/FaultEngine';
import { ManualClock } from '../engine/SimulationClock';
import type { GlobalState } from '../types';
import type { DiagnosticConfig } from '../config/diagnosticValidation';
import type { ServiceStatus } from '../engine/ServiceEngine';

function serviceFixture() {
  let status: ServiceStatus = 'PENDING_RECOVERY';
  const clock = new ManualClock(10), faults = new FaultEngine(clock);
  const config = {
    measurement: { points: [{ id: 's:status', targetId: 's', field: 'service-status', checkItems: ['status'], unit: null, sourceId: 'service-engine', capability: 'SUPPORTED', dependencyKeys: [] }] },
    catalog: { diagnosisRules: [{ id: 'pending', targetId: 's', causeCategory: 'serviceRecovery', conclusion: 'NORMAL_INTERLOCK', alternatives: [[{ pointId: 's:status', value: 'PENDING_RECOVERY' }]] }], maintenanceDefinitions: [] }
  } as unknown as DiagnosticConfig;
  const runtime = new DeviceDiagnosticRuntime(faults, {
    getState: () => ({ breakers: {} } as GlobalState), getServiceStatus: () => status,
    getContext: () => ({ simTime: clock.now(), sessionId: 'session', epoch: 1, actorId: 'actor', configDigest: 'config', dependencies: {} }),
    getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: { serviceRestored: true } })
  }, config);
  const observe = () => runtime.observe({ targetId: 's', pointId: 's:status', checkItem: 'status' }).evidence.id;
  const diagnose = (id: string) => runtime.submit({ targetId: 's', causeCategory: 'serviceRecovery', conclusion: 'NORMAL_INTERLOCK', evidenceIds: [id], counterEvidenceIds: [], missingInformation: [], recommendation: 'confirm', scope: 'service' });
  return { runtime, observe, diagnose, setStatus: (value: ServiceStatus) => { status = value; runtime.refreshFacts(); } };
}

test('服务终点必须有受支持判断、真实动作及动作后权威服务证据', () => {
  const f = serviceFixture();
  expect(f.runtime.recordServiceAction('s', 'CONFIRM')).toBe(false);
  const before = f.observe(); expect(f.diagnose(before).status).toBe('SUPPORTED');
  expect(f.runtime.verify('s', [before], 'SERVICE_RESTORED').ok).toBe(false);
  expect(f.runtime.recordServiceAction('s', 'CONFIRM')).toBe(true);
  expect(f.runtime.verify('s', [before], 'SERVICE_RESTORED').ok).toBe(false);
  const pending = f.observe(); expect(f.runtime.verify('s', [pending], 'SERVICE_RESTORED').ok).toBe(false);
  f.setStatus('AVAILABLE');
  expect(f.runtime.verify('s', [pending], 'SERVICE_RESTORED').ok).toBe(false);
  const after = f.observe(); expect(f.runtime.verify('s', [after], 'SERVICE_RESTORED').ok).toBe(true);
  const snapshot = f.runtime.exportState(); f.runtime.restoreState(snapshot);
  expect(f.runtime.exportState()).toEqual(snapshot); expect(f.runtime.getProgress('s').verified).toBe(true);
  f.setStatus('INTERRUPTED'); f.setStatus('AVAILABLE');
  expect(f.runtime.getProgress('s').verified).toBe(false);
  expect(f.runtime.verify('s', [f.observe()], 'SERVICE_RESTORED').ok).toBe(false);
});

test('服务动作快照拒绝无判断引用并原子保留状态', () => {
  const f = serviceFixture(); f.diagnose(f.observe()); f.runtime.recordServiceAction('s', 'RESTART');
  const snapshot = f.runtime.exportState(), corrupt = structuredClone(snapshot);
  corrupt.maintenance.s.diagnosisId = 'diagnosis:999';
  expect(() => f.runtime.restoreState(corrupt)).toThrow('INVALID_DIAGNOSTIC_SNAPSHOT');
  expect(f.runtime.exportState()).toEqual(snapshot);
  f.runtime.restoreState(snapshot); f.setStatus('AVAILABLE');
  expect(f.runtime.verify('s', [f.observe()], 'SERVICE_RESTORED').ok).toBe(true);
});

test('交接消费许可后可验收，隔离变化使交接失效并保留根因', () => {
  const clock = new ManualClock(1), faults = new FaultEngine(clock);
  faults.registerFault({ id: 'persistent', title: 'persistent', symptom: 'trip', target: 'deviceState', targetId: 'd', checks: [], mode: 'persist' });
  faults.inject({ faultId: 'persistent', operator: 'COURSE' }, 1);
  let permit = false, isolated = true;
  const runtime = new DeviceDiagnosticRuntime(faults, {
    getState: () => ({ breakers: { d: { pos: 'TEST', contact: 'OPEN' } } } as unknown as GlobalState),
    getContext: () => ({ simTime: 1, sessionId: 's', epoch: 1, actorId: 'a', configDigest: 'c', dependencies: {} }),
    getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: { isolated, permit, handoffRecorded: false } })
  });
  const observe = () => runtime.observe({ targetId: 'd', pointId: 'd:protection', checkItem: 'protection' }).evidence.id;
  const before = observe(), diagnosis = runtime.submit({ targetId: 'd', causeCategory: 'protection', conclusion: 'HANDOFF', evidenceIds: [before], counterEvidenceIds: [], missingInformation: [], recommendation: 'handoff', scope: 'device' });
  const request = { targetId: 'd', actionId: 'handoff-protection', componentId: 'protection', diagnosisId: diagnosis.id, evidenceIds: [before] };
  expect(runtime.maintain(request).ok).toBe(false); permit = true;
  expect(runtime.maintain(request)).toMatchObject({ ok: true, clearFaultIds: [] });
  permit = false; // The authoritative runner consumes the command's one-use permit after committing.
  runtime.refreshFacts();
  expect(runtime.verify('d', [before], 'SAFE_HANDOFF').ok).toBe(false);
  expect(runtime.verify('d', [observe()], 'SAFE_HANDOFF').ok).toBe(true);
  const snapshot = runtime.exportState(); runtime.restoreState(snapshot); expect(runtime.getProgress('d').verified).toBe(true);
  isolated = false; runtime.refreshFacts(); isolated = true; runtime.refreshFacts();
  expect(runtime.getProgress('d').verified).toBe(false);
  expect(runtime.verify('d', [observe()], 'SAFE_HANDOFF').ok).toBe(false);
  expect(faults.isActive('persistent')).toBe(true);
});

test('服务动作先授权后提交支持零延时恢复，回调只能使用一次', () => {
  const f = serviceFixture();
  expect(f.runtime.prepareServiceAction('s', 'CONFIRM')).toBeUndefined();
  f.diagnose(f.observe());
  const committed = f.runtime.prepareServiceAction('s', 'CONFIRM');
  expect(committed).toBeDefined();
  f.setStatus('AVAILABLE');
  expect(f.runtime.recordServiceAction('s', 'CONFIRM')).toBe(false); // old evidence is stale after the action
  expect(committed!()).toBe(true);
  expect(committed!()).toBe(false);
  expect(f.runtime.verify('s', [f.observe()], 'SERVICE_RESTORED').ok).toBe(true);
});

test('仅准备服务动作未执行提交回调时不能获得终点', () => {
  const f = serviceFixture(); f.diagnose(f.observe());
  expect(f.runtime.prepareServiceAction('s', 'RESTART')).toBeDefined();
  f.setStatus('AVAILABLE');
  expect(f.runtime.verify('s', [f.observe()], 'SERVICE_RESTORED').ok).toBe(false);
});

test('恢复快照使尚未提交的服务授权回调失效', () => {
  const f = serviceFixture(); f.diagnose(f.observe());
  const commit = f.runtime.prepareServiceAction('s', 'CONFIRM')!;
  f.runtime.restoreState(f.runtime.exportState());
  expect(commit()).toBe(false);
  expect(f.runtime.getProgress('s').maintenanceCompleted).toBe(false);
});

test('交接连续性按授权actor隔离，旁观检查不取消交接且不借用他人维修许可', () => {
  const faults = new FaultEngine(new ManualClock(1));
  faults.registerFault({ id: 'persistent', title: 'persistent', symptom: 'trip', target: 'deviceState', targetId: 'd', checks: [], mode: 'persist' });
  faults.inject({ faultId: 'persistent', operator: 'COURSE' }, 1);
  let actorId = 'script', physicallyIsolated = true, scriptRole = 'LEARNER';
  const state = { breakers: { d: { pos: 'TEST', contact: 'OPEN' } } } as unknown as GlobalState;
  const conditionsFor = (actor: string) => ({ role: actor === 'script' ? scriptRole : 'LEARNER', conditions: { permit: actor === 'script', isolated: physicallyIsolated && actor === 'script' } });
  const runtime = new DeviceDiagnosticRuntime(faults, {
    getState: () => state,
    getContext: () => ({ simTime: 1, sessionId: 's', epoch: 1, actorId, configDigest: 'c', dependencies: {} }),
    getMaintenanceConditions: () => conditionsFor(actorId),
    getMaintenanceConditionsForActor: (_id, actor) => conditionsFor(actor),
  });
  const observe = () => runtime.observe({ targetId: 'd', pointId: 'd:protection', checkItem: 'protection' }).evidence.id;
  const before = observe(), diagnosis = runtime.submit({ targetId: 'd', causeCategory: 'protection', conclusion: 'HANDOFF', evidenceIds: [before], counterEvidenceIds: [], missingInformation: [], recommendation: 'handoff', scope: 'device' });
  const request = { targetId: 'd', actionId: 'handoff-protection', componentId: 'protection', diagnosisId: diagnosis.id, evidenceIds: [before] };
  expect(runtime.maintain(request).ok).toBe(true);
  expect(runtime.verify('d', [observe()], 'SAFE_HANDOFF').ok).toBe(true);
  const saved = runtime.exportState();
  expect(saved.maintenance.d.actorId).toBe('script');
  const invalidActor = JSON.parse(JSON.stringify(saved)); invalidActor.maintenance.d.actorId = 42;
  expect(() => runtime.restoreState(invalidActor)).toThrow('INVALID_DIAGNOSTIC_SNAPSHOT');
  expect(runtime.exportState()).toEqual(saved);
  actorId = 'trainee'; observe(); runtime.getView('d');
  expect(runtime.getProgress('d').verified).toBe(true);
  expect(runtime.maintain(request).ok).toBe(false); // Current caller cannot borrow script's permit.
  expect(runtime.getProgress('d').verified).toBe(true);
  const actorless = JSON.parse(JSON.stringify(saved)); delete actorless.maintenance.d.actorId;
  runtime.restoreState(actorless); expect(runtime.getProgress('d').verified).toBe(false);
  runtime.restoreState(saved); expect(runtime.getProgress('d').verified).toBe(true);
  scriptRole = 'UNAUTHORIZED'; runtime.refreshFacts(); scriptRole = 'LEARNER'; runtime.refreshFacts();
  expect(runtime.getProgress('d').verified).toBe(false);
  runtime.restoreState(saved);
  state.breakers.d.contact = 'CLOSED'; physicallyIsolated = false; runtime.refreshFacts();
  expect(runtime.getProgress('d').verified).toBe(false);
  state.breakers.d.contact = 'OPEN'; physicallyIsolated = true; runtime.refreshFacts();
  expect(runtime.getProgress('d').verified).toBe(false);
  expect(faults.isActive('persistent')).toBe(true);
});
