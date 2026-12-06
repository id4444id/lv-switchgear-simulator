/**
 * F-04 故障与复盘事件：注入/检查/清除都进操作日志；
 * 未做检查不能“点一下清故障”；保存恢复后故障与诊断要求仍在。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('F-04 故障与复盘事件', () => {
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

  const events = (r: ScenarioRunner) => r.getOperationLog().filter(e => ['FAULT_INJECT', 'FAULT_CHECK', 'FAULT_CLEAR'].includes(e.action.type as string));

  test('未做现场检查不能排除持续故障（不能靠点按钮冒充诊断）', () => {
    const r = runner();
    expect(r.injectDeviceFault('1AA0', 'protection', 'SYSTEM').success).toBe(true);

    const early = r.clearDeviceFault('1AA0', 'SYSTEM');
    expect(early.success).toBe(false);
    expect(early.message).toContain('现场检查');
    expect(r.getDeviceSymptoms('1AA0')).toHaveLength(1);

    const log = events(r);
    expect(log.map(e => e.action.type)).toContain('FAULT_INJECT');
    expect(log.some(e => (e.action.type as string) === 'FAULT_CLEAR' && e.result === 'BLOCKED')).toBe(true);
  });

  test('检查之后可以排除，注入/检查/清除都进复盘事件', () => {
    const r = runner();
    r.injectDeviceFault('1AA0', 'protection', 'SYSTEM');
    // 持续故障期间合闸被拒，复盘要能解释原因
    expect(r.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(false);
    expect(r.checkDeviceFault('1AA0', 'read-protection').success).toBe(true);
    const cleared = r.clearDeviceFault('1AA0', 'SYSTEM');
    expect(cleared.success).toBe(true);
    expect(r.getDeviceSymptoms('1AA0')).toHaveLength(0);

    const kinds = events(r).map(e => e.action.type as string);
    expect(kinds).toEqual(expect.arrayContaining(['FAULT_INJECT', 'FAULT_CHECK', 'FAULT_CLEAR']));
    // 复盘能解释“为什么之前拒合”
    const closeDeny = r.getOperationLog().find(e => e.result === 'BLOCKED' && (e.denyReason ?? '').includes('合闸'));
    expect(closeDeny).toBeTruthy();
    expect(closeDeny!.denyReason).toContain('保护动作后不能合闸');
  });

  test('保存恢复后故障仍在、诊断要求仍在', () => {
    const r = runner();
    r.injectDeviceFault('1AA0', 'protection', 'SYSTEM');
    const snapshot = r.exportSession();

    const restored = runner();
    restored.restoreSession(snapshot);
    expect(restored.getDeviceSymptoms('1AA0')).toHaveLength(1);

    // 恢复后仍不能跳过检查直接清
    const early = restored.clearDeviceFault('1AA0', 'SYSTEM');
    expect(early.success).toBe(false);

    expect(restored.checkDeviceFault('1AA0', 'observe-indicator').success).toBe(true);
    expect(restored.clearDeviceFault('1AA0', 'SYSTEM').success).toBe(true);
  });
});
