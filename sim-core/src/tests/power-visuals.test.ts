import { ConfigLoader } from '../config/ConfigLoader';
import { StateStore } from '../state/StateStore';
import { PowerFlowSolver } from '../engine/PowerFlowSolver';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const { pathIsEnergized, edgePowerLabel } = loadFrontendPure('config/powerVisuals.ts');
function fixture() {
  const topology = new ConfigLoader('./config-data').loadTopology();
  const store = new StateStore(); store.initFromTopology(topology);
  const state = store.getState();
  Object.assign(state.breakers['1AA0'], { pos: 'CONNECTED', contact: 'CLOSED' });
  return { state, solver: new PowerFlowSolver(topology) };
}
test('visual adapter follows core for live, dead closed and test-position states', () => {
  const { state, solver } = fixture();
  expect(pathIsEnergized(solver.solve(state).edges.get('E_T1_IN'))).toBe(true);
  state.sources.utilityA_ok = false;
  let edge = solver.solve(state).edges.get('E_T1_IN')!;
  expect(pathIsEnergized(edge)).toBe(false); expect(edgePowerLabel(edge)).toContain('失电 · 导通');
  state.sources.utilityA_ok = true; state.breakers['1AA0'].pos = 'TEST';
  edge = solver.solve(state).edges.get('E_T1_IN')!;
  expect(pathIsEnergized(edge)).toBe(false); expect(edgePowerLabel(edge)).toContain('断开');
});
test('unknown edges do not invent voltage; direction and conflict are explicit', () => {
  expect(pathIsEnergized(undefined)).toBe(false);
  const { state, solver } = fixture();
  Object.assign(state.breakers['2AA0'], { pos: 'CONNECTED', contact: 'CLOSED' });
  Object.assign(state.breakers['1AA5'], { pos: 'CONNECTED', contact: 'CLOSED' });
  state.switches['2AA5'].contact = 'CLOSED';
  expect(edgePowerLabel(solver.solve(state).edges.get('E_T12_1'))).toContain('多源冲突');
  state.breakers['1AA0'].contact = 'OPEN';
  expect(edgePowerLabel(solver.solve(state).edges.get('E_T12_1'))).toContain('←');
});
