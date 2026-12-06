/**
 * E-03 电动再储能（MCH）取消条件
 *
 * 旧实现绑定全局 stateVersion：翻仪表页、开柜门这类 CABINET_CONTROL 也会推进版本，
 * 从而把正在进行的电机再储能误取消。现在只按“电气事实指纹”判断。
 */

import { ConfigLoader } from '../config';
import { BrowserSimulation } from '../browser';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { DeviceProfilesConfig, RulesConfig, TopologyConfig } from '../types';

describe('E-03 电动再储能取消条件', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  const motorProfiles: DeviceProfilesConfig = {
    version: 'test-e03',
    behaviors: [{
      id: 'test-acb-motor', kind: 'ACB_DRAWOUT', version: '1', title: '测试电动再储能断路器', teaching: true,
      capabilities: {
        rackIn: true, rackOut: true, manualCharge: true,
        electricRecharge: true, closeAtTest: true, loto: true, keyInterlock: false
      },
      attachments: [
        { id: 'chargeMotor', installed: true, parameters: {} },
        { id: 'controlPower', installed: true, parameters: { powered: true } }
      ],
      parameters: { electricRechargeMs: 100 }
    }],
    instances: [{ id: '1AA0', profileId: 'test-acb-motor' }],
    legacyTypeMapping: {
      ACB_DRAWOUT: 'test-acb-motor',
      ACB_DRAWOUT_WITH_LOTO: 'test-acb-motor',
      SWITCH_FIXED_ROTARY: 'test-acb-motor',
      ATS_ASCO_BYPASS: 'test-acb-motor'
    }
  };

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function execOK(sim: { executeAction: (a: any) => any }, action: any) {
    const r = sim.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  function cabinet(operation: string, extra: Record<string, unknown> = {}): any {
    return { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation, ...extra } };
  }

  /** 反复“合闸耗能 → 得到 DISCHARGED 弹簧”的装置 */
  function armedSim() {
    const clock = new ManualClock();
    const sim = new BrowserSimulation({ topology, rules }, { clock, deviceProfiles: motorProfiles });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
    return { clock, sim };
  }

  test('再储能途中开柜门、翻仪表页不取消电机再储能', () => {
    const { clock, sim } = armedSim();
    execOK(sim, cabinet('DOOR_OPEN'));
    execOK(sim, cabinet('METER_POWER', { value: true }));
    execOK(sim, cabinet('METER_NEXT'));
    execOK(sim, cabinet('METER_NEXT'));
    execOK(sim, cabinet('METER_PREV'));
    clock.advance(100);
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
  });

  test('再储能途中电气事实变化（投切开关）仍按 V07 取消旧完成事件', () => {
    const { clock, sim } = armedSim();
    execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    clock.advance(100);
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
  });

  test('再储能途中合闸位置变化（分闸）不写回弹簧', () => {
    const { clock, sim } = armedSim();
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    clock.advance(100);
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
  });

  test('保存恢复：翻过仪表页后待完成再储能仍在快照中，恢复后按剩余时间完成', () => {
    const clock = new ManualClock();
    const runner = new ScenarioRunner({
      topology, rules, clock, deviceProfiles: motorProfiles,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');

    // CABINET_CONTROL 会推进全局 stateVersion，但不改变电气事实
    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'METER_POWER', value: true } });
    execOK(runner, { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'METER_NEXT' } });
    const snapshot = runner.exportSession() as any;
    expect(snapshot.recharges.map((r: any) => r.breakerId)).toContain('1AA0');

    const restoredClock = new ManualClock();
    const restored = new ScenarioRunner({
      topology, rules, clock: restoredClock, deviceProfiles: motorProfiles,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
    restored.restoreSession(snapshot);
    restoredClock.advance(100);
    expect(restored.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
  });
  test('MCH 电机故障只停自动再储能，手动储能仍可完成（F-03）', () => {
    const clock = new ManualClock();
    const runner = new ScenarioRunner({
      topology, rules, clock, deviceProfiles: motorProfiles,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    expect(runner.injectDeviceFault('1AA0', 'chargeMotor', 'SYSTEM').success).toBe(true);
    expect(runner.getDeviceSymptoms('1AA0')[0].symptom).toContain('储能状态未出现预期变化');
    expect(runner.getDeviceSymptoms('1AA0')[0].symptom).not.toContain('手动储能手柄仍可用');

    // 手动储能通道不受 MCH 故障影响
    expect(runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' }).success).toBe(true);
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');

    // 合闸耗能后，电机再储能不应完成
    expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(true);
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
    clock.advance(200);
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
  });
});
