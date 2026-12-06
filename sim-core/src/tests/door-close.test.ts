/**
 * G-04 柜门：工具在手 / 手势未完成 / 锁牌准备中时不能关门；
 * 关门被拒绝时门不得先合上（拒绝发生在提交之前）。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('G-04 柜门关闭条件', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function makeRunner(): ScenarioRunner {
    return new ScenarioRunner({ topology, rules, scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') });
  }

  function op(operation: string, deviceId = '1AA0', extra: Record<string, unknown> = {}): any {
    return { type: 'CABINET_CONTROL', deviceId, payload: { operation, ...extra } };
  }

  function execOK(runner: ScenarioRunner, action: any) {
    const r = runner.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  test('摇柄在孔内时关门被拒绝，门保持展开', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, op('DOOR_OPEN'));
    execOK(runner, op('RACK_INSERT'));

    const rejected = runner.executeAction(op('DOOR_CLOSE'));
    expect(rejected.success).toBe(false);
    expect(rejected.error).toContain('收管');
    expect(runner.getState().cabinets!['1AA0'].door).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].racking.toolMotion).toBe('INSERTING');
  });

  test('储能手柄未回程时关门被拒绝', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, op('DOOR_OPEN'));
    execOK(runner, op('CHARGE_PULL', undefined, { amount: 1 }));

    const rejected = runner.executeAction(op('DOOR_CLOSE'));
    expect(rejected.success).toBe(false);
    expect(runner.getState().cabinets!['1AA0'].door).toBe(true);
  });

  test('锁牌准备中关门被拒绝，取消准备后可关', () => {
    const runner = makeRunner();
    execOK(runner, op('DOOR_OPEN', '3AA6'));
    execOK(runner, op('LOCK_PREPARE', '3AA6'));

    expect(runner.executeAction(op('DOOR_CLOSE', '3AA6')).success).toBe(false);
    expect(runner.getState().cabinets!['3AA6'].door).toBe(true);

    execOK(runner, op('CANCEL', '3AA6'));
    expect(runner.executeAction(op('DOOR_CLOSE', '3AA6')).success).toBe(true);
    expect(runner.getState().cabinets!['3AA6'].door).toBe(false);
  });

  test('工具收管后可正常关门', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, op('DOOR_OPEN'));
    execOK(runner, op('RACK_INSERT'));
    execOK(runner, op('RACK_READY'));
    execOK(runner, op('RACK_REMOVE'));
    execOK(runner, op('RACK_STOWED'));
    expect(runner.executeAction(op('DOOR_CLOSE')).success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].door).toBe(false);
  });
});
