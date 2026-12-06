/**
 * B-01 机构状态初始化：同一物理状态不因“是否开过三维柜门”得到不同许可
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { validateCabinets } from '../models/CabinetMechanism';
import { RulesConfig, TopologyConfig } from '../types';

describe('B-01 机构状态初始化', () => {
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

  function execOK(runner: ScenarioRunner, action: any) {
    const r = runner.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  test('新会话即具备完整柜内机构状态，位置与断路器一致', () => {
    const runner = makeRunner();
    const state = runner.getState();
    const drawout = Object.values(state.breakers).filter(b => b.pos);
    expect(drawout.length).toBeGreaterThan(0);
    for (const breaker of drawout) {
      const cabinet = state.cabinets?.[breaker.id];
      expect(cabinet).toBeDefined();
      expect(cabinet!.version).toBe(1);
      expect(cabinet!.racking.currentPosition).toBe(breaker.pos);
      expect(cabinet!.racking.toolMotion).toBe('STORED');
      expect(cabinet!.door).toBe(false);
    }
    // 初始化出来的状态本身必须能通过快照校验
    expect(() => validateCabinets(state)).not.toThrow();
  });

  test('开过柜门再关门，不改变同一操作的许可（分闸→储能→合闸）', () => {
    const neverOpened = makeRunner();
    execOK(neverOpened, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(neverOpened, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    expect(neverOpened.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(true);

    const openedThenClosed = makeRunner();
    execOK(openedThenClosed, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
    execOK(openedThenClosed, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_CLOSE' } });
    expect(openedThenClosed.getState().cabinets!['1AA0'].door).toBe(false);
    execOK(openedThenClosed, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(openedThenClosed, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    expect(openedThenClosed.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(true);
  });

  test('柜内未完成手势对所有入口生效（储能手柄未回程时禁止合闸）', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'CHARGE_PULL', amount: 1 } });
    // 直接下压到一半：手柄未回程
    const blocked = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(blocked.success).toBe(false);
    expect(blocked.reasonCode).toBe('CABINET_CONDITION');
    expect(blocked.error).toContain('储能手柄未回程');

    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'CHARGE_RETURN' } });
    execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(true);
  });

  test('直接摇进摇出后，机构位置跟随断路器位置（快照仍可校验）', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    const state = runner.getState();
    expect(state.breakers['1AA0'].pos).toBe('TEST');
    expect(state.cabinets!['1AA0'].racking.currentPosition).toBe('TEST');
    expect(() => validateCabinets(state)).not.toThrow();
  });
});
