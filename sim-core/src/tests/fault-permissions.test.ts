/**
 * F-01 教学情境入口权限与合法性
 *
 *  - 考核模式下学员不能注入/清除情境（内核拒绝，不只是界面隐藏）
 *  - 未知设备、空检查项不能返回“检查成功”
 */

import { ConfigLoader } from '../config';
import { TrainingSession } from '../engine/TrainingSession';
import { RulesConfig, TopologyConfig } from '../types';

describe('F-01 情境注入与检查权限', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function session(mode: 'practice' | 'exam'): TrainingSession {
    return new TrainingSession({
      topology, rules,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      mode
    });
  }

  test('考核模式下学员注入情境被内核拒绝', () => {
    const s = session('exam');
    const result = s.runner.injectDeviceFault('1AA0', 'protection', 'TRAINEE');
    expect(result.success).toBe(false);
    expect(result.message).toContain('考核模式');
    s.destroy();
  });

  test('考核模式下学员清除情境被内核拒绝', () => {
    const s = session('exam');
    const result = s.runner.clearDeviceFault('1AA0', 'TRAINEE');
    expect(result.success).toBe(false);
    expect(result.message).toContain('考核模式');
    s.destroy();
  });

  test('练习模式可注入，注入后故障持续存在', () => {
    const s = session('practice');
    const injected = s.runner.injectDeviceFault('1AA0', 'protection', 'SYSTEM');
    expect(injected.success).toBe(true);
    const symptoms = s.runner.getDeviceSymptoms('1AA0');
    expect(symptoms.length).toBe(1);
    expect(symptoms[0].checks.length).toBeGreaterThan(0);
    s.destroy();
  });

  test('未知设备不返回虚假的检查成功', () => {
    const s = session('practice');
    const result = s.runner.checkDeviceFault('NOT_A_DEVICE', 'read-protection');
    expect(result.success).toBe(false);
    expect(result.message).toContain('设备不存在');
    s.destroy();
  });

  test('空检查项被拒绝；正常设备反馈可观察指示，不泄露故障真值', () => {
    const s = session('practice');
    const empty = s.runner.checkDeviceFault('1AA0', '');
    expect(empty.success).toBe(false);

    const none = s.runner.checkDeviceFault('1AA0', 'read-protection');
    expect(none.success).toBe(true);
    expect(none.message).toContain('保护指示');
    expect(none.message).not.toContain('无持续故障');
    s.destroy();
  });

  test('未知检查项不能生成诊断证据，未知设备不能报告排故成功', () => {
    const s = session('practice');
    expect(s.runner.checkDeviceFault('1AA0', 'invented-check').success).toBe(false);
    s.runner.injectDeviceFault('1AA0', 'protection');
    expect(s.runner.checkDeviceFault('1AA0', 'invented-check').success).toBe(false);
    expect(s.runner.clearDeviceFault('1AA0').success).toBe(false);
    expect(s.runner.getDeviceSymptoms('1AA0')).toHaveLength(1);
    expect(s.runner.clearDeviceFault('NOT_A_DEVICE').success).toBe(false);
    s.destroy();
  });

  test('考核学员不能通过仪表命令注入显示电源或电池状态', () => {
    const s = session('exam');
    for (const operation of ['METER_POWER', 'METER_BATTERY'] as const) {
      const result = s.runner.executeAction({ type:'CABINET_CONTROL',deviceId:'1AA0',payload:{operation,value:operation==='METER_POWER'?true:'ABSENT'} });
      expect(result.success).toBe(false);
      expect(result.reasonCode).toBe('MODE_FORBIDDEN');
      expect(s.runner.checkRules({ type:'CABINET_CONTROL',deviceId:'1AA0',payload:{operation,value:operation==='METER_POWER'?true:'ABSENT'} }).allowed).toBe(false);
    }
    s.destroy();
  });
});
