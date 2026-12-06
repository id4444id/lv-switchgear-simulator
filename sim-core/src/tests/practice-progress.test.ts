import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';

const loader = new ConfigLoader('./config-data');

test('practice progress follows canonical conditions and waits for the independent check', () => {
  const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S2_T4_MAINT_TO_T3'), clock: new ManualClock(), mode: 'practice' });
  try {
    runner.start();
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '4AA0' });
    expect(runner.getCourseView()?.stepIndex).toBe(0);
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '4AA0' });
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '4AA0' });
    const checkStep = runner.getCourseView()?.stepId;
    expect(checkStep).toBe(runner.getScenarioInfo().id + ':phase:02');
    expect(runner.procedure?.isEvidenceValid('ISO_4AA0')).toBe(false);
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' });
    expect(runner.getCourseView()?.stepId).toBe(checkStep);
    runner.submitCheck('ISO_4AA0');
    expect(runner.getCourseView()?.stepId).not.toBe(checkStep);
  } finally { runner.stop(); }
});
