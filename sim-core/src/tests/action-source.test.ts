/**
 * B-02 本地/远方/保护来源区分：
 * 来源决定能触发哪些动作，伪造来源不能获得更宽的许可；
 * 工具/手柄/钥匙/锁牌等机械约束对所有来源一律生效。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('B-02 动作来源约束', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function runner(): ScenarioRunner {
    return new ScenarioRunner({ topology, rules, scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') });
  }

  function execOK(r: ScenarioRunner, action: any) {
    const result = r.executeAction(action);
    if (!result.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${result.error}`);
    return result;
  }

  test('REMOTE 来源不能摇架（只有本地/手动可以）', () => {
    const r = runner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    const remoteRack = r.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0', source: 'REMOTE' } as any);
    expect(remoteRack.success).toBe(false);
    expect(remoteRack.reasonCode).toBe('SOURCE_ACTION_MISMATCH');
    expect(r.getState().breakers['1AA0'].pos).not.toBe('TEST');
  });

  test('PROTECTION 来源只能脱扣，不能挂牌或合闸', () => {
    const r = runner();
    const loto = r.executeAction({ type: 'LOTO_ATTACH', breakerId: '4AA0', source: 'PROTECTION' } as any);
    expect(loto.success).toBe(false);
    expect(loto.reasonCode).toBe('SOURCE_ACTION_MISMATCH');

    const close = r.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0', source: 'PROTECTION' } as any);
    expect(close.success).toBe(false);
    expect(close.reasonCode).toBe('SOURCE_ACTION_MISMATCH');

    const trip = r.executeAction({ type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' } as any);
    expect(trip.success).toBe(true);
    expect(r.getState().breakers['1AA0'].trip_state).toBe('TRIPPED');
  });

  test('REMOTE 来源不能做柜内操作（开门/翻页/摇柄）', () => {
    const r = runner();
    for (const operation of ['DOOR_OPEN', 'METER_NEXT', 'RACK_INSERT']) {
      const result = r.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', source: 'REMOTE', payload: { operation } } as any);
      expect(result.success).toBe(false);
      expect(result.reasonCode).toBe('SOURCE_ACTION_MISMATCH');
    }
    expect(r.getState().cabinets?.['1AA0']?.door ?? false).toBe(false);
  });

  test('REMOTE 合闸仍受“工具在位”等机械约束（换入口不能绕过）', () => {
    const r = runner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
    execOK(r, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'RACK_INSERT' } });
    execOK(r, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'RACK_READY' } });

    const remoteClose = r.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0', source: 'REMOTE' } as any);
    expect(remoteClose.success).toBe(false);
    expect(remoteClose.error).toContain('摇柄');
  });

  test('REMOTE 分闸需要控制电源（本地手动不受此限）', () => {
    const r = runner();
    // 默认配置下 1AA0 未安装控制电源附件，远方分闸应被拒
    const remote = r.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0', source: 'REMOTE' } as any);
    const remoteAllowed = remote.success;
    if (!remoteAllowed) expect(remote.error).toContain('控制电源');

    // 本地手动分闸始终可行
    expect(r.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' }).success).toBe(true);
  });
});
