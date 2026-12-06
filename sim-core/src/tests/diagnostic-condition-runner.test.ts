import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner, TeachingResult } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import type { EvidenceRecord } from '../types/Diagnostics';

type Variant = 'LOTO' | 'TEST' | 'VIRTUAL_TEST' | 'DISCONNECTED' | 'CONNECTED';
function fixture(variant: Variant) {
  const bundle = structuredClone(new ConfigLoader('./config-data').loadBundle('DX03'));
  const initial = bundle.scenario.initState.breakers!['1AA0'];
  if (variant === 'LOTO') initial.tag_LOTO = 'ON';
  if (variant === 'TEST' || variant === 'VIRTUAL_TEST') initial.pos = 'TEST';
  if (variant === 'DISCONNECTED') initial.pos = 'DISCONNECTED';
  if (variant === 'VIRTUAL_TEST') {
    // Deliberately virtual capability; this is not a statement about field MT32 hardware.
    const instance = bundle.deviceProfiles!.instances.find(item => item.id === '1AA0')!;
    instance.overrides = { ...instance.overrides, capabilities: { ...instance.overrides?.capabilities, closeAtTest: true } };
  }
  const runner = new ScenarioRunner({ ...bundle, clock: new ManualClock(), mode: 'practice' });
  const dispatch = (input: Parameters<ScenarioRunner['dispatchInput']>[0]) => runner.dispatchInput(input) as TeachingResult;
  const diagnose = () => {
    for (const step of bundle.scenario.course!.steps.slice(0, 2)) for (const instruction of step.instructions) if (instruction.input) expect(dispatch(instruction.input).success).toBe(true);
  };
  const charge = (commandId = 'condition-charge') => dispatch({ kind: 'COMMAND', action: { type: 'BREAKER_CHARGE', breakerId: '1AA0', commandId } });
  const fresh = () => {
    const result = dispatch({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: '1AA0:spring-energy', checkItem: 'spring-energy' } });
    expect(result.success).toBe(true); return (result.data as { evidence: EvidenceRecord }).evidence;
  };
  const verify = () => dispatch({ kind: 'DIAGNOSTIC', operation: 'VERIFY', targetId: '1AA0', evidenceIds: [fresh().id], endpoint: 'DEVICE_READY' });
  runner.start();
  return { runner, dispatch, diagnose, charge, fresh, verify };
}

test.each<Variant>(['LOTO', 'TEST'])('%s permits observed normal diagnosis and actual charge but not DEVICE_READY', variant => {
  const f = fixture(variant);
  try {
    f.diagnose(); expect(f.charge().success).toBe(true);
    expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
    expect(f.runner.exportSession().diagnostic!.maintenance['1AA0']).toMatchObject({ kind: 'CONDITION_CHARGE' });
    expect(f.verify().success).toBe(false);
    expect(f.runner.getDiagnosticView('1AA0')!.progress.verified).toBe(false);
    expect(f.dispatch({ kind: 'COMMAND', action: { type: 'BREAKER_CLOSE', breakerId: '1AA0' } }).success).toBe(false);
    expect(f.runner.isComplete()).toBe(false);
  } finally { f.runner.stop(); }
});

test('explicit virtual closeAtTest permits body closing while TEST primary circuit cannot energize BUS1', () => {
  const f = fixture('VIRTUAL_TEST');
  try {
    f.diagnose(); expect(f.charge().success).toBe(true); expect(f.verify().success).toBe(true);
    expect(f.runner.getPowerFlowView().nodes.get('BUS1')!.energized).toBe(false);
    expect(f.dispatch({ kind: 'COMMAND', action: { type: 'BREAKER_CLOSE', breakerId: '1AA0' } }).success).toBe(true);
    expect(f.runner.getState().breakers['1AA0']).toMatchObject({ pos: 'TEST', contact: 'CLOSED' });
    expect(f.runner.getPowerFlowView().nodes.get('BUS1')!.energized).toBe(false);
  } finally { f.runner.stop(); }
});

test('DISCONNECTED charge rejects and cannot create a condition-restoration record', () => {
  const f = fixture('DISCONNECTED');
  try {
    f.diagnose(); const before = f.runner.exportSession().diagnostic;
    expect(f.charge().success).toBe(false);
    expect(f.runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
    expect(f.runner.exportSession().diagnostic).toEqual(before);
    expect(f.runner.exportSession().diagnostic!.maintenance['1AA0']).toBeUndefined();
    expect(f.verify().success).toBe(false);
  } finally { f.runner.stop(); }
});

test('duplicate charge command ID cannot duplicate condition disposal or execute twice', () => {
  const f = fixture('CONNECTED');
  try {
    f.diagnose(); expect(f.charge('once').success).toBe(true);
    const before = f.runner.exportSession().diagnostic, breaker = f.runner.getState().breakers['1AA0'];
    const repeated = f.charge('once'); expect(repeated.success).toBe(true); expect(repeated.status).toBe('DUPLICATE');
    expect(f.runner.exportSession().diagnostic).toEqual(before); expect(f.runner.getState().breakers['1AA0']).toEqual(breaker);
    expect(f.verify().success).toBe(true);
  } finally { f.runner.stop(); }
});

test('protection fault injected after completed normal charge blocks new readiness and remains active', () => {
  const f = fixture('CONNECTED');
  try {
    f.diagnose(); expect(f.charge().success).toBe(true); expect(f.verify().success).toBe(true);
    expect(f.runner.injectDeviceFault('1AA0', 'protection', 'SYSTEM').success).toBe(true);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'deviceState')).toBe(true);
    expect(f.verify().success).toBe(false);
    expect(f.runner.getDiagnosticView('1AA0')!.progress.verified).toBe(false);
    expect(f.runner.faults!.hasActiveTarget('1AA0', 'deviceState')).toBe(true);
    expect(f.runner.exportSession().diagnostic!.maintenance['1AA0']).toMatchObject({ kind: 'CONDITION_CHARGE' });
  } finally { f.runner.stop(); }
});
