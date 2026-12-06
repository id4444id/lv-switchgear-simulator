import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { StateStore } from '../state/StateStore';
import { ManualClock } from '../engine/SimulationClock';
const loader = new ConfigLoader('./config-data');
function config() {
  const topology = structuredClone(loader.loadTopology());
  topology.nodes.push({ id: 'CUSTOM_FEED', type: 'SOURCE', label: '新增教学源' });
  topology.sources!.push({ id: 'CUSTOM_SOURCE', nodeId: 'CUSTOM_FEED', availability: { kind: 'utility', field: 'customFeed_ok' } });
  return { topology, rules: loader.loadRules(), scenario: structuredClone(loader.loadScenario('S1_T1_MAINT_TO_T2')), clock: new ManualClock() };
}
test('review: newly configured utility source starts explicitly unavailable and can be enabled through ordinary input', () => {
  const input = config(), store = new StateStore(); store.initFromTopology(input.topology);
  expect(store.getState().sources.customFeed_ok).toBe(false);
  const runner = new ScenarioRunner(input);
  expect(runner.getState().sources.customFeed_ok).toBe(false);
  expect(runner.executeAction({ type: 'SOURCE_CHANGE', payload: { customFeed_ok: true } }, 'SYSTEM').success).toBe(true);
  expect(runner.getState().nodes.CUSTOM_FEED).toMatchObject({ energized: true, source: 'CUSTOM_SOURCE' });
});
test.each(['wrong-type', 'missing', 'unknown'])('review: %s source snapshot rejects atomically', kind => {
  const runner = new ScenarioRunner(config()), before = runner.getState(), snapshot = runner.exportSession();
  if (kind === 'wrong-type') (snapshot.state.sources as any).customFeed_ok = 'true';
  else if (kind === 'missing') delete snapshot.state.sources.customFeed_ok;
  else snapshot.state.sources.unconfigured_feed = true;
  expect(() => runner.restoreSession(snapshot)).toThrow(/sources/);
  expect(runner.getState()).toEqual(before);
});
test('review: scenario source overrides cannot create or mistype undeclared inputs', () => {
  const input = config();
  input.scenario.initState!.sources = { customFeed_ok: 'true' } as any;
  expect(() => new ScenarioRunner(input)).toThrow(/电源|sources/);
});
