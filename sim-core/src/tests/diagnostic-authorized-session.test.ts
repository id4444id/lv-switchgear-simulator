import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner, TeachingResult } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import type { EvidenceRecord, DiagnosisResult, MaintenanceRequest } from '../types/Diagnostics';

/** Loaded WF1 teaching cabinet, genuine authorized commands only; no private state injection. */
function fixture() {
  const loader = new ConfigLoader('./config-data');
  const bundle = structuredClone(loader.loadBundle('WF1_VIRTUAL_TRUCK'));
  bundle.diagnostics = structuredClone(loader.loadBundle('DX03').diagnostics!);
  // Explicit virtual fixture baseline: shipped profiles have no control-power accessory,
  // so absence of an injected fault alone cannot establish a repaired powered supply.
  const instance = bundle.deviceProfiles!.instances.find(item => item.id === '1AA0')!;
  instance.overrides = { ...instance.overrides, attachments: [{ id: 'controlPower', installed: true, parameters: { powered: true } }] };
  // Precharged mechanism is a legal initial fixture fact, independent of repaired control power.
  bundle.scenario.initState.breakers!['1AA0'].spring_energy = 'CHARGED';
  bundle.scenario.diagnostics = { enabled: true, templateId: 'DX03' };
  bundle.scenario.modeOptions = { demo: true, practice: true, exam: false };
  bundle.diagnostics.catalog.templates.find(t => t.id === 'DX03')!.scenarioId = bundle.scenario.id;
  const device = bundle.fivePrevention!.devices.find(d => d.id === 'cabinet-cart')!;
  expect(device.mainSwitchId).toBe('1AA0');
  expect(bundle.diagnostics.measurement.points.find(p => p.id === '1AA0:control-power')!.targetId).toBe(device.mainSwitchId);
  expect(bundle.diagnostics.catalog.diagnosisRules.find(r => r.id === '1AA0:controlPower')!.targetId).toBe(device.mainSwitchId);
  expect(bundle.diagnostics.catalog.maintenanceDefinitions.find(d => d.id === 'repair-controlPower' && d.targetId === '1AA0')).toBeDefined();
  const scope = bundle.scenario.fivePrevention;
  if (!scope?.enabled) throw new Error('WF1 safety scope required');
  const ticket = bundle.fivePrevention!.tickets.find(t => t.id === scope.ticketId)!;
  ticket.steps.push({ id: 'diagnostic-repair', deviceId: device.id, targetObjectId: '1AA0', allowedActions: ['MAINTENANCE_ACTION'], allowedOperators: ['TRAINEE'], regionIds: device.regionIds });
  const clock = new ManualClock(), runner = new ScenarioRunner({ ...bundle, clock, mode: 'practice' });
  const diagnostic = (input: Parameters<ScenarioRunner['dispatchInput']>[0]) => runner.dispatchInput(input as never, 'TRAINEE') as unknown as TeachingResult;
  const authorize = (id: string) => runner.dispatchInput({ kind: 'COMMAND', action: { type: 'AUTHORIZE_OPERATION', permitId: id, ticketId: ticket.id, stepId: 'diagnostic-repair', deviceId: device.id } }, 'TRAINEE');
  const observe = () => {
    const result = diagnostic({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: '1AA0:control-power', checkItem: 'control-power' } });
    expect(result.success).toBe(true); return (result.data as { evidence: EvidenceRecord }).evidence;
  };
  const diagnose = (): MaintenanceRequest => {
    const evidence = observe();
    const submitted = diagnostic({ kind: 'DIAGNOSTIC', operation: 'SUBMIT', submission: { targetId: '1AA0', causeCategory: 'controlPower', conclusion: 'DEVICE_FAULT', evidenceIds: [evidence.id], counterEvidenceIds: [], missingInformation: [], recommendation: '获准后处置', scope: '控制电源' } });
    expect(submitted.success).toBe(true);
    return { targetId: '1AA0', componentId: 'controlPower', actionId: 'repair-controlPower', diagnosisId: (submitted.data as DiagnosisResult).id, evidenceIds: [evidence.id] };
  };
  const maintain = (request: MaintenanceRequest, commandId: string) => diagnostic({ kind: 'DIAGNOSTIC', operation: 'MAINTAIN', request, commandId });
  const prepare = () => {
    const runtime = { getState: () => runner.getState(), getSafetyFields: (kind: Parameters<ScenarioRunner['getSafetyFields']>[0], id: string) => runner.getSafetyFields(kind, id, 'TRAINEE'), getServiceFields: () => undefined, isCheckValid: () => false, dispatchInput: () => ({}), isComplete: () => runner.isComplete() };
    runner.start();
    // Reuse official WF1 instructions through compartment entry, including every authorization,
    // isolation contact motion, L1/L2/L3 tests, tool postcheck, earthing and door operations.
    for (const step of bundle.scenario.course!.steps.slice(0, 18)) {
      for (const instruction of step.instructions) {
        if (instruction.input) {
          const result = runner.dispatchInput(instruction.input, 'TRAINEE');
          if (!('accepted' in result ? result.accepted : result.success)) throw new Error(JSON.stringify({ step: step.id, input: instruction.input, result }));
        }
        for (let n = 0; n < 2000 && !instruction.until.every(c => conditionSatisfied(c, runtime)); n++) clock.advance(100);
        expect({ instruction: instruction.id, complete: instruction.until.every(c => conditionSatisfied(c, runtime)) }).toEqual({ instruction: instruction.id, complete: true });
      }
    }
    const safety = runner.getState().safety;
    if (!safety?.enabled) throw new Error('Safety must be enabled');
    expect(safety.compartments['compartment-cart'].occupantIds).toContain('trainee');
    expect(safety.isolationDevices['isolation-cart'].position).toBe('OPEN');
    expect(safety.earthingDevices['earthing-cart'].position).toBe('CLOSED');
  };
  const permit = (id: string) => { const safety = runner.getState().safety; if (!safety?.enabled) throw new Error('Missing safety'); return safety.permits[id]; };
  return { runner, clock, ticket, prepare, authorize, observe, diagnose, maintain, diagnostic, permit };
}

