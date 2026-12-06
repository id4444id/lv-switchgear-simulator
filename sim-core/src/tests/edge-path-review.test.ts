import { ConfigLoader } from '../config';
import { PowerFlowSolver } from '../engine/PowerFlowSolver';
import { StateStore } from '../state/StateStore';
test('review: energized parallel/non-tree edges include themselves in a continuous acyclic activePath', () => {
  const loader = new ConfigLoader('./config-data'), topology = structuredClone(loader.loadTopology());
  const original = topology.edges.find(edge => edge.control.kind === 'breaker')!;
  topology.edges.push({ ...original, id: 'parallel-review' });
  const store = new StateStore(); store.initFromTopology(topology);
  const state = store.getState();
  const breaker = state.breakers[original.control.id]; breaker.contact = 'CLOSED'; breaker.pos = 'CONNECTED';
  const solved = new PowerFlowSolver(topology).solve(state);
  const view = solved.edges.get('parallel-review')!;
  expect(view.energized).toBe(true); expect(view.activePath).toContain('parallel-review');
  expect(new Set(view.activePath).size).toBe(view.activePath.length);
});
test('review: open edge remains nonconductive even with a live source terminal', () => {
  const loader = new ConfigLoader('./config-data'), topology = loader.loadTopology();
  const original = topology.edges.find(edge => edge.control.kind === 'breaker')!;
  const store = new StateStore(); store.initFromTopology(topology); const state = store.getState();
  state.breakers[original.control.id].contact = 'OPEN';
  const view = new PowerFlowSolver(topology).solve(state).edges.get(original.id)!;
  expect(view).toMatchObject({ conductive: false, energized: false, fromEnergized: true, direction: 'NONE', activePath: [] });
});
