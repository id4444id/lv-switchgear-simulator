import { readFileSync } from 'fs';
import { resolve } from 'path';
import * as ts from 'typescript';
import { ConfigLoader } from '../config/ConfigLoader';
import { SafetyTopology } from '../engine/SafetyTopology';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import type { GlobalState } from '../types';
import type { EnabledSafetyState, SafetyCouplingEdge } from '../types/FivePrevention';
import { safetyFixture } from './fixtures/fivePrevention';

/** Frozen pre-optimization implementation, maintained as evidence rather than a second product implementation. */
function baselineConstructor(): typeof SafetyTopology {
  const file = resolve(__dirname, '../../../docs/diagnostic-evidence/batch-g-final/SafetyTopology-before-static-cache.ts.txt');
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const module = { exports: {} as { SafetyTopology: typeof SafetyTopology } };
  // The baseline's sole runtime import is ../config/sourceDefinitions; the tests
  // and engine directories have the same relative path to that unchanged module.
  new Function('exports', 'require', 'module', compiled)(module.exports, require, module);
  return module.exports.SafetyTopology;
}
const BaselineSafetyTopology = baselineConstructor();
function enabled(state: GlobalState): EnabledSafetyState {
  if (!state.safety?.enabled) throw new Error('Expected enabled safety fixture');
  return state.safety;
}
function compare(optimized: SafetyTopology, baseline: SafetyTopology, state: GlobalState) {
  const before = JSON.stringify(state);
  const actual = optimized.project(state), expected = baseline.project(state);
  expect(actual).toEqual(expected);
  expect(JSON.stringify(state)).toBe(before);
  return actual;
}

const dynamicStates: Array<[string, (state: GlobalState) => void]> = [
  ['initial', () => {}],
  ['all isolation contacts closed', state => {
    for (const isolation of Object.values(enabled(state).isolationDevices)) isolation.position = 'CLOSED';
  }],
  ['unknown isolation contacts', state => {
    for (const isolation of Object.values(enabled(state).isolationDevices)) isolation.position = 'UNKNOWN';
  }],
  ['missing isolation and breaker facts', state => {
    const safety = enabled(state);
    delete safety.isolationDevices[Object.keys(safety.isolationDevices)[0]];
    delete state.breakers['2AA0'];
  }],
  ['utility loss with generator ready', state => {
    state.sources.utilityA_ok = false; state.sources.utilityB_ok = false;
    state.gen = { phase: 'READY', running: true, ready: true }; state.sources.gen = state.gen;
  }],
  ['unknown utility and contradictory generator facts', state => {
    delete (state.sources as Partial<typeof state.sources>).utilityA_ok;
    state.gen = { phase: 'READY', running: false, ready: true }; state.sources.gen = state.gen;
  }],
  ['parallel live paths and contradictory ATS channel', state => {
    state.sources.utilityA_ok = true; state.sources.utilityB_ok = true;
    state.gen = { phase: 'READY', running: true, ready: true }; state.sources.gen = state.gen;
    for (const breaker of Object.values(state.breakers)) { breaker.pos = 'CONNECTED'; breaker.contact = 'CLOSED'; }
    for (const rotary of Object.values(state.switches)) rotary.contact = 'CLOSED';
    for (const isolation of Object.values(enabled(state).isolationDevices)) isolation.position = 'CLOSED';
    for (const ats of Object.values(state.ats)) {
      ats.selectedSource = 'NORMAL';
      ats.contacts = { NORMAL_CONTACT: 'CLOSED', EMERG_CONTACT: 'CLOSED', OUTPUT_ISOLATOR: 'CLOSED' };
    }
  }],
  ['missing ATS and disconnected primary contacts', state => {
    delete state.ats['3AA7'];
    for (const breaker of Object.values(state.breakers)) { breaker.contact = 'CLOSED'; breaker.pos = 'DISCONNECTED'; }
  }],
  ['confirmed earthing and missing conductor facts', state => {
    for (const ground of Object.values(enabled(state).earthingDevices)) ground.position = 'CLOSED';
    for (const kit of Object.values(enabled(state).portableEarths)) delete kit.conductors.L1;
  }],
  ['unknown earthing and conductor positions', state => {
    for (const ground of Object.values(enabled(state).earthingDevices)) ground.position = 'UNKNOWN';
    for (const kit of Object.values(enabled(state).portableEarths)) kit.conductors.L1 = { state: 'UNKNOWN' };
  }],
  ['safety state missing', state => { delete state.safety; }]
];