test('正式隔离/验电/接地/进入后授权维修消费票据，新证据复核；已消费票不能再次修复', () => {
  const f = fixture();
  try {
    f.prepare();
    expect(f.runner.injectDeviceFault('1AA0', 'controlPower', 'SYSTEM').success).toBe(true);
    const request = f.diagnose();
    expect(f.maintain(request, 'no-maintenance-permit').success).toBe(false);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(true);
    expect(f.authorize('maintenance-once').success).toBe(true);
    const result = f.maintain(request, 'repair-committed');
    expect(result).toMatchObject({ success: true });
    expect(f.permit('maintenance-once').consumedByCommandId).toBe('repair-committed');
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(false);
    expect(f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'VERIFY', targetId: '1AA0', evidenceIds: request.evidenceIds, endpoint: 'DEVICE_READY' }).success).toBe(false);
    const fresh = f.observe();
    expect(fresh.observation.value).toBe('AVAILABLE');
    const verified = f.diagnostic({ kind: 'DIAGNOSTIC', operation: 'VERIFY', targetId: '1AA0', evidenceIds: [fresh.id], endpoint: 'DEVICE_READY' });
    if (!verified.success) throw new Error(JSON.stringify({verified, breaker:f.runner.getState().breakers['1AA0']}));
    expect(verified.success).toBe(true);
    f.runner.injectDeviceFault('1AA0', 'controlPower', 'SYSTEM');
    const second = f.diagnose();
    expect(f.maintain(second, 'reused-maintenance-permit').success).toBe(false);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(true);
    expect(f.permit('maintenance-once').consumedByCommandId).toBe('repair-committed');
  } finally { f.runner.stop(); expect(f.clock.pendingCount()).toBe(0); }
});

test('只有维修票而没有隔离验电进入条件时，拒绝且不消费票', () => {
  const f = fixture();
  try {
    expect(f.runner.dispatchInput({ kind: 'COMMAND', action: { type: 'VERIFY_DEVICE', deviceId: 'cabinet-cart' } }, 'TRAINEE').success).toBe(true);
    expect(f.authorize('premature-permit').success).toBe(true);
    f.runner.injectDeviceFault('1AA0', 'controlPower', 'SYSTEM');
    expect(f.maintain(f.diagnose(), 'premature-repair').success).toBe(false);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(true);
    expect(f.permit('premature-permit').consumedByCommandId).toBeUndefined();
  } finally { f.runner.stop(); }
});

test('正式授权票超过仿真有效期，不能维修且不消费票', () => {
  const f = fixture();
  try {
    f.prepare(); expect(f.authorize('expired-permit').success).toBe(true);
    f.clock.advance(f.ticket.validForMs + 1);
    f.runner.injectDeviceFault('1AA0', 'controlPower', 'SYSTEM');
    const request = f.diagnose();
    expect(f.maintain(request, 'expired-repair').success).toBe(false);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'controlPower')).toBe(true);
    expect(f.permit('expired-permit').consumedByCommandId).toBeUndefined();
  } finally { f.runner.stop(); expect(f.clock.pendingCount()).toBe(0); }
});
