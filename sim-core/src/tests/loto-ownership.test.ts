/**
 * G-02 作业号 / 责任角色 / 原因与牌面一致；错作业或错角色解除被拒；正确解除不自动合闸。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('G-02 挂牌作业归属', () => {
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

  /** 4AA0 摇到分离位，满足挂牌前置（OPEN + DISCONNECTED） */
  function isolate4AA0(r: ScenarioRunner) {
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '4AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '4AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '4AA0' });
    expect(r.getState().breakers['4AA0'].pos).toBe('DISCONNECTED');
  }

  test('挂牌记录作业号、角色与原因，牌面与记录一致', () => {
    const r = runner();
    isolate4AA0(r);
    execOK(r, {
      type: 'LOTO_ATTACH', breakerId: '4AA0',
      payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR', reason: 'T4 年度检修' }
    } as any);
    const record = r.getState().lotoRecords?.['4AA0'];
    expect(record).toMatchObject({ workId: 'WORK_T4_A', ownerRole: 'INSTRUCTOR', reason: 'T4 年度检修' });
    expect(r.getState().breakers['4AA0'].tag_LOTO).toBe('ON');
  });

  test('空作业号/空角色不能挂牌（不会悄悄落成默认值）', () => {
    const r = runner();
    isolate4AA0(r);
    const blankWork = r.executeAction({
      type: 'LOTO_ATTACH', breakerId: '4AA0',
      payload: { workId: '   ', role: 'TRAINEE' }
    } as any);
    expect(blankWork.success).toBe(false);
    expect(r.getState().breakers['4AA0'].tag_LOTO).not.toBe('ON');
    expect(r.getState().lotoRecords?.['4AA0']).toBeUndefined();
  });

  test('错角色解除被拒绝，锁牌与记录保持不变', () => {
    const r = runner();
    isolate4AA0(r);
    execOK(r, { type: 'LOTO_ATTACH', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR' } } as any);

    const wrongRole = r.executeAction({
      type: 'LOTO_REMOVE', breakerId: '4AA0',
      payload: { workId: 'WORK_T4_A', role: 'TRAINEE' }
    } as any);
    expect(wrongRole.success).toBe(false);
    expect(r.getState().breakers['4AA0'].tag_LOTO).toBe('ON');
    expect(r.getState().lotoRecords?.['4AA0']?.ownerRole).toBe('INSTRUCTOR');
  });

  test('正确作业与角色解除后不自动合闸', () => {
    const r = runner();
    isolate4AA0(r);
    execOK(r, { type: 'LOTO_ATTACH', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR' } } as any);
    execOK(r, { type: 'LOTO_REMOVE', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR' } } as any);

    const state = r.getState();
    expect(state.breakers['4AA0'].tag_LOTO).toBe('OFF');
    expect(state.lotoRecords?.['4AA0']).toBeUndefined();
    // 解除挂牌只解除闭锁，不替学员恢复送电
    expect(state.breakers['4AA0'].contact).toBe('OPEN');
    expect(state.breakers['4AA0'].pos).toBe('DISCONNECTED');
  });

  test('保存恢复后作业归属仍可校验', () => {
    const r = runner();
    isolate4AA0(r);
    execOK(r, { type: 'LOTO_ATTACH', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR' } } as any);
    const snapshot = r.exportSession();

    const restored = runner();
    restored.restoreSession(snapshot);
    expect(restored.getState().lotoRecords?.['4AA0']).toMatchObject({ workId: 'WORK_T4_A', ownerRole: 'INSTRUCTOR' });

    const wrongRole = restored.executeAction({
      type: 'LOTO_REMOVE', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'TRAINEE' }
    } as any);
    expect(wrongRole.success).toBe(false);

    execOK(restored, { type: 'LOTO_REMOVE', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR' } } as any);
    expect(restored.getState().breakers['4AA0'].tag_LOTO).toBe('OFF');
  });

  test('挂牌期间不能摇动本体（锁牌与本体位移的绑定保证）', () => {
    const r = runner();
    isolate4AA0(r);
    execOK(r, { type: 'LOTO_ATTACH', breakerId: '4AA0', payload: { workId: 'WORK_T4_A', role: 'INSTRUCTOR' } } as any);
    const rackIn = r.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA0' });
    expect(rackIn.success).toBe(false);
    expect(rackIn.error).toContain('挂牌');
    expect(r.getState().breakers['4AA0'].pos).toBe('DISCONNECTED');
  });
});
