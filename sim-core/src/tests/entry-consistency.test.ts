/**
 * L-01 跨入口一致：预览（checkRules，UI 按钮禁用依据）与提交（executeAction）
 * 对同一个动作必须给出一致结论；同一物理状态不因入口不同而放行/拦截不同。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { Action, RulesConfig, TopologyConfig } from '../types';

describe('L-01 预览与提交同口径', () => {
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

  function execOK(r: ScenarioRunner, action: Action | any) {
    const result = r.executeAction(action);
    if (!result.success) throw new Error(`准备步骤失败 ${JSON.stringify(action)}: ${result.error}`);
    return result;
  }

  function op(operation: string, extra: Record<string, unknown> = {}, deviceId = '1AA0'): any {
    return { type: 'CABINET_CONTROL', deviceId, payload: { operation, ...extra } };
  }

  /** 预览说行就该能提交；预览说不行，提交也必须被拒 */
  function expectConsistent(r: ScenarioRunner, action: any, label: string) {
    const preview = r.checkRules(action as Action);
    const committed = r.executeAction(action);
    const committedAllowed = committed.success;
    expect({ label, preview: preview.allowed, committed: committedAllowed })
      .toEqual({ label, preview: preview.allowed, committed: preview.allowed });
    if (!preview.allowed) expect(preview.message).toBeTruthy();
    return { preview, committed };
  }

  test('正常可合闸：预览与提交都放行', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    const { preview, committed } = expectConsistent(r, { type: 'BREAKER_CLOSE', breakerId: '1AA0' }, 'closed-ready');
    expect(preview.allowed).toBe(true);
    expect(committed.success).toBe(true);
  });

  test('摇柄在孔内：预览与提交都拒绝合闸', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(r, op('DOOR_OPEN'));
    execOK(r, op('RACK_INSERT'));
    execOK(r, op('RACK_READY'));
    const { preview, committed } = expectConsistent(r, { type: 'BREAKER_CLOSE', breakerId: '1AA0' }, 'tool-in-hole');
    expect(preview.allowed).toBe(false);
    expect(committed.error).toContain('摇柄');
  });

  test('储能手柄未回程：预览与提交都拒绝合闸', () => {
    const r = makeRunner();
    // 不预先储能：分闸后弹簧为未储能，才能下压手柄
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, op('DOOR_OPEN'));
    execOK(r, op('CHARGE_PULL', { amount: 0.5 }));
    const { preview, committed } = expectConsistent(r, { type: 'BREAKER_CLOSE', breakerId: '1AA0' }, 'pulled');
    expect(preview.allowed).toBe(false);
    expect(committed.error).toContain('储能手柄');
  });

  test('钥匙在拔出位：预览与提交都拒绝合闸', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(r, op('DOOR_OPEN'));
    execOK(r, op('KEY_RELEASE', { keyId: 'KEY_T1_LINK' }));
    const { preview, committed } = expectConsistent(r, { type: 'BREAKER_CLOSE', breakerId: '1AA0' }, 'key-release');
    expect(preview.allowed).toBe(false);
    expect(committed.error).toContain('钥匙');
  });

  test('柜内操作同样一致：工具在孔内时关门被两边拒绝', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, op('DOOR_OPEN'));
    execOK(r, op('RACK_INSERT'));
    const { preview, committed } = expectConsistent(r, op('DOOR_CLOSE'), 'door-close-with-tool');
    expect(preview.allowed).toBe(false);
    expect(committed.success).toBe(false);
  });

  test('重复合闸：预览放行、提交为无变化，不产生第二次物理动作', () => {
    const r = makeRunner();
    const first = r.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(first.success).toBe(true);
    const preview = r.checkRules({ type: 'BREAKER_CLOSE', breakerId: '1AA0' } as Action);
    const second = r.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(preview.allowed).toBe(true);
    expect(second.success).toBe(true);
    expect(second.noChange).toBe(true);
  });
});
