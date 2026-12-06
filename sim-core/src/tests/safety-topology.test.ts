import { SafetyTopology } from '../engine/SafetyTopology';
import { safetyFixture } from './fixtures/fivePrevention';

test('主开关断开不让上游变无电，独立虚拟作业区由隔离边控制', () => {
  const f = safetyFixture(), solver = new SafetyTopology(f.topology, f.definition);
  let view = solver.project(f.state);
  expect(view.regions['region-fixed-line'].voltage).toBe('LIVE');
  expect(view.regions['region-fixed-work'].voltage).toBe('DEAD');
  f.safety.isolationDevices['isolation-fixed'].position = 'CLOSED';
  expect(solver.project(f.state).regions['region-fixed-work'].voltage).toBe('LIVE');
  f.state.breakers['2AA0'].contact = 'OPEN';
  view = solver.project(f.state);
  expect(view.regions['region-fixed-line'].voltage).toBe('LIVE');
  expect(view.regions['region-fixed-work'].voltage).toBe('DEAD');
  expect(view.model).toBe('TEACHING_REACHABILITY');
  expect(view.limitations.join('')).toContain('残余储能');
});
test('查询保留母联带来的全部可达源，不依赖显示用单一source', () => {
  const f = safetyFixture();
  f.state.breakers['1AA0'].contact = 'CLOSED'; f.state.breakers['1AA0'].pos = 'CONNECTED';
  f.state.breakers['2AA0'].contact = 'CLOSED'; f.state.breakers['2AA0'].pos = 'CONNECTED';
  f.state.breakers['1AA5'].contact = 'CLOSED'; f.state.breakers['1AA5'].pos = 'CONNECTED';
  f.state.switches['2AA5'].contact = 'CLOSED';
  f.state.nodes.BUS2.source = 'NONE'; f.state.nodes.BUS2.energized = false;
  f.safety.isolationDevices['isolation-fixed'].position = 'CLOSED';
  const view = new SafetyTopology(f.topology, f.definition).project(f.state).regions['region-fixed-work'];
  expect(view.voltage).toBe('LIVE');
  expect(view.reachableSources.map(source => source.sourceId)).toEqual(expect.arrayContaining(['T1', 'T2']));
  expect(view.reachableSources.every(source => source.edgeIds.length > 0)).toBe(true);
});
test('缺状态/未知隔离传播UNKNOWN，确定断开截断未知且不污染无关区域', () => {
  const f = safetyFixture(), solver = new SafetyTopology(f.topology, f.definition);
  delete f.safety.isolationDevices['isolation-fixed'];
  expect(solver.project(f.state).regions['region-fixed-work'].voltage).toBe('UNKNOWN');
  expect(solver.project(f.state).regions['region-cart-work'].voltage).toBe('DEAD');
  f.safety.isolationDevices['isolation-fixed'] = { id: 'isolation-fixed', position: 'OPEN', auxiliaryPosition: 'OPEN', jammed: false, revision: 0 };
  expect(solver.project(f.state).regions['region-fixed-work'].voltage).toBe('DEAD');
});
test('显式变压器双向耦合识别油机反送，隔离本柜主路不足以断言安全', () => {
  const f = safetyFixture();
  const target = f.definition.regions.find(region => region.id === 'region-fixed-work')!.terminalIds[0];
  f.definition.terminals.push({ id: 'generator-terminal', regionId: 'region-fixed-line', voltageDomainId: f.definition.voltageDomains[0].id, phase: 'L1', nodeId: 'GEN_BUS' });
  f.definition.couplingEdges.push({ id: 'teaching-transformer-backfeed', fromTerminalId: target, toTerminalId: 'generator-terminal', kind: 'TRANSFORMER', direction: 'BIDIRECTIONAL', basis: f.definition.regions[0].basis });
  f.state.gen = { phase: 'READY', running: true, ready: true }; f.state.sources.gen = f.state.gen;
  const view = new SafetyTopology(f.topology, f.definition).project(f.state).regions['region-fixed-work'];
  expect(view.voltage).toBe('LIVE');
  expect(view.reachableSources.map(path => path.sourceId)).toContain('GEN');
  expect(view.reachableSources.find(path => path.sourceId === 'GEN')!.edgeIds).toContain('teaching-transformer-backfeed');
});
test('证据潜在依赖保留已断开的隔离/主开关，排除无关照明叶支路', () => {
  const f = safetyFixture();
  const view = new SafetyTopology(f.topology, f.definition).project(f.state).regions['region-fixed-work'];
  expect(view.dependencyDeviceIds).toEqual(expect.arrayContaining(['isolation-fixed', '2AA0', '2AA5']));
  expect(view.dependencyDeviceIds).not.toContain('VBR_1AA4');
  expect(view.dependencySourceIds).toEqual(expect.arrayContaining(['T1', 'T2']));
});
test('部分接地和UNKNOWN导体位置保持危险关联，不折叠为未接地', () => {
  const f = safetyFixture();
  const kit = f.safety.portableEarths[f.definition.portableEarths[0].id];
  const point = f.definition.earthingPoints.find(point => point.regionId === 'region-fixed-work')!;
  kit.conductors.L1 = { state: 'CONNECTED', regionId: point.regionId, earthingPointId: point.id };
  let view = new SafetyTopology(f.topology, f.definition).project(f.state).regions[point.regionId];
  expect(view.groundedBy).toContain(kit.id);
  kit.conductors.L1 = { state: 'UNKNOWN' };
  view = new SafetyTopology(f.topology, f.definition).project(f.state).regions[point.regionId];
  expect(view.unknownGroundingIds).toContain(kit.id);
});
