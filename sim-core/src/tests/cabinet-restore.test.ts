/**
 * C-04 会话保存/恢复：机构中间态
 *
 * 覆盖插柄中、转动半程、取柄中、储能 3/4、钥匙拔出位、锁牌准备态的保存恢复，
 * 以及 schema 1 与坏快照被拒绝且不破坏当前会话。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { Action, RulesConfig, TopologyConfig } from '../types';

describe('C-04 机构中间态保存恢复', () => {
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

  function execOK(runner: ScenarioRunner, action: Action | any) {
    const r = runner.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  function cabinet(operation: string, deviceId = '1AA0', extra: Record<string, unknown> = {}): any {
    return { type: 'CABINET_CONTROL', deviceId, payload: { operation, ...extra } };
  }

  /** 保存 → 新运行器恢复 → 返回恢复后的运行器 */
  function roundTrip(runner: ScenarioRunner): ScenarioRunner {
    const snapshot = runner.exportSession();
    const restored = makeRunner();
    restored.restoreSession(snapshot);
    return restored;
  }

  test('插柄中保存恢复：逻辑阶段保留，恢复后可继续到收管，不永久占用工具', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, cabinet('RACK_INSERT'));
    expect(runner.getState().cabinets!['1AA0'].racking.toolMotion).toBe('INSERTING');

    const restored = roundTrip(runner);
    const r = restored.getState().cabinets!['1AA0'].racking;
    expect(r.toolMotion).toBe('INSERTING');
    expect(r.handleInserted).toBe(true);

    execOK(restored, cabinet('RACK_READY'));
    execOK(restored, cabinet('RACK_REMOVE'));
    expect(restored.getState().cabinets!['1AA0'].racking.toolMotion).toBe('RETURNING');
    execOK(restored, cabinet('RACK_STOWED'));
    expect(restored.getState().cabinets!['1AA0'].racking.toolMotion).toBe('STORED');
  });

  test('转动半程保存恢复：不回到起点，继续转动可正常到档', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, cabinet('RACK_INSERT'));
    execOK(runner, cabinet('RACK_READY'));
    execOK(runner, cabinet('RACK_PULL', '1AA0', { amount: 6 }));
    execOK(runner, cabinet('RACK_RELEASE'));
    execOK(runner, cabinet('RACK_TURN', '1AA0', { direction: 'CCW', amount: 90 }));
    expect(runner.getState().cabinets!['1AA0'].racking.phase).toBe('ROTATING');

    const restored = roundTrip(runner);
    const half = restored.getState().cabinets!['1AA0'].racking;
    expect(half.phase).toBe('ROTATING');
    expect(half.rotationDeg).toBeCloseTo(90);

    execOK(restored, cabinet('RACK_TURN', '1AA0', { direction: 'CCW', amount: 90 }));
    expect(restored.getState().cabinets!['1AA0'].racking.phase).toBe('POSITION_STOP');
    expect(restored.getState().breakers['1AA0'].pos).toBe('TEST');
  });

  test('取柄中保存恢复：仍在收管途中，收管后可再次插柄', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, cabinet('RACK_INSERT'));
    execOK(runner, cabinet('RACK_READY'));
    execOK(runner, cabinet('RACK_REMOVE'));

    const restored = roundTrip(runner);
    expect(restored.getState().cabinets!['1AA0'].racking.toolMotion).toBe('RETURNING');
    execOK(restored, cabinet('RACK_STOWED'));
    execOK(restored, cabinet('RACK_INSERT'));
    expect(restored.getState().cabinets!['1AA0'].racking.toolMotion).toBe('INSERTING');
  });

  test('储能 3/4 保存恢复：已完成次数保留，第 4 次完整回程才提交储能', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    for (let i = 0; i < 3; i++) {
      execOK(runner, cabinet('CHARGE_PULL', '1AA0', { amount: 1 }));
      execOK(runner, cabinet('CHARGE_RETURN'));
    }
    expect(runner.getState().cabinets!['1AA0'].strokes).toBe(3);
    const springBefore = runner.getState().breakers['1AA0'].spring_energy;

    const restored = roundTrip(runner);
    expect(restored.getState().cabinets!['1AA0'].strokes).toBe(3);
    expect(restored.getState().breakers['1AA0'].spring_energy).toBe(springBefore);

    execOK(restored, cabinet('CHARGE_PULL', '1AA0', { amount: 1 }));
    execOK(restored, cabinet('CHARGE_RETURN'));
    expect(restored.getState().cabinets!['1AA0'].strokes).toBe(0);
    expect(restored.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
  });

  test('钥匙拔出位保存恢复：阶段保留，可正常拔出并回到操作员', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, cabinet('KEY_RELEASE', '1AA0', { keyId: 'KEY_T1_LINK' }));
    expect(runner.getState().cabinets!['1AA0'].keyStage).toBe('release');

    const restored = roundTrip(runner);
    expect(restored.getState().cabinets!['1AA0'].keyStage).toBe('release');
    execOK(restored, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' });
    expect(restored.getState().keys['KEY_T1_LINK'].location).toBe('OPERATOR');
    expect(restored.getState().cabinets!['1AA0'].keyStage).toBe('idle');
  });

  test('锁牌准备态保存恢复：准备态保留，合闸仍被拒绝，取消后可合闸', () => {
    const runner = makeRunner();
    execOK(runner, cabinet('DOOR_OPEN', '3AA6'));
    execOK(runner, cabinet('LOCK_PREPARE', '3AA6'));
    expect(runner.getState().cabinets!['3AA6'].lockPrepared).toBe(true);

    const restored = roundTrip(runner);
    expect(restored.getState().cabinets!['3AA6'].lockPrepared).toBe(true);
    const blocked = restored.executeAction({ type: 'BREAKER_CLOSE', breakerId: '3AA6' });
    expect(blocked.success).toBe(false);
    expect(blocked.error).toContain('锁牌准备中');

    execOK(restored, cabinet('CANCEL', '3AA6'));
    expect(restored.getState().cabinets!['3AA6'].lockPrepared).toBe(false);
  });

  test('schema 1 快照被明确拒绝，当前会话状态不变', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    const snapshot: any = runner.exportSession();
    const before = JSON.stringify(runner.getState());

    const legacy = JSON.parse(JSON.stringify(snapshot));
    legacy.schemaVersion = 1;
    expect(() => runner.restoreSession(legacy)).toThrow(/schema 版本不兼容/);
    expect(JSON.stringify(runner.getState())).toBe(before);
  });

  test('坏机构快照被拒绝，且不覆盖当前会话', () => {
    const runner = makeRunner();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, cabinet('DOOR_OPEN'));
    execOK(runner, cabinet('RACK_INSERT'));
    const snapshot: any = runner.exportSession();
    const before = JSON.stringify(runner.getState());

    const broken = JSON.parse(JSON.stringify(snapshot));
    broken.state.cabinets['1AA0'].racking.toolMotion = 'FLYING';
    expect(() => runner.restoreSession(broken)).toThrow(/机构快照损坏/);
    expect(JSON.stringify(runner.getState())).toBe(before);

    const brokenPos = JSON.parse(JSON.stringify(snapshot));
    brokenPos.state.cabinets['1AA0'].racking.currentPosition = 'TEST';
    expect(() => runner.restoreSession(brokenPos)).toThrow(/位置不一致/);
    expect(JSON.stringify(runner.getState())).toBe(before);
  });
});

test('灯检作为瞬时输出在恢复时释放，存档副本不被改写', () => {
  const loader = new ConfigLoader('./config-data');
  const config = { topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') };
  const runner = new ScenarioRunner(config);
  const snapshot = runner.exportSession();
  snapshot.state.cabinets!['1AA0'].indicatorTest = true;
  runner.restoreSession(snapshot);
  expect(runner.getState().cabinets!['1AA0'].indicatorTest).toBe(false);
  expect(snapshot.state.cabinets!['1AA0'].indicatorTest).toBe(true);
  runner.stop();
});
