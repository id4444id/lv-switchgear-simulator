/**
 * E-01 / E-02 储能手势：只有“足够下压 + 完成回程”才计一次；
 * 半程、空回程、重复下压不虚增；取消只清当前行程或清空准备，语义分开。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('E-01/E-02 储能手势计数与取消', () => {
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

  function execOK(r: ScenarioRunner, action: any) {
    const result = r.executeAction(action);
    if (!result.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${result.error}`);
    return result;
  }

  /** 分闸并开门，得到一只能手动储能的柜 */
  function armed(): ScenarioRunner {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, op('DOOR_OPEN'));
    return r;
  }

  const strokes = (r: ScenarioRunner) => r.getState().cabinets!['1AA0'].strokes;

  test('半程下压后回程不计次数', () => {
    const r = armed();
    execOK(r, op('CHARGE_PULL', { amount: 0.4 }));
    execOK(r, op('CHARGE_RETURN'));
    expect(strokes(r)).toBe(0);
  });

  test('空回程（没有下压）不计次数', () => {
    const r = armed();
    const result = r.executeAction(op('CHARGE_RETURN'));
    expect(result.success).toBe(true);
    expect(strokes(r)).toBe(0);
  });

  test('重复下压只保留最大行程，不叠加计数', () => {
    const r = armed();
    execOK(r, op('CHARGE_PULL', { amount: 0.6 }));
    execOK(r, op('CHARGE_PULL', { amount: 1 }));
    expect(r.getState().cabinets!['1AA0'].pullProgress).toBeCloseTo(1);
    execOK(r, op('CHARGE_RETURN'));
    expect(strokes(r)).toBe(1);

    // 再重复一次也不叠加：同一段行程只算一次
    execOK(r, op('CHARGE_PULL', { amount: 1 }));
    execOK(r, op('CHARGE_RETURN'));
    expect(strokes(r)).toBe(2);
  });

  test('3/4 时取消当前行程保留已完成次数；取消全部准备才清零', () => {
    const r = armed();
    for (let i = 0; i < 3; i++) {
      execOK(r, op('CHARGE_PULL', { amount: 1 }));
      execOK(r, op('CHARGE_RETURN'));
    }
    expect(strokes(r)).toBe(3);

    // 第 4 次下压到一半，取消当前行程
    execOK(r, op('CHARGE_PULL', { amount: 0.5 }));
    execOK(r, op('CHARGE_CANCEL'));
    expect(strokes(r)).toBe(3);
    expect(r.getState().cabinets!['1AA0'].pulled).toBe(false);

    // 继续完成第 4 次完整往复 → 提交储能
    execOK(r, op('CHARGE_PULL', { amount: 1 }));
    execOK(r, op('CHARGE_RETURN'));
    expect(strokes(r)).toBe(0);
    expect(r.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
  });

  test('取消全部准备会把已完成次数清零（与“取消当前行程”语义不同）', () => {
    const r = armed();
    for (let i = 0; i < 3; i++) {
      execOK(r, op('CHARGE_PULL', { amount: 1 }));
      execOK(r, op('CHARGE_RETURN'));
    }
    execOK(r, op('CANCEL'));
    expect(strokes(r)).toBe(0);
    expect(r.getState().breakers['1AA0'].spring_energy).not.toBe('CHARGED');
  });

  test('已储能时下压被拒，提示具体原因且不改变手柄状态', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    expect(r.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
    execOK(r, op('DOOR_OPEN'));
    const result = r.executeAction(op('CHARGE_PULL', { amount: 1 }));
    expect(result.success).toBe(false);
    expect(result.error).toContain('已储能');
    expect(r.getState().cabinets!['1AA0'].pulled).toBe(false);
  });
});

describe('E-04 profile教学往复数与保存恢复', () => {
  const loader = new ConfigLoader('./config-data');
  function configured(count: number) {
    const topology = loader.loadTopology();
    const profiles = structuredClone(loader.loadDeviceProfiles(topology)!);
    const instance = profiles.instances.find(item => item.id === '1AA0')!;
    instance.overrides = { mechanism: { chargeStrokes: count } };
    const config = { topology, rules: loader.loadRules(), deviceProfiles: profiles, scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') };
    return { config, runner: new ScenarioRunner(config) };
  }
  const action = (operation: string, amount?: number): any => ({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation, amount } });
  function ok(runner: ScenarioRunner, command: any) {
    const result = runner.executeAction(command); expect(result.success).toBe(true); return result;
  }
  test.each([3, 6])('%i次教学配置仍须每次完整往返，最后回程才储能', count => {
    const { runner } = configured(count);
    ok(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' }); ok(runner, action('DOOR_OPEN'));
    ok(runner, action('CHARGE_PULL', .4)); ok(runner, action('CHARGE_RETURN'));
    expect(runner.getState().cabinets!['1AA0'].strokes).toBe(0);
    for (let i = 0; i < count - 1; i++) { ok(runner, action('CHARGE_PULL', 1)); ok(runner, action('CHARGE_RETURN')); }
    expect(runner.getState().breakers['1AA0'].spring_energy).not.toBe('CHARGED');
    ok(runner, action('CHARGE_PULL', 1));
    expect(runner.getState().breakers['1AA0'].spring_energy).not.toBe('CHARGED');
    ok(runner, action('CHARGE_RETURN'));
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
    expect(runner.getState().cabinets!['1AA0'].strokes).toBe(0);
  });
  test('6次配置保存5/6后恢复，次数不因默认4次校验而丢失或误拒', () => {
    const { config, runner } = configured(6);
    ok(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' }); ok(runner, action('DOOR_OPEN'));
    for (let i = 0; i < 5; i++) { ok(runner, action('CHARGE_PULL', 1)); ok(runner, action('CHARGE_RETURN')); }
    const snapshot = runner.exportSession();
    const restored = new ScenarioRunner(config);
    expect(() => restored.restoreSession(snapshot)).not.toThrow();
    expect(restored.getState().cabinets!['1AA0'].strokes).toBe(5);
    ok(restored, action('CHARGE_PULL', 1)); ok(restored, action('CHARGE_RETURN'));
    expect(restored.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
  });
});
