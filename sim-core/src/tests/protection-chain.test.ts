/**
 * F-02 保护脱扣 → 检查 → 机械复位 → 保护指示复位 → 持续故障拒合 → 排故 → 恢复
 */

import { ConfigLoader } from '../config';
import { TrainingSession } from '../engine/TrainingSession';
import { RulesConfig, TopologyConfig } from '../types';

describe('F-02 保护脱扣与复位链', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function practice(): TrainingSession {
    return new TrainingSession({
      topology, rules,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      mode: 'practice'
    });
  }

  test('脱扣后两种复位分离，持续故障未排除前拒绝合闸', () => {
    const s = practice();
    const runner = s.runner;

    // 1. 注入保护情境 → 设备脱扣
    expect(runner.injectDeviceFault('1AA0', 'protection', 'SYSTEM').success).toBe(true);
    let b = runner.getState().breakers['1AA0'];
    expect(b.contact).toBe('OPEN');
    expect(b.trip_state).toBe('TRIPPED');
    expect(b.protection_indication).toBe('TRIPPED');

    // 2. 持续故障未排除：合闸被拒
    const blocked = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(blocked.success).toBe(false);
    expect(blocked.reasonCode).toBe('ACTIVE_FAULT');

    // 3. 机械复位：只清机械脱扣，保护指示与故障保留
    const reset = runner.executeAction({ type: 'RESET_TRIP', breakerId: '1AA0' });
    expect(reset.success).toBe(true);
    b = runner.getState().breakers['1AA0'];
    expect(b.trip_state).not.toBe('TRIPPED');
    expect(b.protection_indication).toBe('TRIPPED');
    expect(runner.getDeviceSymptoms('1AA0').length).toBe(1);

    // 4. 机械复位后仍不能合闸（故障是持续的）
    const stillBlocked = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(stillBlocked.success).toBe(false);

    // 5. 保护指示复位：只清指示，不清故障、不自动合闸
    expect(runner.executeAction({ type: 'RESET_PROTECTION', breakerId: '1AA0' }).success).toBe(true);
    b = runner.getState().breakers['1AA0'];
    expect(b.protection_indication).toBe('NORMAL');
    expect(b.contact).toBe('OPEN');
    expect(runner.getDeviceSymptoms('1AA0').length).toBe(1);
    expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(false);

    // 6. 检查入口能给出与现象一致的结论
    const checked = runner.checkDeviceFault('1AA0', 'read-protection');
    expect(checked.success).toBe(true);
    expect(checked.message).toContain('告警记录');

    // 7. 排除故障后才可恢复运行
    expect(runner.clearDeviceFault('1AA0', 'SYSTEM').success).toBe(true);
    expect(runner.getDeviceSymptoms('1AA0').length).toBe(0);
    // 排故后仍须满足储能等运行条件：脱扣已放掉合闸弹簧
    expect(runner.getState().breakers['1AA0'].spring_energy).not.toBe('CHARGED');
    expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(false);
    expect(runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' }).success).toBe(true);
    const closed = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(closed.success).toBe(true);
    expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');

    s.destroy();
  });

  test('复位不会删掉脱扣历史与故障记录', () => {
    const s = practice();
    const runner = s.runner;
    runner.injectDeviceFault('1AA0', 'protection', 'SYSTEM');
    runner.executeAction({ type: 'RESET_TRIP', breakerId: '1AA0' });
    runner.executeAction({ type: 'RESET_PROTECTION', breakerId: '1AA0' });
    // 现象仍可查询，说明复位不等于排故
    expect(runner.getDeviceSymptoms('1AA0').length).toBe(1);
    // 复位动作本身进入操作日志（可复盘）
    const types = runner.getOperationLog().map(entry => entry.action.type);
    expect(types).toEqual(expect.arrayContaining(['RESET_TRIP', 'RESET_PROTECTION']));
    s.destroy();
  });
});
