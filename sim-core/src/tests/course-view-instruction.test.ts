import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';

const loader = new ConfigLoader('./config-data');

test.each(['practice', 'exam'] as const)('%s current instruction follows actual learner commits through independent check without changing step actionHint', mode => {
  const bundle = loader.loadBundle('S1_T1_MAINT_TO_T2');
  const runner = new ScenarioRunner({ ...bundle, clock: new ManualClock(), mode });
  try {
    runner.start();
    const step = bundle.scenario.course!.steps[0];
    const course = runner.course!;
    expect(course.getView().stepId).toBe(step.id);
    expect(course.getView().instructionId).toBe(mode === 'exam' ? undefined : step.instructions[0].id);
    expect(course.getView().instructionKind).toBe(mode === 'exam' ? undefined : 'COMMAND');
    expect(course.getView().awaitingCondition).toBe(mode === 'exam' ? undefined : false);
    for (const instruction of step.instructions.slice(0, -1)) {
      const result = runner.dispatchInput(instruction.input!, 'TRAINEE');
      expect('accepted' in result ? result.accepted : result.success).toBe(true);
    }
    const stateBeforeView = course.exportState();
    const checkView = course.getView();
    expect(checkView.stepId).toBe(step.id);
    expect(checkView.instructionId).toBe(mode === 'exam' ? undefined : step.instructions[step.instructions.length - 1].id);
    expect(checkView.instructionKind).toBe(mode === 'exam' ? undefined : 'SUBMIT_CHECK');
    expect(checkView.awaitingCondition).toBe(mode === 'exam' ? undefined : false);
    expect(checkView.actionHint).toBe(mode === 'exam' ? undefined : step.actionHint);
    expect(course.exportState()).toEqual(stateBeforeView);
    expect(runner.procedure!.isEvidenceValid('STEP_ISOLATE_CHECK')).toBe(false);
    const submitted = runner.dispatchInput(step.instructions[step.instructions.length - 1].input!, 'TRAINEE');
    expect('accepted' in submitted ? submitted.accepted : submitted.success).toBe(true);
    expect(course.getView().stepId).not.toBe(step.id);
    if (mode === 'exam') {
      expect(course.getView().instructionId).toBeUndefined();
      expect(course.getView().instructionKind).toBeUndefined();
      expect(course.getView().awaitingCondition).toBeUndefined();
    }
  } finally { runner.stop(); }
});

test('demo reports submitted generator instruction as awaiting actual readiness without advancing it through getView', () => {
  const bundle = loader.loadBundle('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
  const clock = new ManualClock();
  const runner = new ScenarioRunner({ ...bundle, clock, mode: 'demo' });
  try {
    runner.start();
    runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
    for (let n = 0; n < 100 && !(runner.course!.exportState().submitted && runner.getState().gen.running); n++) clock.advance(500);
    const course = runner.course!;
    expect(course.exportState().submitted).toBe(true);
    expect(runner.getState().gen.ready).toBe(false);
    const before = course.exportState();
    expect(course.getView()).toMatchObject({ instructionKind: 'START_GENERATOR', awaitingCondition: true });
    expect(course.getView().instructionId).toBe(bundle.scenario.course!.steps.find(step => step.id === before.stepId)!.instructions[before.instructionIndex].id);
    expect(course.exportState()).toEqual(before);
  } finally { runner.stop(); }
});