describe('SafetyTopology static plan versus frozen uncached baseline', () => {
  test('independent fixture: every dynamic projection remains fresh after the cache is warm', () => {
    const f = safetyFixture(), optimized = new SafetyTopology(f.topology, f.definition);
    const baseline = new BaselineSafetyTopology(f.topology, f.definition);
    compare(optimized, baseline, f.state);
    for (const [, mutate] of dynamicStates) {
      const state = structuredClone(f.state); mutate(state);
      compare(optimized, baseline, state);
    }
  });

  test.each(['WF1_VIRTUAL_TRUCK', 'WF2_VIRTUAL_FIXED', 'WF3_VIRTUAL_RING', 'WF4_BACKFEED'])(
    '%s: actual complete course configuration and dynamic/UNKNOWN boundaries match the baseline', scenarioId => {
      const bundle = new ConfigLoader('./config-data').loadBundle(scenarioId);
      if (!bundle.fivePrevention) throw new Error(`Missing actual five-prevention definition: ${scenarioId}`);
      const runner = new ScenarioRunner({ ...bundle, clock: new ManualClock() });
      const initial = structuredClone(runner.getState()); runner.stop();
      const optimized = new SafetyTopology(bundle.topology, bundle.fivePrevention);
      const baseline = new BaselineSafetyTopology(bundle.topology, bundle.fivePrevention);
      compare(optimized, baseline, initial);
      for (const [, mutate] of dynamicStates) {
        const state = structuredClone(initial); mutate(state);
        compare(optimized, baseline, state);
      }
    }
  );

  test('constructor-time and in-place configuration mutations invalidate graph/target dependencies', () => {
    const f = safetyFixture(), optimized = new SafetyTopology(f.topology, f.definition);
    const baseline = new BaselineSafetyTopology(f.topology, f.definition);
    const work = f.definition.regions.find(region => region.id === 'region-fixed-work')!;
    const target = work.terminalIds[0], basis = work.basis;
    const generator = f.topology.sources!.find(source => source.id === 'GEN')!;
    f.state.gen = { phase: 'READY', running: true, ready: true }; f.state.sources.gen = f.state.gen;
    compare(optimized, baseline, f.state);
    f.definition.terminals.push({ id: 'cache-generator-terminal', regionId: work.id,
      voltageDomainId: work.voltageDomainId, phase: 'L1', nodeId: generator.nodeId });
    compare(optimized, baseline, f.state);
    const edge: SafetyCouplingEdge = { id: 'cache-directional-edge', fromTerminalId: 'cache-generator-terminal',
      toTerminalId: target, kind: 'TRANSFORMER', direction: 'FORWARD', basis };
    f.definition.couplingEdges.push(edge);
    expect(compare(optimized, baseline, f.state).regions[work.id].reachableSources.map(path => path.sourceId)).toContain('GEN');
    // Actual reachability is directed; potential evidence dependencies intentionally remain undirected.
    [edge.fromTerminalId, edge.toTerminalId] = [edge.toTerminalId, edge.fromTerminalId];
    let view = compare(optimized, baseline, f.state).regions[work.id];
    expect(view.reachableSources.map(path => path.sourceId)).not.toContain('GEN');
    expect(view.dependencySourceIds).toContain('GEN');
    edge.direction = 'BIDIRECTIONAL';
    expect(compare(optimized, baseline, f.state).regions[work.id].reachableSources.map(path => path.sourceId)).toContain('GEN');
    edge.kind = 'UNKNOWN';
    view = compare(optimized, baseline, f.state).regions[work.id];
    expect(view.voltage).toBe('UNKNOWN');
    expect(view.reachableSources.find(path => path.sourceId === 'GEN')?.certainty).toBe('POSSIBLE');
    edge.kind = 'BUS'; edge.control = { kind: 'switch_fixed_rotary', id: '2AA5' };
    f.state.switches['2AA5'].contact = 'OPEN';
    expect(compare(optimized, baseline, f.state).regions[work.id].voltage).toBe('DEAD');
    f.state.switches['2AA5'].contact = 'CLOSED';
    expect(compare(optimized, baseline, f.state).regions[work.id].voltage).toBe('LIVE');
    // Replacement of a control object and terminal mapping changes must not retain prior compiled references.
    edge.control = { kind: 'breaker', id: 'not-modelled-breaker' };
    expect(compare(optimized, baseline, f.state).regions[work.id].voltage).toBe('UNKNOWN');
    f.definition.terminals.find(terminal => terminal.id === 'cache-generator-terminal')!.nodeId = 'unknown-node';
    expect(compare(optimized, baseline, f.state).regions[work.id].voltage).toBe('UNKNOWN');
    work.terminalIds.push('undefined-terminal');
    expect(compare(optimized, baseline, f.state).regions[work.id].terminalVoltages['undefined-terminal']).toBe('UNKNOWN');
    // Config arrays and target order are also mutable, not just their individual objects.
    f.definition.couplingEdges.reverse(); f.definition.terminals.reverse(); work.terminalIds.reverse();
    f.topology.edges = [...f.topology.edges].reverse();
    compare(optimized, baseline, f.state);
    f.definition.version += '-changed';
    expect(compare(optimized, baseline, f.state).configVersion).toBe(f.definition.version);
  });

  test('replacement of topology.sources does not hide later mutation of the originally captured source array', () => {
    const f = safetyFixture(), captured = f.topology.sources!;
    const optimized = new SafetyTopology(f.topology, f.definition), baseline = new BaselineSafetyTopology(f.topology, f.definition);
    const original = compare(optimized, baseline, f.state);
    f.topology.sources = structuredClone(captured);
    compare(optimized, baseline, f.state); // Prime the fingerprint after replacement.
    const utility = captured.find(source => source.id === 'T2')!, generator = captured.find(source => source.id === 'GEN')!;
    [utility.nodeId, generator.nodeId] = [generator.nodeId, utility.nodeId];
    f.state.gen = { phase: 'READY', running: true, ready: true }; f.state.sources.gen = f.state.gen;
    const changed = compare(optimized, baseline, f.state).regions['region-fixed-work'];
    expect(changed.dependencySourceIds).not.toEqual(original.regions['region-fixed-work'].dependencySourceIds);
    expect(changed.dependencySourceIds).toContain('GEN');
    // Availability remains a live input of the captured definitions, never a cached voltage result.
    generator.availability = { kind: 'always' };
    compare(optimized, baseline, f.state);
  });

  test('caller mutation of output arrays cannot contaminate later projections or dependency cache entries', () => {
    const f = safetyFixture(), optimized = new SafetyTopology(f.topology, f.definition);
    const baseline = new BaselineSafetyTopology(f.topology, f.definition);
    const view = compare(optimized, baseline, f.state);
    for (const region of Object.values(view.regions)) {
      expect(region.dependencySourceIds).toBeDefined();
      region.dependencySourceIds!.push('poison-source'); region.dependencyDeviceIds.push('poison-control');
      region.uncertainBoundaries.push('poison-boundary'); region.groundedBy.push('poison-ground');
      for (const path of region.reachableSources) { path.nodeIds.push('poison-node'); path.edgeIds.push('poison-edge'); }
    }
    compare(optimized, baseline, f.state);
  });

  test('static graph rebuilds on configuration mutation but is reused for fresh state-only projections', () => {
    const f = safetyFixture(), optimized = new SafetyTopology(f.topology, f.definition);
    const baseline = new BaselineSafetyTopology(f.topology, f.definition);
    const graph = jest.spyOn(optimized as unknown as { graph(): unknown }, 'graph');
    try {
      compare(optimized, baseline, f.state); compare(optimized, baseline, f.state);
      expect(graph).toHaveBeenCalledTimes(1);
      f.safety.isolationDevices['isolation-fixed'].position = 'CLOSED';
      expect(compare(optimized, baseline, f.state).regions['region-fixed-work'].voltage).toBe('LIVE');
      expect(graph).toHaveBeenCalledTimes(1);
      f.definition.regions[0].dependencyDeviceIds = ['fresh-config-dependency'];
      compare(optimized, baseline, f.state);
      expect(graph).toHaveBeenCalledTimes(2);
    } finally { graph.mockRestore(); }
  });
});
