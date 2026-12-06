import { ConfigLoader } from '../../config/ConfigLoader';
import { ScenarioRunner } from '../../engine/ScenarioRunner';
import { ManualClock } from '../../engine/SimulationClock';
import { safetyFixture } from './fivePrevention';
export function timedSafetyFixture() {
  const f = safetyFixture(), loader = new ConfigLoader('./config-data'), scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
  scenario.fivePrevention = f.scope; scenario.events = []; scenario.course = undefined; scenario.procedure = undefined; scenario.scoring.requiredCheckIds = [];
  scenario.scriptHints = [];
  const bundle = { topology: f.topology, rules: loader.loadRules(), scenario, fivePrevention: f.definition };
  const clock = new ManualClock(1200), runner = new ScenarioRunner({ ...bundle, clock });
  return { ...f, clock, runner, bundle };
}
