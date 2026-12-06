/**
 * I-02 S2 闭环：T4 检修 → T3 转供 BUS4 → 恢复原运行方式
 * 走完整“退出运行 → 隔离 → 转供 → 恢复”，并逐段提交检查。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, SourceType, TopologyConfig } from '../types';

describe('I-02 S2 转供闭环', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function runner(): ScenarioRunner {
    return new ScenarioRunner({ topology, rules, scenario: loader.loadScenario('S2_T4_MAINT_TO_T3') });
  }

  function execOK(r: ScenarioRunner, action: any) {
    const result = r.executeAction(action);
    if (!result.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${result.error}`);
    return result;
  }

  test('隔离 T4 → T3 转供 BUS4 → 恢复 T4，全程可完成', () => {
    const r = runner();
    r.start();
    expect(r.getState().nodes['BUS4'].source).toBe(SourceType.T4);

    // 1. 退出运行并隔离 4AA0
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '4AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '4AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '4AA0' });
    expect(r.getState().breakers['4AA0'].pos).toBe('DISCONNECTED');
    expect(r.submitCheck('ISO_4AA0').accepted).toBe(true);
    expect(r.getState().nodes['BUS4'].energized).toBe(false);

    // 2. 摘牌并投入母联（3AA6 是 T3 侧，4AA6 是 T4 侧）
    execOK(r, { type: 'LOTO_REMOVE', breakerId: '3AA6' });
    for (const id of ['3AA6', '4AA6']) {
      execOK(r, { type: 'BREAKER_RACK_IN', breakerId: id });
      execOK(r, { type: 'BREAKER_RACK_IN', breakerId: id });
      execOK(r, { type: 'BREAKER_CHARGE', breakerId: id });
      execOK(r, { type: 'BREAKER_CLOSE', breakerId: id });
    }
    expect(r.getState().nodes['BUS4'].energized).toBe(true);
    expect(r.getState().nodes['BUS4'].source).toBe(SourceType.T3);
    expect(r.submitCheck('TRANSFER_4').accepted).toBe(true);

    // 3. 恢复：退出母联、恢复挂牌、投入 4AA0
    for (const id of ['4AA6', '3AA6']) {
      execOK(r, { type: 'BREAKER_OPEN', breakerId: id });
      execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: id });
      execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: id });
    }
    execOK(r, { type: 'LOTO_ATTACH', breakerId: '3AA6' });
    for (let i = 0; i < 2; i++) execOK(r, { type: 'BREAKER_RACK_IN', breakerId: '4AA0' });
    execOK(r, { type: 'BREAKER_CHARGE', breakerId: '4AA0' });
    execOK(r, { type: 'BREAKER_CLOSE', breakerId: '4AA0' });

    expect(r.getState().breakers['4AA0'].pos).toBe('CONNECTED');
    expect(r.getState().breakers['4AA0'].contact).toBe('CLOSED');
    expect(r.getState().nodes['BUS4'].energized).toBe(true);
    expect(r.getState().nodes['BUS4'].source).toBe(SourceType.T4);
    expect(r.submitCheck('RESTORE_4AA0').accepted).toBe(true);

    // 结束状态：母联分闸、钥匙与工具归位、无违规
    expect(r.getState().breakers['3AA6'].contact).toBe('OPEN');
    expect(r.getState().breakers['4AA6'].contact).toBe('OPEN');
    expect(r.getState().breakers['3AA6'].tag_LOTO).toBe('ON');
    expect(r.getViolations()).toHaveLength(0);
    expect(r.isComplete()).toBe(true);
    r.stop();
  });
});
