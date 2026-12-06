/**
 * Batch F Acceptance Tests（V25）
 *   V25 重放相同事件 → 成绩一致；重复送达评分事件 → 不重复扣分，关键错误仍影响通过
 */

import { ConfigLoader } from '../config';
import { AssessmentEngine } from '../engine/AssessmentEngine';
import { ReplayEngine } from '../engine/ReplayEngine';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';

describe('Batch F Acceptance（I6-01 / I6-03）', () => {
  let loader: ConfigLoader;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
  });

  test('V25a：同一事件重复送达不重复扣分；关键错误使通过判定失败', () => {
    const engine = new AssessmentEngine({
      startScore: 100,
      criticalRuleIds: ['G1_NO_PARALLEL_T12'],
      passScore: 60
    });

    const event = {
      eventId: 'evt-001',
      type: 'VIOLATION' as const,
      category: 'interlock' as const,
      refId: 'G1_NO_PARALLEL_T12',
      penalty: 10,
      timestamp: Date.now()
    };

    expect(engine.submit(event)).toBe(true);
    const r1 = engine.result(true);
    expect(r1.score).toBe(90);

    // 重复送达：不计分
    expect(engine.submit(event)).toBe(false);
    expect(engine.result(true).score).toBe(90);

    // 关键错误命中：分数够也不通过
    expect(r1.passed).toBe(false);
    expect(r1.failureReasons[0]).toContain('关键错误');

    // 必要条件不满足 → 不通过
    const clean = new AssessmentEngine({ startScore: 100 });
    expect(clean.result(false).passed).toBe(false);
    expect(clean.result(false).failureReasons).toContain('必要条件未全部满足（终态目标未达成）');

    // 无关键错误 + 分数够 + 必要条件满足 → 通过
    expect(clean.result(true).passed).toBe(true);
  });

  test('V25b：类别扣分上限生效', () => {
    const engine = new AssessmentEngine({
      startScore: 100,
      categoryPenaltyCaps: { interlock: 20 }
    });
    for (let i = 0; i < 5; i++) {
      engine.submit({
        eventId: `evt-${i}`,
        type: 'VIOLATION',
        category: 'interlock',
        refId: 'SOME_RULE',
        penalty: 10,
        timestamp: Date.now()
      });
    }
    // 上限 20：5 次 ×10 只扣 20
    expect(engine.result(true).score).toBe(80);
  });

  test('V25c：恢复会话后评分延续且不二次扣分', () => {
    const engine = new AssessmentEngine({ startScore: 100 });
    engine.submit({ eventId: 'e1', type: 'VIOLATION', category: 'interlock', refId: 'R', penalty: 10, timestamp: 0 });

    const saved = engine.exportState();
    const restored = new AssessmentEngine({ startScore: 100 });
    restored.restoreState(saved);
    // 恢复后重复送达同一事件：不扣
    expect(restored.submit({ eventId: 'e1', type: 'VIOLATION', category: 'interlock', refId: 'R', penalty: 10, timestamp: 0 })).toBe(false);
    expect(restored.result(true).score).toBe(90);
  });

  test('V25d：确定性重放——同一输入两次重放最终摘要一致；不同输入不一致', () => {
    const replay = new ReplayEngine(loader);

    const steps = [
      {},
      { action: { type: 'BREAKER_OPEN', breakerId: '1AA0' } as any },
      { action: { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any },
      { action: { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as any },
      { action: { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as any },
      { action: { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any },
      { action: { type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as any },
      { action: { type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as any },
      { action: { type: 'BREAKER_CHARGE', breakerId: '1AA5' } as any },
      { action: { type: 'BREAKER_CLOSE', breakerId: '1AA5' } as any },
      { action: { type: 'SWITCH_CLOSE', switchId: '2AA5' } as any }
    ];
    const input = { scenarioId: 'S1_T1_MAINT_TO_T2', configVersion: new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'), clock: new ManualClock(), deviceProfiles: loader.loadDeviceProfiles(loader.loadTopology()) ?? undefined, serviceMap: loader.loadServiceMap() ?? undefined }).getScenarioInfo().configVersion, steps };

    const { deterministic, first, second } = replay.verifyDeterminism(input);
    expect(first?.ok).toBe(true);
    expect(deterministic).toBe(true);
    expect(first!.finalState!.busSources['BUS1']).toBe('T2');
    expect(second!.finalState).toEqual(first!.finalState);

    // 不同输入（少一步合闸）→ 摘要不同
    const altered = { ...input, steps: steps.slice(0, steps.length - 1) };
    const other = replay.replay(altered);
    expect(JSON.stringify(other.finalState)).not.toBe(JSON.stringify(first!.finalState));
  });

  test('V25e：配置缺失时重放明确失败', () => {
    const replay = new ReplayEngine(loader);
    const bad = replay.replay({ scenarioId: 'NO_SUCH_SCENARIO', configVersion: 'x', steps: [] });
    expect(bad.ok).toBe(false);
    expect(bad.failureReason).toContain('配置缺失');
  });
});
