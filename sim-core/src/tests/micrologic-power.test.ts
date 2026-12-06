/**
 * H-02 仪表显示供电条件下沉到内核（与界面同一口径）
 *  - 无显示供电时翻页必须拒绝，不能“假成功”
 *  - 灯检需要辅助供电或电池；两者都没有时按下不产生灯亮记录
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('H-02 仪表显示供电条件', () => {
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

  function op(operation: string, extra: Record<string, unknown> = {}, deviceId = '1AA0'): any {
    return { type: 'CABINET_CONTROL', deviceId, payload: { operation, ...extra } };
  }

  function openDoor(runner: ScenarioRunner, deviceId = '1AA0') {
    const r = runner.executeAction(op('DOOR_OPEN', {}, deviceId));
    expect(r.success).toBe(true);
  }

  test('无辅助供电时翻页被拒绝，页码不变', () => {
    const runner = makeRunner();
    openDoor(runner);
    const before = runner.getState().cabinets!['1AA0'].meterPage;

    const next = runner.executeAction(op('METER_NEXT'));
    expect(next.success).toBe(false);
    expect(next.error).toContain('无显示供电');
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(before);

    const prev = runner.executeAction(op('METER_PREV'));
    expect(prev.success).toBe(false);
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(before);
  });

  test('接通教学辅助供电后可翻页并循环', () => {
    const runner = makeRunner();
    openDoor(runner);
    expect(runner.executeAction(op('METER_POWER', { value: true })).success).toBe(true);
    expect(runner.executeAction(op('METER_NEXT')).success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(1);
    expect(runner.executeAction(op('METER_PREV')).success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(0);
    // 首页向前翻回到末页（11 页循环）
    expect(runner.executeAction(op('METER_PREV')).success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(10);
  });

  test('无供电且无电池时灯检被拒绝，不产生灯亮记录', () => {
    const runner = makeRunner();
    openDoor(runner);
    expect(runner.executeAction(op('METER_BATTERY', { value: 'ABSENT' })).success).toBe(true);

    const test = runner.executeAction(op('INDICATOR_TEST', { value: true }));
    expect(test.success).toBe(false);
    expect(test.error).toContain('无法点亮');
    expect(runner.getState().cabinets!['1AA0'].indicatorTest).toBe(false);
  });

  test('无辅助供电但有电池时灯检允许（电池备份指示）', () => {
    const runner = makeRunner();
    openDoor(runner);
    expect(runner.executeAction(op('METER_BATTERY', { value: 'OK' })).success).toBe(true);
    expect(runner.executeAction(op('INDICATOR_TEST', { value: true })).success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].indicatorTest).toBe(true);
    expect(runner.executeAction(op('INDICATOR_TEST', { value: false })).success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].indicatorTest).toBe(false);
  });
});
