import { DeviceDiagnosticRuntime } from '../engine/DeviceDiagnosticRuntime';
import { FaultEngine } from '../engine/FaultEngine';
import { ManualClock } from '../engine/SimulationClock';
import type { GlobalState } from '../types';
test('设备适配器完成证据→判断→指定维修→新证据验证，保护持续故障保留', () => {
  const clock = new ManualClock(100), faults = new FaultEngine(clock);
  faults.registerFault({ id: 'control', title: 'control', symptom: '不可用', target: 'controlPower', targetId: 'd', checks: [], mode: 'persist' });
  faults.registerFault({ id: 'motor', title: 'motor', symptom: '不可用', target: 'chargeMotor', targetId: 'd', checks: [], mode: 'persist' });
  faults.inject({ faultId: 'control', operator: 'COURSE' }, 1); faults.inject({ faultId: 'motor', operator: 'COURSE' }, 1);
  const state = { breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN', spring_energy: 'CHARGED', trip_state: 'NOT_TRIPPED', protection_indication: 'NORMAL' } } } as unknown as GlobalState;
  let permit = true;
  const runtime = new DeviceDiagnosticRuntime(faults, { getState: () => state, getContext: () => ({ sessionId: 's', epoch: 1, simTime: clock.now(), actorId: 'a', configDigest: 'c', dependencies: {} }), getControlPower: () => true, getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: { permit, isolated: true, access: true } }), clearFault: id => { faults.clearFault(id, 'COURSE'); } });
  const request = { targetId: 'd', pointId: 'd:control-power', checkItem: 'control-power' };
  const observation = runtime.observe(request);
  const diagnosis = runtime.submit({ targetId: 'd', causeCategory: 'controlPower', conclusion: 'DEVICE_FAULT', evidenceIds: [observation.evidence.id], counterEvidenceIds: [], scope: 'control', missingInformation: [], recommendation: 'repair' });
  const repair = { targetId: 'd', actionId: 'repair-controlPower', componentId: 'controlPower', diagnosisId: diagnosis.id, evidenceIds: [observation.evidence.id] };
  permit = false; expect(runtime.maintain(repair).ok).toBe(false); expect(faults.isActive('control')).toBe(true);
  permit = true; expect(runtime.maintain(repair).ok).toBe(true); expect(faults.isActive('control')).toBe(false); expect(faults.isActive('motor')).toBe(true);
  const fresh = runtime.observe(request);
  expect(fresh.observation.value).toBe('AVAILABLE');
  expect(runtime.verify('d', [fresh.evidence.id], 'DEVICE_READY').ok).toBe(false);
  const snapshot = runtime.exportState(); runtime.restoreState(snapshot); expect(runtime.exportState()).toEqual(snapshot);
  expect(runtime.observe({ targetId: 'd', pointId: 'd:made-up', checkItem: 'made-up' }).observation.quality).toBe('UNKNOWN');
});
test('保护持续条件仅允许安全交接，交接不清根因', () => {
  const clock = new ManualClock(1), faults = new FaultEngine(clock);
  faults.registerFault({ id: 'persistent', title: 'persistent', symptom: '保护动作', target: 'deviceState', targetId: 'd', checks: [], mode: 'persist' }); faults.inject({ faultId: 'persistent', operator: 'COURSE' }, 1);
  const state = { breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN' } } } as unknown as GlobalState;
  const runtime = new DeviceDiagnosticRuntime(faults, { getState: () => state, getContext: () => ({ sessionId: 's', epoch: 1, simTime: clock.now(), actorId: 'a', configDigest: 'c', dependencies: {} }), getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: { isolated: true, permit: true, handoffRecorded: true } }) });
  const req = { targetId: 'd', pointId: 'd:protection', checkItem: 'protection' };
  const evidence = runtime.observe(req).evidence;
  const diagnosis = runtime.submit({ targetId: 'd', causeCategory: 'protection', conclusion: 'HANDOFF', evidenceIds: [evidence.id], counterEvidenceIds: [], scope: 'protection', missingInformation: ['专业检验'], recommendation: 'handoff' });
  expect(runtime.maintain({ targetId: 'd', componentId: 'protection', actionId: 'handoff-protection', diagnosisId: diagnosis.id, evidenceIds: [evidence.id] })).toMatchObject({ ok: true, clearFaultIds: [] });
  const fresh = runtime.observe(req).evidence;
  expect(runtime.verify('d', [fresh.id], 'SAFE_HANDOFF').ok).toBe(true);
  expect(faults.isActive('persistent')).toBe(true);
});
test('设备状态A到B再到A不能恢复先前当前证据有效性', () => {
  const state = { breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN' } } } as unknown as GlobalState;
  const runtime = new DeviceDiagnosticRuntime(new FaultEngine(new ManualClock()), { getState: () => state, getContext: () => ({ simTime: 1, sessionId: 's', epoch: 1, actorId: 'a', configDigest: 'c', dependencies: {} }), getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: {} }) });
  const first = runtime.observe({ targetId: 'd', pointId: 'd:position', checkItem: 'position' });
  state.breakers.d.contact = 'CLOSED'; runtime.refreshFacts(); state.breakers.d.contact = 'OPEN'; runtime.refreshFacts();
  const second = runtime.observe({ targetId: 'd', pointId: 'd:position', checkItem: 'position' });
  expect(second.observation.dependencies['device:d']).toBeGreaterThan(first.observation.dependencies['device:d']);
});

