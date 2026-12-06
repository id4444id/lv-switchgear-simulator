import { ConfigLoader } from '../config/ConfigLoader';
import { PowerFlowSolver } from '../engine/PowerFlowSolver';
import { RuleEngine } from '../engine/RuleEngine';
import { StateStore } from '../state/StateStore';
import type { TopologyConfig } from '../types';

function setup() {
  const topology = new ConfigLoader('./config-data').loadTopology();
  const store = new StateStore();
  store.initFromTopology(topology);
  const state = store.getState();
  for (const id of ['1AA0', '2AA0', '3AA0', '4AA0']) Object.assign(state.breakers[id], { contact: 'CLOSED', pos: 'CONNECTED' });
  return { topology: structuredClone(topology), state };
}

describe('configuration-driven sources and edge projection', () => {
  test('renaming a source node preserves supply grouping and identity', () => {
    const { topology, state } = setup();
    topology.nodes.find(n => n.id === 'SRC_T1')!.id = 'CUSTOM_INCOMING';
    topology.sources!.find(s => s.id === 'T1')!.nodeId = 'CUSTOM_INCOMING';
    topology.edges.find(e => e.from === 'SRC_T1')!.from = 'CUSTOM_INCOMING';
    const solver = new PowerFlowSolver(topology);
    expect(solver.solve(state).nodes.get('BUS1')?.source).toBe('T1');
    state.sources.utilityA_ok = false;
    const result = solver.solve(state);
    expect(['BUS1','BUS3'].map(id => result.nodes.get(id)?.energized)).toEqual([false,false]);
    expect(['BUS2','BUS4'].map(id => result.nodes.get(id)?.energized)).toEqual([true,true]);
  });
  test('additional named source uses its configured boolean and cannot bypass parallel blocking', () => {
    const { topology, state } = setup();
    topology.nodes.push({ id: 'TEACHING_SOURCE', type: 'SOURCE', label: '教学电源' });
    topology.sources!.push({ id: 'SOLAR_DEMO', nodeId: 'TEACHING_SOURCE', availability: { kind: 'utility', field: 'solar_ok' } });
    topology.edges.push({ id: 'SOLAR_EDGE', from: 'TEACHING_SOURCE', to: 'BUS1', control: { kind: 'switch_fixed_rotary', id: 'VBR_1AA4' } });
    state.sources.solar_ok = true;
    state.switches.VBR_1AA4.contact = 'CLOSED';
    const result = new PowerFlowSolver(topology).solve(state);
    expect(result.edges.get('SOLAR_EDGE')).toMatchObject({ energized: true, conflict: true, direction: 'CONFLICT' });
    const rules = new RuleEngine({ version: '1', rules: [] } as never, { topology });
    state.switches.VBR_1AA4.contact = 'OPEN';
    expect(rules.evaluate({ type: 'SWITCH_CLOSE', switchId: 'VBR_1AA4' }, state).allowed).toBe(false);
  });
  test('closed contacts during supply loss remain conductive but not energized', () => {
    const { topology, state } = setup();
    state.sources.utilityA_ok = false;
    expect(new PowerFlowSolver(topology).solve(state).edges.get('E_T1_IN')).toMatchObject({ conductive: true, energized: false, direction: 'NONE', source: 'NONE' });
  });
  test('test-position contacts do not conduct even with upstream voltage', () => {
    const { topology, state } = setup();
    state.breakers['1AA0'].pos = 'TEST';
    expect(new PowerFlowSolver(topology).solve(state).edges.get('E_T1_IN')).toMatchObject({ conductive: false, energized: false, fromEnergized: true, toEnergized: false });
  });
  test('tie directions follow the path rather than the bus name', () => {
    const { topology, state } = setup();
    state.breakers['1AA0'].contact = 'OPEN';
    Object.assign(state.breakers['1AA5'], { pos: 'CONNECTED', contact: 'CLOSED' });
    state.switches['2AA5'].contact = 'CLOSED';
    const result = new PowerFlowSolver(topology).solve(state);
    expect(result.edges.get('E_T12_2')).toMatchObject({ direction: 'FORWARD', source: 'T2' });
    expect(result.edges.get('E_T12_1')).toMatchObject({ direction: 'REVERSE', source: 'T2' });
    expect(result.paths.get('SRC_T2')).toEqual([]);
  });
  test('missing and duplicate source definitions are explicit configuration errors', () => {
    const { topology } = setup();
    expect(() => new PowerFlowSolver({ ...topology, sources: [] })).toThrow('缺少电源定义');
    topology.sources!.push(topology.sources![0]);
    expect(() => new PowerFlowSolver(topology)).toThrow('重复');
  });
  test('empty source-free fixture remains valid', () => {
    const topology = { nodes: [], devices: [], edges: [] } as unknown as TopologyConfig;
    expect(() => new PowerFlowSolver(topology)).not.toThrow();
  });
});
