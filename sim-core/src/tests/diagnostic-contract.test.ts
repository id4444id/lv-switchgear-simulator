import { MeasurementEngine } from '../engine/MeasurementEngine';
import { DiagnosticEngine } from '../engine/DiagnosticEngine';
import { MaintenanceEngine } from '../engine/MaintenanceEngine';
import type { DiagnosticContext, MeasurementPointDefinition, ObservationSample, DiagnosisSubmission, MaintenanceContext, MaintenanceDefinition } from '../types/Diagnostics';
const context: DiagnosticContext = { sessionId: 's', epoch: 1, simTime: 100, actorId: 'a', configDigest: 'c', dependencies: { control: 1, unrelated: 1 } };
const point: MeasurementPointDefinition = { id: 'p', targetId: 'd', checkItems: ['check'], unit: null, sourceId: 'teaching', capability: 'SUPPORTED', dependencyKeys: ['control'] };
const request = { targetId: 'd', pointId: 'p', checkItem: 'check' };
const sample: ObservationSample = { value: 'ABSENT', unit: null, quality: 'VALID', sourceId: 'teaching', message: '控制电源无输出' };
const submission: DiagnosisSubmission = { targetId: 'd', causeCategory: 'CONTROL', conclusion: 'DEVICE_FAULT', evidenceIds: [], counterEvidenceIds: [], missingInformation: [], recommendation: '维修', scope: 'control' };
function fixture() {
  const measurements = new MeasurementEngine([point], () => sample);
  const diagnostic = new DiagnosticEngine([{ id: 'rule', targetId: 'd', causeCategory: 'CONTROL', conclusion: 'DEVICE_FAULT', alternatives: [[{ pointId: 'p', value: 'ABSENT' }]] }]);
  const evidence = diagnostic.recordObservation(measurements.observe(request, context));
  const diagnosis = diagnostic.submit({ ...submission, evidenceIds: [evidence.id] }, context);
  return { measurements, diagnostic, evidence, diagnosis };
}
test('正常对象也可观察，未知检查绝不默认正常', () => {
  const engine = new MeasurementEngine([point], () => ({ ...sample, value: 'PRESENT' }));
  expect(engine.observe(request, context).value).toBe('PRESENT');
  expect(engine.observe({ ...request, checkItem: 'invented' }, context)).toMatchObject({ capability: 'UNSUPPORTED', quality: 'UNKNOWN', value: null });
  expect(engine.observe({ ...request, toolId: 'invented-tool' }, context)).toMatchObject({ capability: 'UNSUPPORTED', quality: 'UNKNOWN', value: null });
  expect(() => engine.observe({ ...request, pointId: '' }, context)).toThrow('INCOMPLETE');
  expect(() => engine.observe({ ...request, faultId: 'hidden' } as typeof request, context)).toThrow('HIDDEN');
});
test('拒绝非法量纲、非有限数和未知质量', () => {
  for (const invalid of [{ ...sample, value: 5 }, { ...sample, value: Infinity }, { ...sample, quality: 'invented' }, { ...sample, quality: 'UNKNOWN' }]) {
    expect(() => new MeasurementEngine([point], () => invalid as ObservationSample).observe(request, context)).toThrow();
  }
});
test('证据不受外部修改影响，相关状态与回滚分支失效，无关状态不失效', () => {
  const { diagnostic, evidence } = fixture(); evidence.observation.value = 'FORGED';
  expect(diagnostic.getEvidence()[0].observation.value).toBe('ABSENT');
  expect(diagnostic.resolveEvidence([evidence.id], { ...context, dependencies: { ...context.dependencies, unrelated: 2 } })).not.toBeNull();
  expect(diagnostic.resolveEvidence([evidence.id], { ...context, dependencies: { control: 2 } })).toBeNull();
  expect(diagnostic.resolveEvidence([evidence.id], { ...context, epoch: 2 })).toBeNull();
});
test('历史异常保留但不可充作当前维修依据，错误归因不能靠点遍检查通过', () => {
  const { diagnostic, measurements, evidence } = fixture();
  const historical = diagnostic.recordObservation(measurements.observe(request, context), 'HISTORICAL');
  expect(diagnostic.resolveEvidence([historical.id], { ...context, dependencies: { control: 2 } }, false)).not.toBeNull();
  expect(diagnostic.resolveEvidence([historical.id], context)).toBeNull();
  expect(diagnostic.submit({ ...submission, causeCategory: 'WRONG', evidenceIds: [evidence.id] }, context).status).toBe('INSUFFICIENT');
});
test('维修只影响指定部件，撤销许可原子拒绝，复位不修根因', () => {
  const { diagnostic, diagnosis, evidence } = fixture();
  const definition: MaintenanceDefinition = { id: 'repair', targetId: 'd', componentId: 'control', kind: 'REPAIR', roles: ['LEARNER'], requiredConditions: ['permit', 'isolated'], faultKinds: ['CONTROL_LOSS'], requiredPointIds: ['p'] };
  const engine = new MaintenanceEngine([definition, { ...definition, id: 'reset', kind: 'RESET' }], diagnostic);
  const maintenanceContext: MaintenanceContext = { ...context, role: 'LEARNER', conditions: { permit: true, isolated: true }, activeFaults: [{ id: 'f1', targetId: 'd', componentId: 'control', kind: 'CONTROL_LOSS' }, { id: 'f2', targetId: 'd', componentId: 'motor', kind: 'CONTROL_LOSS' }] };
  const req = { actionId: 'repair', targetId: 'd', componentId: 'control', diagnosisId: diagnosis.id, evidenceIds: [evidence.id] };
  expect(engine.plan(req, maintenanceContext).clearFaultIds).toEqual(['f1']);
  expect(engine.plan(req, { ...maintenanceContext, conditions: { permit: false, isolated: true } })).toMatchObject({ ok: false, clearFaultIds: [] });
  expect(engine.plan({ ...req, actionId: 'reset' }, maintenanceContext).clearFaultIds).toEqual([]);
  expect(maintenanceContext.activeFaults).toHaveLength(2);
});
test('处置验收必须有处置后新证据和终态，快照可恢复确定序列', () => {
  const { diagnostic, evidence, measurements } = fixture();
  expect(diagnostic.verify([evidence.id], 100, context, 'SERVICE_RESTORED', true).ok).toBe(false);
  const later = { ...context, simTime: 101 };
  const fresh = diagnostic.recordObservation(measurements.observe(request, later));
  expect(diagnostic.verify([fresh.id], 100, later, 'SERVICE_RESTORED', false).ok).toBe(false);
  expect(diagnostic.verify([fresh.id], 100, later, 'SERVICE_RESTORED', true).ok).toBe(true);
  const state = diagnostic.exportState(); const restored = new DiagnosticEngine(); restored.restoreState(state);
  expect(restored.exportState()).toEqual(state);
});
