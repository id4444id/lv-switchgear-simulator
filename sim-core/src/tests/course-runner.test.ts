import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import { ConfigLoader } from '../config/ConfigLoader';
import { conditionSatisfied, CourseRunner } from '../engine/CourseRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import type { CourseDefinition } from '../types/CourseStep';

const loader = new ConfigLoader('./config-data');
// D阶段既有五课兼容矩阵；五防新课使用完整loadBundle在独立三模式专项验收。
const ids = ['S1_T1_MAINT_TO_T2', 'S2_T4_MAINT_TO_T3', 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3', 'S4_UTILITY1_LOSS', 'S5_UTILITY2_LOSS'];
const make = (id: string, mode: 'demo' | 'practice' | 'exam' = 'demo') => {
  const clock = new ManualClock();
  const scenario = loader.loadScenario(id);
  const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario, clock, mode, serviceMap: loader.loadServiceMap() });
  return { runner, clock, scenario, course: runner.course! };
};

describe('D-02/D-03 no-page course runtime', () => {
  test.each(ids)('%s automatic course executes canonical inputs and independent checks', id => {
    const { runner, clock, course } = make(id);
    try {
      runner.start(); runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
      for (let n = 0; n < 1000 && !course.getView().complete && !course.getView().failure; n++) clock.advance(500);
      expect(course.getView().failure).toBeUndefined();
      expect(course.getView().complete).toBe(true);
      expect(runner.getAssessmentResult().passed).toBe(true);
    } finally { runner.stop(); }
  });
  test.each(ids.flatMap(id => (['practice','exam'] as const).map(mode => [id, mode] as const)))('%s %s observes the same conditions without performing checks for the learner', (id, mode) => {
    const { runner, clock, course, scenario } = make(id, mode);
    try {
      runner.start();
      expect(runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' }).success).toBe(false);
      expect(course.getView().policy.hints).toBe(mode !== 'exam');
      for (const step of scenario.course!.steps) for (const instruction of step.instructions) {
        if (instruction.input) {
          if (instruction.input.kind === 'START_GENERATOR' && mode === 'exam') clock.advance(60000);
          else {
            const result = runner.dispatchInput(instruction.input, 'TRAINEE');
            expect('accepted' in result ? result.accepted : result.success).toBe(true);
          }
        }
        for (let wait = 0; wait < 1000 && !instruction.until.every(condition => conditionSatisfied(condition, {
          getState: () => runner.getState(), isCheckValid: id => runner.procedure?.isEvidenceValid(id) ?? false,
          getServiceFields: id => { const view = runner.services?.getViews().find(service => service.branchId === id); return view ? { ...view } : undefined; },
          dispatchInput: () => ({}), isComplete: () => runner.isComplete()
        })); wait++) clock.advance(100);
        course.observe();
      }
      expect(course.getView().complete).toBe(true);
      expect(runner.getAssessmentResult().passed).toBe(true);
    } finally { runner.stop(); }
  });

  test('generator wait pauses on simulation clock; mid-instruction restore does not resubmit accepted start', () => {
    const { runner, clock, course } = make('S3_ATS_BACKFEED_BUS3');
    runner.start(); runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
    for (let i = 0; i < 100 && !(course.exportState().submitted && runner.getState().gen.running); i++) clock.advance(500);
    const snapshot = runner.exportSession();
    expect(snapshot.course?.submitted).toBe(true);
    const beforeStarts = runner.getSessionEvents().filter(e => e.origin === 'DERIVED' && e.event.kind === 'COURSE_INPUT' && e.event.input.kind === 'START_GENERATOR').length;
    runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PAUSE' });
    const paused = course.exportState(); clock.advance(100); expect(course.exportState().instructionIndex).toBe(paused.instructionIndex);
    runner.stop();
    const restored = make('S3_ATS_BACKFEED_BUS3');
    try {
      restored.runner.restoreSession(snapshot);
      for (let i = 0; i < 1000 && !restored.course.getView().complete && !restored.course.getView().failure; i++) restored.clock.advance(500);
      expect(restored.course.getView().failure).toBeUndefined();
      expect(restored.course.getView().complete).toBe(true);
      expect(restored.runner.getSessionEvents().filter(e => e.origin === 'DERIVED' && e.event.kind === 'COURSE_INPUT' && e.event.input.kind === 'START_GENERATOR')).toHaveLength(beforeStarts);
    } finally { restored.runner.stop(); }
  });

  test('demo exposes a satisfied step for its minimum window before skipping it', () => {
    const clock = new ManualClock();
    const state: any = { nodes: { BUS1: { energized: true } }, breakers: {}, switches: {}, ats: {}, keys: {}, sources: {}, gen: {} };
    const source = { kind: 'teaching' as const, reference: 'test', note: 'test' };
    const definition: CourseDefinition = { version: 1, id: 'hold', steps: [
      { id: 'satisfied', title: '已满足步骤', hint: '已满足步骤', requiresStepIds: [], source,
        instructions: [{ id: 'satisfied-check', until: [{ target: 'node', id: 'BUS1', expect: { energized: true } }] }] },
      { id: 'next', title: '下一步', hint: '下一步', requiresStepIds: ['satisfied'], source,
        instructions: [{ id: 'next-check', until: [{ target: 'node', id: 'BUS1', expect: { energized: true } }] }] },
    ] };
    const course = new CourseRunner(definition, 'demo', clock, {
      getState: () => state, isCheckValid: () => false, dispatchInput: () => ({}), isComplete: () => false,
    });
    try {
      course.start(); course.play();
      expect(course.getView().stepId).toBe('satisfied');
      clock.advance(250);
      expect(course.getView().stepId).toBe('satisfied');
      clock.advance(250);
      expect(course.getView().stepId).toBe('next');
    } finally { course.destroy(); }
  });

  test('failure stops without advancing, and a declared equivalent state branch needs no log alias guessing', () => {
    const { runner, clock } = make(ids[0], 'practice');
    const definition: CourseDefinition = { version: 1, id: 'branch', steps: [{ id: 'open', title: 'open', hint: 'hint', requiresStepIds: [],
      source: { kind: 'teaching', reference: 'test', note: 'test' },
      instructions: [{ id: 'open-input', input: { kind: 'COMMAND', action: { type: 'BREAKER_OPEN', breakerId: '1AA0' } }, until: [{ target: 'device', id: '1AA0', expect: { contact: 'OPEN' } }] }],
      equivalentCompletion: [[{ target: 'device', id: '1AA0', expect: { contact: 'OPEN' } }]] }] };
    const failed = new CourseRunner(definition, 'demo', clock, { getState: () => runner.getState(), isCheckValid: () => false, isComplete: () => true,
      dispatchInput: () => ({ success: false, error: 'device refused' }) });
    failed.play(); clock.advance(500);
    expect(failed.getView()).toMatchObject({ playing: false, failure: 'device refused', stepId: 'open' });
    const manual = new CourseRunner(definition, 'practice', clock, { getState: () => runner.getState(), isCheckValid: () => false, isComplete: () => true,
      dispatchInput: () => { throw new Error('practice must not submit'); } });
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' }); manual.observe();
    expect(manual.getView().complete).toBe(true);
    failed.destroy(); manual.destroy(); runner.stop();
  });
  test('autoplay controls and derived course inputs replay without double feeding', () => {
    const { runner, course, scenario } = make('S1_T1_MAINT_TO_T2');
    try {
      runner.start(); runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
      for (let i = 0; i < 1000 && !course.getView().complete && !course.getView().failure; i++) runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 500 });
      expect(course.getView().complete).toBe(true);
      const saved = runner.exportSession();
      const replay = new ReplayEngine(bundleProvider({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario, serviceMap: loader.loadServiceMap() }));
      const comparison = replay.compareWithRecordedSession(replayInputFromSnapshot(scenario.id, saved));
      expect(comparison.firstDifference).toBeUndefined();
      expect(comparison.verified).toBe(true);
    } finally { runner.stop(); }
  });

  test('a corrupt course cursor rejects atomically before replacing the live session', () => {
    const { runner } = make(ids[0]);
    try {
      runner.start(); const before = runner.exportSession();
      const broken = structuredClone(before); broken.course!.instructionIndex = 9999;
      expect(() => runner.restoreSession(broken)).toThrow('课程快照');
      expect(runner.exportSession()).toEqual(before);
    } finally { runner.stop(); }
  });

  test('manual demo advance executes the current ticket step and stops before the next one', () => {
    const { runner, clock, course, scenario } = make('S1_T1_MAINT_TO_T2');
    try {
      runner.start(); runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'ADVANCE' });
      clock.advance(10000);
      expect(course.getView().playing).toBe(false);
      expect(course.getView().completedStepIds).toEqual([scenario.course!.steps[0].id]);
      expect(course.getView().stepId).toBe(scenario.course!.steps[1].id);
      expect(runner.procedure?.isEvidenceValid('STEP_ISOLATE_CHECK')).toBe(true);
      expect(runner.getState().breakers['1AA5'].contact).toBe('OPEN');
    } finally { runner.stop(); }
  });

});
