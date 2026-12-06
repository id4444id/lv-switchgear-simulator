import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { StateStore } from '../state/StateStore';

const loader = new ConfigLoader('./config-data');
const create = (checkpointLimit = 3, checkpointBytesLimit?: number) => new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'), clock: new ManualClock(), checkpointLimit, checkpointBytesLimit });

test('设备级快照按 FIFO 淘汰，返回副本且可禁用保存', () => {
  const store = new StateStore(undefined, { snapshotLimit: 2 });
  const old = store.createSnapshot(); store.createSnapshot(); store.createSnapshot();
  expect(store.getSnapshots()).toHaveLength(2);
  expect(store.getSnapshots().map(s => s.id)).not.toContain(old);
  const disabled = new StateStore(undefined, { snapshotLimit: 0 });
  disabled.createSnapshot(); expect(disabled.getSnapshots()).toHaveLength(0);
  expect(() => new StateStore(undefined, { snapshotLimit: -1 })).toThrow(/snapshotLimit/);
});

test('会话检查点数量和字节均有上限，淘汰不丢失日志且不能撤销到已淘汰检查点', () => {
  const runner = create();
  const old = runner.takeSnapshot();
  for (let i = 0; i < 12; i++) runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: i % 2 ? 'DOOR_CLOSE' : 'DOOR_OPEN' } });
  expect(runner.getCheckpointStats().count).toBe(3);
  expect(runner.rollback(old)).toBe(false);
  expect(runner.getOperationLog()).toHaveLength(12);
  const constrained = create(32, 1);
  constrained.takeSnapshot(); expect(constrained.getCheckpointStats()).toMatchObject({ count: 0, bytes: 0 });
});

test('10000条拒绝/无变化命令保留日志，不复制或增加完整会话检查点', () => {
  const runner = create();
  const first = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
  expect(first.noChange).toBe(true);
  const before = runner.getCheckpointStats();
  for (let i = 0; i < 10000; i++) {
    runner.executeAction(i % 2 ? { type: 'BREAKER_CLOSE', breakerId: '1AA0' } : { type: 'BREAKER_CLOSE', breakerId: 'MISSING' });
  }
  expect(runner.getCheckpointStats()).toEqual(before);
  expect(runner.getOperationLog()).toHaveLength(10001);
  expect(runner.getOperationLog().filter(log => log.stateSnapshot)).toHaveLength(0);
});