test('配置可改测点、检查项及动作ID，按field读取且不凭无注入故障证明电机健康', () => {
  const fs = require('fs'), path = require('path');
  const read = (name: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../config-data', name), 'utf8'));
  const config = { catalog: read('diagnostic-catalog.json'), evidence: read('diagnostic-evidence.json'), measurement: read('measurement-points.json') };
  const state = { breakers: { '1AA0': { id: '1AA0', pos: 'CONNECTED', contact: 'OPEN', spring_energy: 'CHARGED', protection_indication: 'NORMAL', trip_state: 'NOT_TRIPPED' } } } as unknown as GlobalState;
  const point = config.measurement.points.find((p: any) => p.id === '1AA0:control-power'); point.id = 'arbitrary'; point.checkItems = ['custom-check'];
  config.catalog.diagnosisRules.find((r: any) => r.id === '1AA0:controlPower').alternatives[0][0].pointId = 'arbitrary';
  const action = config.catalog.maintenanceDefinitions.find((r: any) => r.targetId === '1AA0' && r.componentId === 'controlPower'); action.id = 'custom-action'; action.requiredPointIds = ['arbitrary'];
  const faults = new FaultEngine(new ManualClock());
  faults.registerFault({ id: 'custom-fault', title: 'control', symptom: 'unavailable', target: 'controlPower', targetId: '1AA0', checks: [], mode: 'persist' });
  const runtime = new DeviceDiagnosticRuntime(faults, { getState: () => state, getContext: () => ({ simTime: 1, sessionId: 's', epoch: 1, actorId: 'a', configDigest: 'c', dependencies: {} }), getControlPower: () => true, getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: { permit: true, isolated: true, access: true } }), clearFault: id => { faults.clearFault(id, 'COURSE'); } }, config);
  point.field = 'contact'; // Mutating caller configuration must not rewrite the runtime measurement contract.
  expect(runtime.observe({ targetId: '1AA0', pointId: 'arbitrary', checkItem: 'custom-check' }).observation).toMatchObject({ value: 'AVAILABLE', sourceId: 'teaching-topology' });
  expect(runtime.observe({ targetId: '1AA0', pointId: '1AA0:observe-contact', checkItem: 'observe-contact', toolId: 'visual' }).observation.value).toBe('OPEN');
  expect(runtime.observe({ targetId: '1AA0', pointId: '1AA0:charge-motor', checkItem: 'charge-motor' }).observation.quality).toBe('UNKNOWN');
  faults.inject({ faultId: 'custom-fault', operator: 'COURSE' }, 1);
  const evidence = runtime.observe({ targetId: '1AA0', pointId: 'arbitrary', checkItem: 'custom-check' }).evidence;
  const diagnosis = runtime.submit({ targetId: '1AA0', causeCategory: 'controlPower', conclusion: 'DEVICE_FAULT', evidenceIds: [evidence.id], counterEvidenceIds: [], scope: 'control', missingInformation: [], recommendation: 'repair' });
  expect(runtime.maintain({ targetId: '1AA0', actionId: 'custom-action', componentId: 'controlPower', diagnosisId: diagnosis.id, evidenceIds: [evidence.id] }).ok).toBe(true);
  expect(faults.isActive('custom-fault')).toBe(false);
  const verifiedEvidence = runtime.observe({ targetId: '1AA0', pointId: 'arbitrary', checkItem: 'custom-check' }).evidence;
  expect(runtime.verify('1AA0', [verifiedEvidence.id], 'DEVICE_READY').ok).toBe(true);
  expect(runtime.getProgress('1AA0').verified).toBe(true);
  faults.inject({ faultId: 'custom-fault', operator: 'COURSE' }, 1);
  expect(runtime.getProgress('1AA0').verified).toBe(false);

  (state.breakers['1AA0'] as any).protection_indication = 'invented';
  expect(runtime.observe({ targetId: '1AA0', pointId: '1AA0:protection', checkItem: 'protection' }).observation.quality).toBe('UNKNOWN');
});

