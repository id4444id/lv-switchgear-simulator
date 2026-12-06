import { ConfigLoader } from '../config';
import { StateStore } from '../state/StateStore';
import { SourceType } from '../types';

const loader = new ConfigLoader('./config-data');
const create = () => { const store = new StateStore(); store.initFromTopology(loader.loadTopology()); store.initCabinets(); return store; };

test('单设备 getter、构造输入及快照导出不能绕过提交改变状态', () => {
  const original = create();
  const input = original.getState();
  const store = new StateStore(input);
  input.breakers['1AA0'].contact = 'CLOSED';
  expect(store.getBreaker('1AA0')!.contact).toBe('OPEN');
  const version = store.getVersion();
  store.getBreaker('1AA0')!.contact = 'CLOSED';
  store.getSwitch('2AA5')!.contact = 'CLOSED';
  const atsId = Object.keys(input.ats)[0];
  store.getATS(atsId)!.contacts.NORMAL_CONTACT = 'CLOSED';
  store.createSnapshot();
  store.getSnapshots()[0].state.nodes[Object.keys(input.nodes)[0]].source = SourceType.GEN;
  expect(store.getState()).toEqual(original.getState());
  expect(store.getVersion()).toBe(version);
  expect(store.getSnapshots()[0].state).toEqual(original.getState());
});

test('拓扑钥匙数组与场景覆盖不保留外部可变引用，初始化推进版本', () => {
  const topology = structuredClone(loader.loadTopology());
  const store = new StateStore();
  store.initFromTopology(topology);
  const v1 = store.getVersion();
  topology.keys![0].linkedDevices.push('UNAUTHORIZED');
  const override = { sources: { gen: { running: true, ready: false } } };
  store.applyScenarioState(override);
  override.sources.gen.ready = true;
  expect(store.getState().keys[topology.keys![0].keyId].linkedDevices).not.toContain('UNAUTHORIZED');
  expect(store.getState().gen.ready).toBe(false);
  expect(store.getVersion()).toBeGreaterThan(v1);
});

test('只读视图按版本稳定且深冻结，导出副本可编辑，提交会更新视图', () => {
  const store = create();
  const first = store.getReadonlyState();
  expect(store.getReadonlyState()).toBe(first);
  expect(() => { first.breakers['1AA0'].contact = 'CLOSED'; }).toThrow(TypeError);
  const candidate = store.getState();
  candidate.breakers['1AA0'].contact = 'CLOSED';
  expect(store.getReadonlyState()).toBe(first);
  store.setState(candidate);
  expect(store.getReadonlyState()).not.toBe(first);
  expect(first.breakers['1AA0'].contact).toBe('OPEN');
  expect(store.getReadonlyState().breakers['1AA0'].contact).toBe('CLOSED');
});
