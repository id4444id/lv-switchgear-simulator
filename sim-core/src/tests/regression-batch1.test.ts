/**
 * Regression Tests - Batch 1 (P0 fixes)
 * 每个用例对应评审报告中的一个已复现反例，修复后必须保持通过：
 *   P0-1 ATS 反送后的反向闭锁（通用多源冲突闸门，覆盖断路器/旋转开关/ATS）
 *   P0-2 规则求值异常 fail-closed + 加载时配置校验
 *   P0-3 脱扣未复位禁止合闸 + charged/spring_energy 统一
 *   P0-5 场景目标：零操作不得通过、S1/S3 可正确完成、后续违规撤销完成状态
 *   附加：钥匙管理器接线、未知动作拒绝、initState 字段归一化
 */

import { ConfigLoader } from '../config';
import { BrowserSimulation } from '../browser';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { recoverServices } from './helpers/serviceRecovery';
import { StateStore } from '../state';
import { RuleEngine } from '../engine/RuleEngine';
import { ATSAction, BreakerAction, RulesConfig, Scenario, SourceType, SwitchAction, TopologyConfig } from '../types';

describe('Batch 1 Regression (P0 fixes)', () => {
  let configLoader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    configLoader = new ConfigLoader('./config-data');
    topology = configLoader.loadTopology();
    rules = configLoader.loadRules();
  });

  /** 关闭钥匙 block 档的拓扑克隆：闸门/评分等非钥匙专项测试使用，保证用例只验证目标行为 */
  function warnKeysTopology(): TopologyConfig {
    return {
      ...topology,
      keys: (topology.keys ?? []).map(k => ({ ...k, enforcement: 'warn' as const }))
    };
  }

  /** 依次执行动作，任一步失败即抛错（模拟 probe 脚本的 execOK） */
  function execOK(sim: BrowserSimulation | ScenarioRunner, action: any): any {
    const r = sim.executeAction(action);
    if (!r.success) {
      throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    }
    return r;
  }

  /** 摇入（两段）→ 储能 → 合闸 */
  function connect(sim: BrowserSimulation | ScenarioRunner, breakerId: string): void {
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId });
  }

  /** 摇入（两段）→ 储能，返回合闸动作的结果（合闸可能被拒绝） */
  function prepareClose(sim: BrowserSimulation | ScenarioRunner, breakerId: string): any {
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId });
    return sim.executeAction({ type: 'BREAKER_CLOSE', breakerId } as BreakerAction);
  }

  // ============ P0-2 规则求值 fail-closed ============

  describe('P0-2 规则配置错误必须拒绝操作', () => {
    const brokenRule = {
      id: 'BROKEN_RULE',
      severity: 'BLOCK' as const,
      appliesTo: { deviceIds: ['1AA0'], actions: ['CLOSE'] },
      when: true,
      denyIf: { UNKNOWN_OPERATOR: [] },
      denyMessage: 'block'
    };

    test('未知运算符：构造期直接拒绝（fail-fast）', () => {
      expect(() => new RuleEngine({ rules: [brokenRule] } as unknown as RulesConfig)).toThrow(/未知运算符/);
      expect(() => new BrowserSimulation({ topology, rules: { rules: [brokenRule] } as unknown as RulesConfig })).toThrow(/未知运算符/);
    });

    test('求值异常漏网时兜底返回 configError，不允许操作（防纵深）', () => {
      // 模拟"通过静态校验但运行时求值崩溃"的漏网形态：构造空引擎后注入坏规则
      const engine = new RuleEngine({ rules: [] } as unknown as RulesConfig);
      (engine as any).rules = [brokenRule];

      const sim = new BrowserSimulation({ topology, rules });
      const result = engine.evaluate({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }, sim.getState());
      expect(result.allowed).toBe(false);
      expect(result.configError).toBe(true);
      expect(result.ruleId).toBe('RULE_CONFIG_ERROR');
    });

    test('配置损坏时 executeAction 返回失败且状态不变', () => {
      const sim = new BrowserSimulation({ topology, rules });
      // 先让设备层校验可通过（摇入+储能），再注入坏规则模拟配置损坏
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      (sim.getRuleEngine() as any).rules = [brokenRule];
      const before = sim.getState().breakers['1AA0'].contact;

      const result = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' } as BreakerAction);

      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('RULE_CONFIG_ERROR');
      expect(sim.getState().breakers['1AA0'].contact).toBe(before);
    });

    test('加载时校验：结构缺失 / 未知运算符 / 不存在的设备引用都在构造期报错', () => {
      const missing = { id: 'R', severity: 'BLOCK', appliesTo: { deviceIds: ['1AA0'], actions: ['CLOSE'] }, when: true, denyMessage: 'x' };
      expect(() => new RuleEngine({ rules: [missing] } as unknown as RulesConfig)).toThrow(/denyIf/);

      expect(() => new RuleEngine({ rules: [brokenRule] } as unknown as RulesConfig)).toThrow(/未知运算符/);

      const badRef = {
        id: 'BAD_REF', severity: 'BLOCK',
        appliesTo: { deviceIds: ['1AA0'], actions: ['CLOSE'] },
        when: true,
        denyIf: { '==': [{ var: 'state.breakers.NO_SUCH_DEVICE.contact' }, 'CLOSED'] },
        denyMessage: 'x'
      };
      expect(() => new RuleEngine({ rules: [badRef] } as unknown as RulesConfig, { topology })).toThrow(/不存在/);
    });

    test('求值失败（RULE_CONFIG_ERROR）必须使 NO_RULE_VIOLATION 目标失败', () => {
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: configLoader.loadServiceMap() });
      (runner as any).violations.push({
        timestamp: Date.now(),
        ruleId: 'RULE_CONFIG_ERROR',
        severity: 'BLOCK',
        message: 'test',
        attemptedAction: { type: 'BREAKER_CLOSE', breakerId: '1AA0' },
        attemptBlocked: true
      });
      const noViolation = runner.checkObjectives().find(o => o.id === 'OBJ2');
      expect(noViolation?.passed).toBe(false);
    });
  });

  // ============ P0-1 通用多源冲突闸门 ============

  describe('P0-1 反向并列/反送闭锁', () => {
    test('ATS 反送 BUS3 后合 3AA0 必须被拒绝且状态不变（原 P0 反例）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      execOK(sim, { type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
      connect(sim, '3AA8');
      execOK(sim, { type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' } as ATSAction);
      execOK(sim, { type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' });
      expect(sim.getState().nodes['BUS3'].source).toBe(SourceType.GEN);

      // 摇入 3AA0（两段）→ 储能 → 合闸：合闸必须被闸门拒绝
      const result = prepareClose(sim, '3AA0');

      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('G_MULTI_SOURCE');
      // 拒绝的操作不得改变状态
      expect(sim.getState().breakers['3AA0'].contact).toBe('OPEN');
      expect(sim.getState().nodes['BUS3'].source).toBe(SourceType.GEN);
      expect(sim.getState().nodes['BUS3'].conflict).toBe(false);
    });

    test('联络已接通时投入进线必须被拒绝（先联络后进线顺序）', () => {
      const sim = new BrowserSimulation({ topology: warnKeysTopology(), rules });
      // 裸引擎全部设备初始为 OPEN/DISCONNECTED：先建 T2 侧供电，再打通联络
      connect(sim, '2AA0');
      connect(sim, '1AA5');
      execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(sim.getState().nodes['BUS1'].source).toBe(SourceType.T2);

      // 投入 1AA0：候选状态 BUS1 同时可达 T1+T2 → 拒绝
      const result = prepareClose(sim, '1AA0');

      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('G1_NO_PARALLEL_T12');
      expect(sim.getState().breakers['1AA0'].contact).toBe('OPEN');
      expect(sim.getState().nodes['BUS1'].source).toBe(SourceType.T2);
    });

    test('旋转开关合闸同样受闸门管辖（双进线分列运行时合 2AA5 必须拒绝）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      connect(sim, '1AA0'); // 联络未合，投入进线合法
      connect(sim, '2AA0'); // 同上
      expect(sim.getState().nodes['BUS1'].source).toBe(SourceType.T1);
      expect(sim.getState().nodes['BUS2'].source).toBe(SourceType.T2);

      const result = sim.executeAction({ type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);

      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('G1_NO_PARALLEL_T12');
      expect(sim.getState().switches['2AA5'].contact).toBe('OPEN');
    });

    test('合法顺序不受影响：T2 侧单源经联络向 BUS1 转供成功', () => {
      const sim = new BrowserSimulation({ topology: warnKeysTopology(), rules });
      connect(sim, '2AA0');
      connect(sim, '1AA5');
      execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(sim.getState().nodes['BUS1'].source).toBe(SourceType.T2);
      expect(sim.getState().nodes['BUS1'].conflict).toBe(false);
      expect(sim.getState().nodes['BUS2'].conflict).toBe(false);
    });
  });

  // ============ P0-3 脱扣状态机 ============

  describe('P0-3 脱扣未复位禁止合闸', () => {
    test('TRIP → CHARGE → CLOSE 必须被拒绝（原 P0 反例）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      connect(sim, '1AA0');
      execOK(sim, { type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' } as any);
      expect(sim.getState().breakers['1AA0'].trip_state).toBe('TRIPPED');

      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      const result = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' } as BreakerAction);

      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.error).toMatch(/复位|RESET/);
      expect(sim.getState().breakers['1AA0'].contact).toBe('OPEN');
      expect(sim.getState().breakers['1AA0'].trip_state).toBe('TRIPPED');
    });

    test('TRIP → RESET → CHARGE → CLOSE 全流程成功且状态一致', () => {
      const sim = new BrowserSimulation({ topology, rules });
      connect(sim, '1AA0');
      execOK(sim, { type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' } as any);
      execOK(sim, { type: 'RESET_TRIP', breakerId: '1AA0' } as BreakerAction);
      expect(sim.getState().breakers['1AA0'].trip_state).toBe('NOT_TRIPPED');

      // 复位后位置仍在 CONNECTED，只需重新储能再合闸
      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
      expect(sim.getState().breakers['1AA0'].contact).toBe('CLOSED');
      expect(sim.getState().breakers['1AA0'].trip_state).toBe('NOT_TRIPPED');
      expect(sim.getState().breakers['1AA0'].charged).toBe(false);
      expect(sim.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
    });

    test('未知动作类型必须返回失败（不允许原状态返回=成功）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      const result = sim.executeAction({ type: 'NOT_A_REAL_ACTION', deviceId: '1AA0' } as any);
      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.error).toMatch(/未知操作类型/);
    });
  });

  // ============ P0-4 钥匙联锁（KEY_INTERLOCK 动态规则） ============

  describe('P0-4 钥匙联锁分档', () => {
    test('block 档（KEY_T2）：钥匙拔出后合闸被拒且记为规则违规（可评分）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      // 拔出 2AA0 的钥匙（KEY_T2 为 block 档）后，合闸 2AA0 必须被 KEY_INTERLOCK 拦截
      execOK(sim, { type: 'KEY_REMOVE', keyId: 'KEY_T2', deviceId: '2AA0' } as any);
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '2AA0' });
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '2AA0' });
      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '2AA0' });
      const result = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '2AA0' } as BreakerAction);

      expect(result.success).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('KEY_INTERLOCK');
      expect(result.ruleViolation?.message).toContain('KEY_T2');
      expect(sim.getState().breakers['2AA0'].contact).toBe('OPEN');
    });

    test('warn 档（KEY_T1_LINK）：钥匙在运行设备中时合联络仅告警不拦截（S5 转供兼容）', () => {
      const sim = new BrowserSimulation({ topology: warnKeysTopology(), rules });
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
      // 1AA0 尚未合闸（裸引擎），联络合闸不受钥匙拦截
      execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA5' });
      expect(sim.getState().breakers['1AA5'].contact).toBe('CLOSED');
    });

    test('S1 钥匙转移链：拔出 → 插入 → 合闸 → 归还 全流程可走通（操作语义不变）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      expect(sim.getState().keys['KEY_T1_LINK'].location).toBe('1AA0');

      execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
      execOK(sim, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      expect(sim.getState().keys['KEY_T1_LINK'].location).toBe('OPERATOR');

      execOK(sim, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
      connect(sim, '1AA5');
      expect(sim.getState().breakers['1AA5'].contact).toBe('CLOSED');

      // 归还路径：分闸后钥匙拔回，插回 1AA0，摇入储能后恢复合闸
      execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA5' });
      execOK(sim, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
      execOK(sim, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
      expect(sim.getState().breakers['1AA0'].contact).toBe('CLOSED');
    });

    test('warn 档（KEY_T3_LINK/KEY_T4_LINK）：钥匙不在位仅告警不拦截（S2/S3 流程兼容）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      // 3AA0 持有 KEY_T3_LINK 且初始 DISCONNECTED：摇入+储能+合闸 3AA6（钥匙在 3AA0）应放行
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '3AA6' });
      execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '3AA6' });
      execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '3AA6' });
      const result = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '3AA6' } as BreakerAction);
      expect(result.success).toBe(true);
    });
  });

  // ============ P0-5 场景目标 ============

  describe('P0-5 场景目标判定', () => {
    test('S1 零操作不得判定完成（原 P0 反例：初始即 isComplete）', () => {
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: configLoader.loadServiceMap() });
      expect(runner.isComplete()).toBe(false);
      const obj1 = runner.checkObjectives().find(o => o.id === 'OBJ1');
      expect(obj1?.passed).toBe(false); // BUS1 初始来自 T1，不满足"来源 T2"
    });

    test('S1 转供后尚未完成，恢复原状并完成检查/服务后通过（转供证据锁存）', () => {
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: configLoader.loadServiceMap() });
      runner.start();

      // 转供阶段（KEY_T1_LINK 为 block 档：分闸后拔钥匙 → 插入 1AA5 才能合闸）
      execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
      execOK(runner, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
      execOK(runner, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
      expect(runner.submitCheck('STEP_ISOLATE_CHECK').accepted).toBe(true);
      connect(runner, '1AA5');
      execOK(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_TRANSFER_CONFIRM' }).accepted).toBe(true);
      expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T2);
      // I3-01b：转供证据目标已锁存，但恢复终态未达成 → 尚未完成（V14b 语义）
      expect(runner.isComplete()).toBe(false);

      // 恢复阶段：1AA0 摇回 CONNECTED（设备/带电目标已锁存，完成状态保持）
      execOK(runner, { type: 'SWITCH_OPEN', switchId: '2AA5' } as SwitchAction);
      execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA5' });
      execOK(runner, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
      execOK(runner, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
      expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T1);
      expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_RESTORE_CHECK' }).accepted).toBe(true);
      recoverServices(runner);
      expect(runner.isComplete()).toBe(true);

      runner.stop();
    });

    test('S1 完成后的违规必须撤销完成状态（NO_RULE_VIOLATION 不锁存）', () => {
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      // 本测试验证"违规撤销"机制本身，用 warn 钥匙拓扑隔离钥匙分档（block 档下并列尝试会被 KEY_INTERLOCK 先拦截）
      const runner = new ScenarioRunner({ topology: warnKeysTopology(), rules, scenario, clock: new ManualClock(), serviceMap: configLoader.loadServiceMap() });
      runner.start();

      execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
      expect(runner.submitCheck('STEP_ISOLATE_CHECK').accepted).toBe(true);
      connect(runner, '1AA5');
      execOK(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_TRANSFER_CONFIRM' }).accepted).toBe(true);

      // 完成恢复段（本测试用 warn 钥匙拓扑，无钥匙转移步骤）
      execOK(runner, { type: 'SWITCH_OPEN', switchId: '2AA5' });
      execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA5' });
      execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
      expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'STEP_RESTORE_CHECK' }).accepted).toBe(true);
      recoverServices(runner);
      expect(runner.isComplete()).toBe(true);

      // 完成后的违规尝试：补储能后重合联络 → G1 规则拒绝并记为违规（同时触发扣分）
      const scoreBefore = runner.getScore();
      execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
      const result = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);
      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('G1_NO_PARALLEL_T12');
      expect(runner.getScore()).toBeLessThan(scoreBefore);
      expect(runner.isComplete()).toBe(false);

      runner.stop();
    });

    test('S3 全流程（T+0 失电 → 油机反送 → 市电恢复 → 回切 T3）应能正确完成', () => {
      const raw = configLoader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
      // 保留真实课程参数，通过ManualClock推进，不使用墙钟sleep。
      const scenario: Scenario = raw;
      const runner = new ScenarioRunner({ topology, rules, scenario, clock: new ManualClock(), serviceMap: configLoader.loadServiceMap() });
      runner.start();
      // T+0 双路失电事件应已生效
      expect(runner.getState().sources.utilityA_ok).toBe(false);
      expect(runner.getState().sources.utilityB_ok).toBe(false);

      // 隔离 3AA0（R1 要求）
      execOK(runner, { type: 'BREAKER_OPEN', breakerId: '3AA0' });
      execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '3AA0' });
      execOK(runner, { type: 'BREAKER_RACK_OUT', breakerId: '3AA0' });
      expect(runner.submitCheck('ISO_3AA0').accepted).toBe(true);

      // 等待 gen_start_delay_ms 后 EV_GEN_READY 生效
      expect(runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: scenario.generatorPolicy!.readyDelayMs! }).success).toBe(true);
      expect(runner.getState().gen.ready).toBe(true);

      // 投入油机并经 ATS 反送
      connect(runner, '3AA8');
      execOK(runner, { type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' } as ATSAction);
      execOK(runner, { type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' });
      expect(runner.submitCheck('ATS_EMERG').accepted).toBe(true);
      expect(runner.getState().nodes['BUS3'].source).toBe(SourceType.GEN);

      // 市电恢复（外部事实）→ 断开 ATS 输出 → 回切 3AA0
      expect(runner.submitCheck('RESTORE_NOTICE').accepted).toBe(true);
      expect(runner.getState().sources.utilityA_ok).toBe(true);
      execOK(runner, { type: 'ATS_OPEN_OUTPUT', atsId: '3AA7' });
      execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '3AA0' });
      execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '3AA0' });
      execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '3AA0' });
      execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '3AA0' });

      expect(runner.getState().nodes['BUS3'].source).toBe(SourceType.T3);
      expect(runner.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: 'RESTORE_3AA0' }).accepted).toBe(true);
      recoverServices(runner);
      expect(runner.isComplete()).toBe(true);

      runner.stop();
    });

    test('S4 的 DEVICE_STATE 目标可求值；历史 state 字段在装配期被拒绝并给出迁移提示', () => {
      const raw = configLoader.loadScenario('S4_UTILITY1_LOSS');
      const runner = new ScenarioRunner({ topology, rules, scenario: raw });
      const obj3 = runner.checkObjectives().find(o => o.id === 'OBJ3');
      expect(obj3?.passed).toBe(false);
      expect(obj3?.message).toContain('1AA0');

      // 历史字段名 state 在装配期被严格拒绝（统一为 expect），错误信息可指导迁移
      const legacy: Scenario = {
        ...raw,
        objectives: raw.objectives.map(o =>
          o.type === 'DEVICE_STATE' ? { ...o, state: o.expect, expect: undefined } as any : o
        )
      };
      expect(() => new ScenarioRunner({ topology, rules, scenario: legacy }))
        .toThrow(/expect/);
    });
  });

  // ============ 钥匙接线 + 状态归一化 ============

  describe('钥匙管理器接线与字段归一化', () => {
    test('KEY_REMOVE/KEY_INSERT 走真实配置（不再报"未知钥匙"）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      expect(sim.getState().keys['KEY_T1_LINK'].location).toBe('1AA0');

      execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
      execOK(sim, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      expect(sim.getState().keys['KEY_T1_LINK'].location).toBe('OPERATOR');

      execOK(sim, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
      expect(sim.getState().keys['KEY_T1_LINK'].location).toBe('1AA5');
    });

    test('场景初态只写 charged 时自动补齐 spring_energy，反之亦然；switches 覆盖生效', () => {
      const store = new StateStore();
      store.initFromTopology(topology);
      store.applyScenarioState({
        breakers: { '1AA0': { charged: true } },
        switches: { '2AA5': { contact: 'CLOSED' } }
      });
      expect(store.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');

      store.applyScenarioState({ breakers: { '2AA0': { spring_energy: 'CHARGED' } } });
      expect(store.getState().breakers['2AA0'].charged).toBe(true);
      expect(store.getState().switches['2AA5'].contact).toBe('CLOSED');
    });
  });
});