test('验证进度实时失效、保存恢复且拒绝伪造引用并保持原子恢复', () => {
  const clock = new ManualClock(1), faults = new FaultEngine(clock);
  faults.registerFault({ id: 'persistent', title: 'p', symptom: 'p', target: 'deviceState', targetId: 'd', checks: [], mode: 'persist' });
  faults.inject({ faultId: 'persistent', operator: 'COURSE' }, 1);
  const state = { breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN' } } } as unknown as GlobalState;
  let isolated = true;
  const runtime = new DeviceDiagnosticRuntime(faults, { getState: () => state, getContext: () => ({ simTime: clock.now(), sessionId: 's', epoch: 1, actorId: 'a', configDigest: 'c', dependencies: {} }), getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: { isolated, permit: true, handoffRecorded: true } }) });
  const req = { targetId: 'd', pointId: 'd:protection', checkItem: 'protection' };
  const first = runtime.observe(req).evidence;
  const diagnosis = runtime.submit({ targetId: 'd', causeCategory: 'protection', conclusion: 'HANDOFF', evidenceIds: [first.id], counterEvidenceIds: [], scope: 'p', missingInformation: [], recommendation: 'handoff' });
  runtime.maintain({ targetId: 'd', actionId: 'handoff-protection', componentId: 'protection', diagnosisId: diagnosis.id, evidenceIds: [first.id] });
  expect(runtime.getProgress('d')).toMatchObject({ maintenanceCompleted: true, supportedDiagnosis: true, verified: false });
  const fresh = runtime.observe(req).evidence;
  expect(runtime.verify('d', [fresh.id], 'SAFE_HANDOFF').ok).toBe(true);
  const saved = runtime.exportState();
  runtime.restoreState(saved);
  expect(runtime.getProgress('d')).toMatchObject({ verified: true, endpoint: 'SAFE_HANDOFF' });
  isolated = false;
  expect(runtime.getProgress('d').verified).toBe(false);
  expect(runtime.verify('d', [fresh.id], 'SAFE_HANDOFF').ok).toBe(false);
  expect(runtime.exportState().verifications).toEqual(saved.verifications);
  isolated = true;
  // Restoring isolation cannot revive a completed handoff after its safety state changed.
  expect(runtime.getProgress('d').verified).toBe(false);
  state.breakers.d.contact = 'CLOSED'; runtime.refreshFacts();
  expect(runtime.getProgress('d')).toMatchObject({ verified: false, validEvidenceCount: 0 });
  runtime.restoreState(saved);
  const before = runtime.exportState();
  for (const mutate of [
    (s: any) => { s.verifications.d.evidenceIds = ['evidence:999']; },
    (s: any) => { s.verifications.d.evidenceIds = [first.id]; },
    (s: any) => { s.verifications.d.verifiedAt = 0; },
    (s: any) => { s.verifications.other = s.verifications.d; delete s.verifications.d; },
    (s: any) => { s.verifications.d.endpoint = 'invented'; }
  ]) {
    const forged = JSON.parse(JSON.stringify(before)); mutate(forged);
    expect(() => runtime.restoreState(forged)).toThrow(/INVALID_DIAGNOSTIC_SNAPSHOT/);
    expect(runtime.exportState()).toEqual(before);
  }
  const legacy = JSON.parse(JSON.stringify(saved)); delete legacy.verifications;
  runtime.restoreState(legacy);
  expect(runtime.getProgress('d').verified).toBe(false);
});

