/**
 * Batch C Acceptance Tests（V14 / V15 / V17-内核侧）
 *   V14 零操作不通过；转供后未恢复不通过；恢复后破坏终态不通过；合法替代路径可通过
 *   V15 S1 完整退出-转供-恢复全流程
 *   V17 考核上下文学员注入教员命令被核心拒绝；教员命令在演示/练习正常
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { recoverServices } from './helpers/serviceRecovery';
import { Action, Scenario, TopologyConfig, RulesConfig, SourceType } from '../types';

describe('Batch C Acceptance（I3-01 / I3-02 / I3-05）', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function execOK(sim: ScenarioRunner, action: any): any {
    const r = sim.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  function connect(sim: ScenarioRunner, id: string): void {
    const b = sim.getState().breakers[id];
    if (b.contact === 'CLOSED' && b.pos === 'CONNECTED') return;
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: id });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: id });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: id });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: id });
  }

  /** S1 标准全流程（含钥匙转移）：转供 → 恢复 */
  function s1FullFlow(sim: ScenarioRunner): void {
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(sim, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(sim.submitCheck('STEP_ISOLATE_CHECK').accepted).toBe(true);
    execOK(sim, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' });
    connect(sim, '1AA5');
    execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    expect(sim.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_TRANSFER_CONFIRM' }).accepted).toBe(true);

    // 恢复
    execOK(sim, { type: 'SWITCH_OPEN', switchId: '2AA5' });
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA5' });
    execOK(sim, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA5' });
    execOK(sim, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(sim.submitCheck('STEP_RESTORE_CHECK').accepted).toBe(true);
    recoverServices(sim);
  }

  // ============ V14 ============

  test('V14a：S1 零操作不得通过（终态目标按现态检查）', () => {
    const scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
    const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: loader.loadServiceMap() });
    expect(runner.isComplete()).toBe(false);
    const byId = Object.fromEntries(runner.checkObjectives().map(o => [o.id, o.passed]));
    expect(byId['OBJ4']).toBe(false); // 终态：1AA0 应恢复 CONNECTED+CLOSED
    expect(byId['OBJ5']).toBe(false); // 终态：BUS1 应由 T1 供电
  });

  test('V14b：转供完成后未恢复不得通过（瞬时达标不保留成功）', () => {
    const scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
    const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: loader.loadServiceMap() });
    runner.start();

    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' });
    execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(runner, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' });
    expect(runner.submitCheck('STEP_ISOLATE_CHECK').accepted).toBe(true);
    connect(runner, '1AA5');
    execOK(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_TRANSFER_CONFIRM' }).accepted).toBe(true);
    expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T2);

    // 转供证据目标已达成（锁存），但恢复终态未达成
    const byId = Object.fromEntries(runner.checkObjectives().map(o => [o.id, o.passed]));
    expect(byId['OBJ1']).toBe(true); // BUS1 曾由 T2 供电（过程证据，锁存）
    expect(byId['OBJ3']).toBe(true); // 1AA0 曾摇出（过程证据，锁存）
    expect(byId['OBJ4']).toBe(false); // 终态：1AA0 尚未恢复
    expect(byId['OBJ5']).toBe(false); // 终态：BUS1 现由 T2 而非 T1
    expect(runner.isComplete()).toBe(false);

    runner.stop();
  });

  test('V14c：恢复完成后通过；随后破坏终态立即失败', () => {
    const scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
    const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: loader.loadServiceMap() });
    runner.start();
    s1FullFlow(runner);

    expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T1);
    expect(runner.isComplete()).toBe(true);

    // 破坏终态：再次分闸 1AA0 → 终态目标按现态立即失败
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    expect(runner.isComplete()).toBe(false);
    const byId = Object.fromEntries(runner.checkObjectives().map(o => [o.id, o.passed]));
    expect(byId['OBJ4']).toBe(false); // 1AA0 不再是 CONNECTED+CLOSED
    expect(byId['OBJ5']).toBe(false); // BUS1 不再由 T1 供电

    runner.stop();
  });

  test('V14d：合法替代路径（转供不经钥匙/挂牌步骤）同样可完成', () => {
    const scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
    const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: loader.loadServiceMap() });
    runner.start();

    // 替代路径：KEY_T1_LINK 为 warn 档，跳过钥匙步骤（教学上提示但不阻断）
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(runner.submitCheck('STEP_ISOLATE_CHECK').accepted).toBe(true);
    connect(runner, '1AA5');
    execOK(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_TRANSFER_CONFIRM' }).accepted).toBe(true);

    execOK(runner, { type: 'SWITCH_OPEN', switchId: '2AA5' });
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA5' });
    execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });

    expect(runner.submitCheck('STEP_RESTORE_CHECK').accepted).toBe(true);
    recoverServices(runner);
    expect(runner.isComplete()).toBe(true);
    runner.stop();
  });

  // ============ V15 ============

  test('V15：S1 全流程完整验收（阶段来源、隔离点、终态）', () => {
    const scenario = loader.loadScenario('S1_T1_MAINT_TO_T2');
    const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: loader.loadServiceMap() });
    runner.start();

    // 阶段1 初始：BUS1 ← T1
    expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T1);
    // 阶段2 转供后：BUS1 ← T2，隔离点 1AA0=DISCONNECTED
    s1FullFlow(runner);
    // 阶段3 恢复后：BUS1 ← T1，1AA0 恢复
    expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T1);
    expect(runner.getState().breakers['1AA0'].pos).toBe('CONNECTED');
    expect(runner.submitCheck('STEP_RESTORE_CHECK').accepted).toBe(true);
    recoverServices(runner);
    expect(runner.isComplete()).toBe(true);
    runner.stop();
  });

  // ============ V17 考核权限（内核侧） ============

  test('V17：考核模式学员注入教员命令被拒；演示/练习下教员命令正常', () => {
    const scenario = loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');

    const exam = new ScenarioRunner({ topology, rules, scenario, mode: 'exam' });
    exam.start();
    const injected = exam.executeAction({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
    expect(injected.success).toBe(false);
    expect(injected.reasonCode).toBe('MODE_FORBIDDEN');
    exam.stop();

    const practice = new ScenarioRunner({ topology, rules, scenario, mode: 'practice' });
    practice.start();
    const system = practice.executeAction({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } }, 'SYSTEM');
    expect(system.success).toBe(true);
    expect(practice.getState().gen.ready).toBe(true);
    practice.stop();
  });
});
