/** S3-B：油机启动失败时不得把 3AA8/ATS 输出当作已恢复。 */
import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';

describe('S3-B 油机启动失败', () => {
  const loader = new ConfigLoader('./config-data');
  test('失败策略让油机进入 FAILED，且 BUS3 不因未投 3AA8 而带电', () => {
    const scenario = loader.loadScenario('S3B_GENERATOR_FAIL');
    const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario, clock: new ManualClock() });
    runner.start();
    expect(scenario.generatorPolicy?.failStartAttempts).toBeGreaterThan(0);
    const result = runner.startGenerator();
    expect(result.success).toBe(true);
    expect(runner.getState().gen).toMatchObject({ running: false, ready: false, phase: 'FAILED' });
    expect(runner.getState().nodes.BUS3.energized).toBe(false);
    expect(runner.getState().breakers['3AA8'].contact).toBe('OPEN');
    runner.stop();
  });
});