test('公开视图只返回已取得证据及自提交判断的深拷贝，实时标记过期与分支变化', () => {
  const clock = new ManualClock(1), faults = new FaultEngine(clock);
  faults.registerFault({ id: 'hidden-fault', title: 'hidden', symptom: 'hidden', target: 'controlPower', targetId: 'd', checks: [], mode: 'persist' });
  const state = { breakers: { d: { id: 'd', pos: 'TEST', contact: 'OPEN' }, other: { id: 'other', pos: 'TEST', contact: 'OPEN' } } } as unknown as GlobalState;
  let epoch = 1;
  const config = { catalog: { version: 1 as const, templates: [], diagnosisRules: [], maintenanceDefinitions: [] }, evidence: { version: 1 as const, sources: [] }, measurement: { version: 1 as const, points: ['d','other'].map(targetId => ({ id: `${targetId}:point`, targetId, checkItems: ['position'], field: 'pos' as const, unit: null, sourceId: 'visible-source', capability: 'SUPPORTED' as const, dependencyKeys: [`device:${targetId}`], validityMs: 5 })) } };
  const runtime = new DeviceDiagnosticRuntime(faults, { getState: () => state, getContext: () => ({ simTime: clock.now(), sessionId: 's', epoch, actorId: 'a', configDigest: 'c', dependencies: {} }), getMaintenanceConditions: () => ({ role: 'LEARNER', conditions: {} }) }, config);
  expect(runtime.getView('d')).toMatchObject({ evidence: [], diagnoses: [] });
  const evidence = runtime.observe({ targetId: 'd', pointId: 'd:point', checkItem: 'position' }).evidence;
  runtime.observe({ targetId: 'other', pointId: 'other:point', checkItem: 'position' });
  runtime.submit({ targetId: 'd', causeCategory: 'unknown', conclusion: 'INSUFFICIENT_EVIDENCE', evidenceIds: [evidence.id], counterEvidenceIds: [], missingInformation: [], recommendation: 'inspect', scope: 'device' });
  const view = runtime.getView('d');
  expect(view.evidence).toHaveLength(1); expect(view.diagnoses).toHaveLength(1);
  expect(view.evidence[0].usable).toBe(true);
  expect(JSON.stringify(view)).not.toContain('hidden-fault');
  view.evidence[0].observation.value = 'tampered'; view.evidence[0].observation.dependencies['device:d'] = 999;
  view.diagnoses[0].submission.evidenceIds.push('fake'); view.progress.verified = true;
  expect(runtime.getView('d').evidence[0]).toMatchObject({ usable: true, observation: { value: 'TEST' } });
  expect(runtime.getView('d').diagnoses[0].submission.evidenceIds).toEqual([evidence.id]);
  epoch = 2; expect(runtime.getView('d').evidence[0].usable).toBe(false);
  epoch = 1; clock.advance(5);
  expect(runtime.getView('d').evidence[0].usable).toBe(false);
  expect(runtime.getView('d').progress.validEvidenceCount).toBe(0);
});
