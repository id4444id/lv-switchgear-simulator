import { AssessmentEngine } from '../engine/AssessmentEngine';
import { ReplayEngine } from '../engine/ReplayEngine';
import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';

const violation = (eventId: string, penalty = 10) => ({ eventId, type: 'VIOLATION' as const, refId: 'R', penalty, timestamp: 0 });

describe('assessment persistence regression', () => {
  test('restore replaces deduction trail and preserves default-category cap', () => {
    const policy = { categoryPenaltyCaps: { interlock: 15 } };
    const original = new AssessmentEngine(policy);
    original.submit(violation('one'));
    const restored = new AssessmentEngine(policy);
    restored.submit(violation('stale'));
    restored.restoreState(original.exportState());
    expect(restored.result(true)).toEqual(original.result(true));
    restored.submit(violation('two'));
    expect(restored.result(true).score).toBe(85);
    expect(restored.result(true).penaltyTrail.map(e => e.eventId)).toEqual(['one', 'two']);
    expect(restored.submit(violation('one'))).toBe(false);
  });
  test.each([-1, NaN, Infinity])('rejects invalid penalty %s without consuming its event id', penalty => {
    const engine = new AssessmentEngine();
    expect(() => engine.submit(violation('one', penalty))).toThrow();
    expect(engine.submit(violation('one'))).toBe(true);
    expect(engine.result(true).score).toBe(90);
  });
});

describe('replay lifecycle regression', () => {
  const loader = new ConfigLoader('./config-data');
  const scenarioId = 'S1_T1_MAINT_TO_T2';
  const version = () => new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario(scenarioId), clock: new ManualClock(), deviceProfiles: loader.loadDeviceProfiles(loader.loadTopology()) ?? undefined, serviceMap: loader.loadServiceMap() ?? undefined }).getScenarioInfo().configVersion;
  afterEach(() => jest.restoreAllMocks());
  test('rejects a mismatched version instead of claiming deterministic success', () => {
    const result = new ReplayEngine(loader).verifyDeterminism({ scenarioId, configVersion: 'wrong', steps: [] });
    expect(result.deterministic).toBe(false);
    expect(result.first?.failureReason).toContain('配置版本不匹配');
  });
  test('starts scenario events and advances delayed events with the manual clock', () => {
    const scenario = structuredClone(loader.loadScenario(scenarioId));
    scenario.parameters.outageDelay = 100;
    scenario.events = [{ id: 'outage', type: 'SOURCE_CHANGE', afterParam: 'outageDelay', payload: { utilityA_ok: false } }];
    jest.spyOn(loader, 'loadScenario').mockReturnValue(scenario);
    const engine = new ReplayEngine(loader);
    const input = { scenarioId, configVersion: version(), steps: [] };
    expect(engine.replay(input).finalState?.busSources.BUS1).toBe('T1');
    const result = engine.verifyDeterminism({ ...input, steps: [{ advanceMs: 100 }] });
    expect(result.deterministic).toBe(true);
    expect(result.first?.finalState?.busSources.BUS1).toBeUndefined();
  });
  test('summary includes service, fault, objective and procedure state and all exits stop the runner', () => {
    const stop = jest.spyOn(ScenarioRunner.prototype, 'stop');
    const engine = new ReplayEngine(loader);
    const input = { scenarioId, configVersion: version(), steps: [] };
    const summary = engine.replay(input);
    expect(summary.ok).toBe(true);
    expect(summary.finalState?.services.length).toBeGreaterThan(0);
    expect(summary.finalState?.faults).toEqual([]);
    expect(summary.finalState?.objectives.length).toBeGreaterThan(0);
    expect(summary.finalState?.procedure.length).toBeGreaterThan(0);
    expect(stop).toHaveBeenCalledTimes(1);
    engine.replay({ ...input, steps: [{ advanceMs: -1 }] });
    engine.replay({ ...input, configVersion: 'wrong' });
    expect(stop).toHaveBeenCalledTimes(3);
  });
  test.each([-1, NaN, Infinity])('rejects invalid time %s at its input position', advanceMs => {
    const result = new ReplayEngine(loader).replay({ scenarioId, configVersion: version(), steps: [{}, { advanceMs }] });
    expect(result.ok).toBe(false);
    expect(result.failureAtStep).toBe(1);
  });
});


test('D-05 high score cannot replace required checks, and system errors never deduct or create critical hits', () => {
  const engine = new AssessmentEngine({ startScore: 100, passScore: 60, criticalRuleIds: ['CRITICAL'], requiredCheckIds: ['CHECK'], requiredObjectiveIds: ['OBJECTIVE'] });
  engine.submit({ eventId: 'system', type: 'VIOLATION', category: 'system', outcome: 'ERROR', refId: 'CRITICAL', penalty: 100, timestamp: 0 });
  expect(engine.result(true).score).toBe(100);
  expect(engine.result(true).passed).toBe(false);
  expect(engine.result(true).missingCheckIds).toEqual(['CHECK']);
  expect(engine.result(true, { validCheckIds: ['CHECK'], passedObjectiveIds: ['OBJECTIVE'] }).passed).toBe(true);
  engine.submit({ eventId: 'learner', type: 'VIOLATION', category: 'interlock', refId: 'CRITICAL', penalty: 1, timestamp: 1 });
  const saved = engine.exportState(); const restored = new AssessmentEngine({ criticalRuleIds: ['CRITICAL'] }); restored.restoreState(saved);
  expect(restored.submit({ eventId: 'learner', type: 'VIOLATION', category: 'interlock', refId: 'CRITICAL', penalty: 1, timestamp: 1 })).toBe(false);
  expect(restored.result(true).score).toBe(99); expect(restored.result(true).passed).toBe(false);
});
