/**
 * B-06 CABINET_CONTROL 原子性与去重
 *
 *  - 最后行程被本次内层动作拒绝时，不留下局部假成功
 *  - 同一 commandId 不重复改变状态
 *  - 一次到档只产生一次物理提交，到档后不能再继续转动
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { DeviceProfilesConfig, RulesConfig, TopologyConfig } from '../types';

describe('B-06 CABINET_CONTROL 原子性与去重', () => {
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

  function cabinet(operation: string, extra: Record<string, unknown> = {}): any {
    return { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation, ...extra } };
  }

  /** 只允许电动储能（manualCharge=false）：第 4 次回程的内层 BREAKER_CHARGE 必被设备模型拒绝 */
  const noManualCharge: DeviceProfilesConfig = {
    version: 'test-b06',
    behaviors: [{
      id: 'no-manual-charge', kind: 'ACB_DRAWOUT', version: '1', title: '仅电动储能', teaching: true,
      capabilities: {
        rackIn: true, rackOut: true, manualCharge: false,
        electricRecharge: false, closeAtTest: true, loto: true, keyInterlock: false
      },
      attachments: [],
      parameters: {}
    }],
    instances: [{ id: '1AA0', profileId: 'no-manual-charge' }],
    legacyTypeMapping: {
      ACB_DRAWOUT: 'no-manual-charge',
      ACB_DRAWOUT_WITH_LOTO: 'no-manual-charge',
      SWITCH_FIXED_ROTARY: 'no-manual-charge',
      ATS_ASCO_BYPASS: 'no-manual-charge'
    }
  };

  test('第 4 次回程的内层储能被拒时，机构不出现局部假成功', () => {
    const runner = new ScenarioRunner({
      topology, rules, deviceProfiles: noManualCharge,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    for (let i = 0; i < 3; i++) {
      execOK(runner, cabinet('CHARGE_PULL', { amount: 1 }));
      execOK(runner, cabinet('CHARGE_RETURN'));
    }
    expect(runner.getState().cabinets!['1AA0'].strokes).toBe(3);

    const pulled = runner.executeAction(cabinet('CHARGE_PULL', { amount: 1 }));
    expect(pulled.success).toBe(true); // 下压本身合法
    const final = runner.executeAction(cabinet('CHARGE_RETURN'));
    expect(final.success).toBe(false);
    expect(final.error).toContain('手动储能');

    const g = runner.getState().cabinets!['1AA0'];
    expect(g.strokes).toBe(3); // 最后一次被拒时不得把次数清零或计成功
    expect(g.pulled).toBe(true); // 手柄仍在下压位，提示与实体一致
    expect(runner.getState().breakers['1AA0'].spring_energy).not.toBe('CHARGED');
  });

  test('同一 commandId 重复提交不重复改变机构状态', () => {
    const runner = makeRunner();
    execOK(runner, cabinet('DOOR_OPEN', { commandId: undefined }));
    // 显示供电接通后才允许翻页（H-02）
    execOK(runner, cabinet('METER_POWER', { value: true }));
    const cmd = {
      type: 'CABINET_CONTROL', deviceId: '1AA0', commandId: 'cmd-meter-1',
      payload: { operation: 'METER_NEXT' }
    } as any;
    const first = runner.executeAction(cmd);
    expect(first.success).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(1);

    const second = runner.executeAction(cmd);
    expect(second.success).toBe(true);
    expect((second as any).noChange).toBe(true);
    expect(runner.getState().cabinets!['1AA0'].meterPage).toBe(1);
  });

  test('公共摇柄唯一占用：插入途中、取柄途中都算占用，收管后才释放', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA5', payload: { operation: 'DOOR_OPEN' } });

    execOK(runner, cabinet('RACK_INSERT'));
    const other = () => runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA5', payload: { operation: 'RACK_INSERT' } });

    // 插入途中即占用
    expect(other().success).toBe(false);
    expect(other().error).toContain('公共教学摇柄仍在 1AA0');

    execOK(runner, cabinet('RACK_READY'));
    expect(other().success).toBe(false);

    // 取柄途中仍占用
    execOK(runner, cabinet('RACK_REMOVE'));
    expect(runner.getState().cabinets!['1AA0'].racking.toolMotion).toBe('RETURNING');
    expect(other().success).toBe(false);

    // 收管后才释放
    execOK(runner, cabinet('RACK_STOWED'));
    expect(other().success).toBe(true);
    expect(runner.getState().cabinets!['1AA5'].racking.toolMotion).toBe('INSERTING');
  });

  test('一次到档只提交一次位置变化，到档后不能继续转动', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, cabinet('RACK_INSERT'));
    execOK(runner, cabinet('RACK_READY'));
    execOK(runner, cabinet('RACK_PULL', { amount: 6 }));
    execOK(runner, cabinet('RACK_RELEASE'));
    const turned = execOK(runner, cabinet('RACK_TURN', { direction: 'CCW', amount: 180 }));
    expect(turned.success).toBe(true);

    const state = runner.getState();
    expect(state.breakers['1AA0'].pos).toBe('TEST');
    expect(state.cabinets!['1AA0'].racking.phase).toBe('POSITION_STOP');

    const again = runner.executeAction(cabinet('RACK_TURN', { direction: 'CCW', amount: 180 }));
    expect(again.success).toBe(false);
    expect(again.error).toContain('位置释放');
    expect(runner.getState().breakers['1AA0'].pos).toBe('TEST');
  });
});
