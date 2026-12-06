import { ConfigLoader } from '../config/ConfigLoader';
import { validateLoadCatalog } from '../config/loadCatalog';
import { LoadManager } from '../engine/LoadManager';
import { StateStore } from '../state/StateStore';
const loader = new ConfigLoader('./config-data');
const catalog = () => ({ loads: structuredClone(loader.loadLoads()), redundancy: structuredClone(loader.loadRedundancy()), shedding: loader.loadSheddingProfiles() });
test('all real and teaching load, redundancy and service identities resolve', () => {
  expect(validateLoadCatalog(catalog(), loader.loadTopology(), loader.loadServiceMap()!)).toEqual([]);
});
test('dangling IDs, duplicate loads and invalid bus mapping fail with file paths', () => {
  const data = catalog();
  data.redundancy.pairs[0].main.loadId = 'ABSENT';
  const panel = Object.values(data.loads.panels)[0];
  panel.circuits.push(panel.circuits[0]);
  panel.busId = 'ABSENT';
  const errors = validateLoadCatalog(data, loader.loadTopology());
  expect(errors.some(error => error.includes('loadId'))).toBe(true);
  expect(errors.some(error => error.includes('busId'))).toBe(true);
  expect(errors.some(error => error.includes('redundancy_map.json'))).toBe(true);
});
test('missing bus metadata is not inferred from the first digit', () => {
  const data = catalog();
  delete data.loads.panels['1AA12'].busId;
  expect(() => new LoadManager(data.loads, data.redundancy, data.shedding)).toThrow('busId');
});
test('explicit modeled branch is not powered merely because its upstream bus is live', () => {
  const data = catalog();
  const manager = new LoadManager(data.loads, data.redundancy, data.shedding);
  const store = new StateStore(); store.initFromTopology(loader.loadTopology());
  const state = store.getState();
  state.nodes.BUS1.energized = true;
  const branch = Object.values(data.loads.panels).flatMap(panel => panel.circuits).find(c => c.nodeId === 'VLOAD_1AA4')!;
  expect(manager.getCircuitState(branch, state)).toMatchObject({ loadId: 'VLOAD_1AA4', origin: 'teaching', energized: false });
  // Terminal energization is authoritative only with the configured series isolators closed.
  for (const id of branch.switchIds ?? []) state.switches[id].contact = 'CLOSED';
  expect(manager.getCircuitState(branch, state).energized).toBe(false);
  state.nodes.VLOAD_1AA4.energized = true;
  expect(manager.getCircuitState(branch, state).energized).toBe(true);
});
test('review: malformed nested catalog data reports file paths instead of throwing TypeError', () => {
  const data = catalog() as any;
  data.loads.panels['broken-panel'] = null;
  data.redundancy.pairs.push({ main: null, backup: {} });
  data.shedding.profiles.push(null);
  expect(() => validateLoadCatalog(data, loader.loadTopology())).not.toThrow();
  const errors = validateLoadCatalog(data, loader.loadTopology()).join('\n');
  expect(errors).toContain('broken-panel'); expect(errors).toContain('redundancy_map.json'); expect(errors).toContain('profiles[');
});
test('review: duplicate circuit identities and invented/document evidence cannot pass validation', () => {
  const data = catalog(), panel = Object.values(data.loads.panels)[0];
  panel.circuits.push({ ...panel.circuits[0], loadId: 'different-load', origin: 'document', evidence: ' ' });
  const errors = validateLoadCatalog(data, loader.loadTopology()).join('\n');
  expect(errors).toContain('circuitId'); expect(errors).toContain('文字来源');
  panel.circuits[0].nodeId = 'BUS1';
  expect(validateLoadCatalog(data, loader.loadTopology()).join('\n')).toContain('LOAD节点');
});
test('review: a live modeled terminal does not bypass explicitly configured series isolation', () => {
  const data = catalog(), branch = Object.values(data.loads.panels).flatMap(panel => panel.circuits).find(c => c.nodeId === 'VLOAD_1AA4')!;
  const store = new StateStore(); store.initFromTopology(loader.loadTopology());
  const state = store.getState(); state.nodes.VLOAD_1AA4.energized = true;
  branch.switchIds = ['VBR_1AA4']; state.switches.VBR_1AA4.contact = 'OPEN';
  const manager = new LoadManager(data.loads, data.redundancy, data.shedding);
  expect(manager.getCircuitState(branch, state).energized).toBe(false);
  state.switches.VBR_1AA4.contact = 'CLOSED';
  expect(manager.getCircuitState(branch, state).energized).toBe(true);
});
