import { FivePreventionEngine } from '../engine/FivePreventionEngine';
import { safetyFixture } from './fixtures/fivePrevention';

test('旧课返回未覆盖，启用缺安全域返回UNKNOWN而非默认安全', () => {
  const f = safetyFixture();
  const engine = new FivePreventionEngine(f.topology, f.definition, { enabled: false });
  expect(engine.evaluate({ type: 'SWITCH_CLOSE', switchId: '2AA5' }, f.state, f.state, f.context).conclusion).toBe('NOT_APPLICABLE');
  const invalid = { ...f.state, safety: undefined };
  expect(new FivePreventionEngine(f.topology, f.definition, f.scope).evaluate({ type: 'EARTHING_CLOSE', earthingDeviceId: 'earthing-cart' }, invalid, invalid, f.context).conclusion).toBe('UNKNOWN');
});
test('区域电气无电也不能用灯灭或开关位置代替有效验电；判定无副作用', () => {
  const f = safetyFixture(), engine = new FivePreventionEngine(f.topology, f.definition, f.scope);
  const before = structuredClone(f.state);
  const result = engine.evaluate({ type: 'EARTHING_CLOSE', earthingDeviceId: 'earthing-cart' }, f.state, f.state, f.context);
  expect(result.conclusion).toBe('BLOCK');
  expect(result.diagnostics.some(item => item.reasonCode === 'VOLTAGE_EVIDENCE_REQUIRED')).toBe(true);
  expect(result.primary!.message).toBeTruthy();
  expect(f.state).toEqual(before);
});
test('候选合闸检查其他柜的部分地线；已隔离无关接地区域不误拦截', () => {
  const f = safetyFixture();
  const region = f.definition.regions.find(region => region.id === 'region-fixed-work')!;
  const point = f.definition.earthingPoints.find(point => point.regionId === region.id)!;
  const kit = f.safety.portableEarths[f.definition.portableEarths[0].id];
  kit.conductors.L1 = { state: 'CONNECTED', regionId: region.id, earthingPointId: point.id };
  const engine = new FivePreventionEngine(f.topology, f.definition, f.scope);
  const candidate = structuredClone(f.state);
  if (!candidate.safety?.enabled) throw new Error('fixture');
  candidate.safety.isolationDevices['isolation-fixed'].position = 'CLOSED';
  const blocked = engine.evaluate({ type: 'SWITCH_CLOSE', switchId: '2AA5' }, f.state, candidate, f.context);
  expect(blocked.diagnostics.some(item => item.prevention === 'FP4' && item.reasonCode === 'GROUNDING_ON_CANDIDATE_PATH')).toBe(true);
  expect(blocked.conclusion).toBe('BLOCK');
  expect(engine.evaluate({ type: 'SWITCH_CLOSE', switchId: '2AA5' }, f.state, f.state, f.context).conclusion).toBe('ALLOW');
});
test('外部来电接受事实并返回危险信息，不把来电静默丢弃', () => {
  const f = safetyFixture(), candidate = structuredClone(f.state);
  f.state.sources.utilityA_ok = false; f.state.sources.utilityB_ok = false;
  f.safety.isolationDevices['isolation-cart'].position = 'CLOSED';
  f.safety.earthingDevices['earthing-cart'].position = 'CLOSED';
  candidate.safety = structuredClone(f.safety);
  const result = new FivePreventionEngine(f.topology, f.definition, f.scope).evaluate({ type: 'SOURCE_CHANGE', payload: { utilityA_ok: true } }, f.state, candidate, { ...f.context, operator: 'SYSTEM', inputKind: 'EXTERNAL_FACT' });
  expect(result.conclusion).toBe('ALLOW');
  expect(result.physicalHazards!.some(item => item.reasonCode === 'EXTERNAL_SUPPLY_HAZARD')).toBe(true);
  expect(candidate.sources.utilityA_ok).toBe(true);
});

test('已有危险不锁死分闸、人员退出等减险动作', () => {
  const f = safetyFixture(), kernel = new FivePreventionEngine(f.topology, f.definition, f.scope);
  f.safety.isolationDevices['isolation-fixed'].position = 'CLOSED';
  f.safety.portableEarths['portable-earth-shared'].conductors.L1 = { state: 'CONNECTED', regionId: 'region-fixed-work', earthingPointId: f.definition.earthingPoints.find(point => point.regionId === 'region-fixed-work')!.id };
  f.safety.compartments['compartment-fixed'].door = 'OPEN'; f.safety.compartments['compartment-fixed'].occupantIds = [f.context.actorId];
  expect(kernel.evaluate({ type: 'BREAKER_OPEN', breakerId: '2AA0' }, f.state, f.state, f.context).conclusion).toBe('ALLOW');
  expect(kernel.evaluate({ type: 'COMPARTMENT_EXIT', compartmentId: 'compartment-fixed' }, f.state, f.state, f.context).conclusion).toBe('ALLOW');
});
test('隔室要求工作接地时，仅隔离及无电不足以解锁', () => {
  const f = safetyFixture(), kernel = new FivePreventionEngine(f.topology, f.definition, f.scope);
  const compartment = f.definition.compartments.find(item => item.id === 'compartment-fixed')!;
  compartment.requiresVoltageTest = false;
  expect(kernel.evaluate({ type: 'COMPARTMENT_UNLOCK', compartmentId: compartment.id }, f.state, f.state, f.context).diagnostics.some(diagnostic => diagnostic.reasonCode === 'WORKING_EARTHING_REQUIRED')).toBe(true);
});
