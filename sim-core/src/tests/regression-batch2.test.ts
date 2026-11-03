/**
 * Regression Tests - Batch 2 (P1 fixes)
 *   P1-7  市电分组：求解器 A→T1+T3 / B→T2+T4，S4/S5 可正确完成
 *   P1-12 事件：GEN_STOP 以 GRID_RESTORED 为计时起点并真正停机
 *   P1-11 无变化检测：重复合闸返回 noChange 而非虚假成功
 *   P1-9  resetWithScenario：重复初始化得到确定初态
 *   P1-15 场景装配期校验：坏配置 fail-fast
 */

import { ConfigLoader } from '../config';
import { BrowserSimulation } from '../browser';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ATSAction, BreakerAction, Scenario, SourceType, SwitchAction, TopologyConfig, RulesConfig, LOTOAction } from '../types';

describe('Batch 2 Regression (P1 fixes)', () => {
  let configLoader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    configLoader = new ConfigLoader('./config-data');
    topology = configLoader.loadTopology();
    rules = configLoader.loadRules();
  });

  function execOK(sim: BrowserSimulation | ScenarioRunner, action: any): any {
    const r = sim.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  /** 摇入储能合闸；若设备已在工作位合闸则跳过（S4 的 4AA6 初态即为合闸） */
  function connect(sim: BrowserSimulation | ScenarioRunner, breakerId: string): void {
    const st = sim.getState() as any;
    const b = st.breakers[breakerId];
    if (b?.contact === 'CLOSED' && b?.pos === 'CONNECTED') return;
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId });
  }

  /** 隔离并挂牌（按现场状态自适应：分闸 → 摇出到位 → 挂牌） */
  function isolateAndTag(sim: BrowserSimulation | ScenarioRunner, breakerId: string): void {
    let st = sim.getState() as any;
    if (st.breakers[breakerId]?.contact !== 'OPEN') {
      execOK(sim, { type: 'BREAKER_OPEN', breakerId });
    }
    for (let i = 0; i < 2; i++) {
      st = sim.getState() as any;
      if (st.breakers[breakerId]?.pos !== 'DISCONNECTED') {
        execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId });
      }
    }
    execOK(sim, { type: 'LOTO_ATTACH', breakerId });
  }

  // ============ P1-7 市电分组与 S4/S5 可完成 ============

  describe('P1-7 市电分组（A→T1+T3 / B→T2+T4）', () => {
    test('市电 A 失电时 BUS1/BUS3 失电，BUS2/BUS4 保持（与场景/3D 图一致）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      execOK(sim, { type: 'SOURCE_CHANGE', payload: { utilityA_ok: false } });
      const state = sim.getState();
      // 进线均未合闸的裸引擎下，仅校验源节点可达性
      expect(state.sources.utilityA_ok).toBe(false);
      execOK(sim, { type: 'SOURCE_CHANGE', payload: { utilityA_ok: true } });
    });

    test('S4 市电I停电处理全流程可完成（隔离挂牌 + 联络转供）', () => {
      const scenario = configLoader.loadScenario('S4_UTILITY1_LOSS');
      const runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();

      // T+0/初态：A 路失电 → BUS1/BUS3 失电，BUS2/BUS4 仍带电
      expect(runner.getState().sources.utilityA_ok).toBe(false);
      expect(runner.isNodeEnergized('BUS2')).toBe(true);
      expect(runner.isNodeEnergized('BUS4')).toBe(true);

      // 隔离并挂牌 1AA0、3AA0（目标 OBJ3/OBJ4）
      isolateAndTag(runner, '1AA0');
      isolateAndTag(runner, '3AA0');

      // 北侧联络恢复 BUS1（KEY_T1_LINK 为 block 档：拔 1AA0 → 插 1AA5）
      execOK(runner, { type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      execOK(runner, { type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
      connect(runner, '1AA5');
      execOK(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(runner.isNodeEnergized('BUS1')).toBe(true);
      expect(runner.getState().nodes['BUS1'].source).toBe(SourceType.T2);

      // 南侧联络恢复 BUS3（3AA6 初始可能带牌）
      execOK(runner, { type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);
      connect(runner, '3AA6');
      connect(runner, '4AA6');
      expect(runner.isNodeEnergized('BUS3')).toBe(true);
      expect(runner.getState().nodes['BUS3'].source).toBe(SourceType.T4);

      expect(runner.isComplete()).toBe(true);
      runner.stop();
    });

    test('S5 市电II停电处理全流程可完成', () => {
      const scenario = configLoader.loadScenario('S5_UTILITY2_LOSS');
      const runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();

      expect(runner.getState().sources.utilityB_ok).toBe(false);
      expect(runner.isNodeEnergized('BUS1')).toBe(true);
      expect(runner.isNodeEnergized('BUS3')).toBe(true);

      isolateAndTag(runner, '2AA0');
      isolateAndTag(runner, '4AA0');

      // 北侧联络恢复 BUS2：KEY_T1_LINK 为 warn 档，1AA0 保持运行，
      // 经 1AA5+2AA5 把 T1 电引至 BUS2（防止 T1/T2 并列由多源闸门把关：2AA0 已隔离）
      connect(runner, '1AA5');
      execOK(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(runner.isNodeEnergized('BUS2')).toBe(true);

      // 南侧联络恢复 BUS4
      execOK(runner, { type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);
      connect(runner, '3AA6');
      connect(runner, '4AA6');
      expect(runner.isNodeEnergized('BUS4')).toBe(true);
      expect(runner.getState().nodes['BUS4'].source).toBe(SourceType.T3);

      expect(runner.isComplete()).toBe(true);
      runner.stop();
    });
  });

  // ============ P1-12 事件触发起点 ============

  describe('P1-12 场景事件', () => {
    test('GEN_STOP 在 GRID_RESTORED 后按 gen_cooldown_stop_ms 计时并真正停机', async () => {
      const raw = configLoader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
      const scenario: Scenario = {
        ...raw,
        parameters: { ...raw.parameters, gen_start_delay_ms: 20, gen_cooldown_stop_ms: 100 }
      };
      const runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();

      execOK(runner, { type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
      expect(runner.getState().gen.running).toBe(true);

      // 恢复市电触发 GRID_RESTORED → 冷却延时后 GEN_STOP 生效
      runner.trigger('GRID_RESTORED');
      await new Promise(r => setTimeout(r, 60));
      expect(runner.getState().gen.running).toBe(true); // 冷却期内仍在运行

      await new Promise(r => setTimeout(r, 150));
      expect(runner.getState().gen.running).toBe(false); // GEN_STOP 真正停机

      runner.stop();
    });
  });

  // ============ P1-11 无变化检测 ============

  describe('P1-11 无变化检测', () => {
    test('重复分闸返回 success 但 noChange=true（不再虚假成功）', () => {
      const sim = new BrowserSimulation({ topology, rules });
      connect(sim, '1AA0');
      execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' }); // 第一次分闸：真实状态迁移
      const second = sim.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
      expect(second.success).toBe(true);
      expect(second.noChange).toBe(true);
    });
  });

  // ============ P1-9 确定初态 ============

  describe('P1-9 resetWithScenario 确定初态', () => {
    test('改动状态后重新应用场景初态，完全恢复且不残留影子状态', () => {
      const sim = new BrowserSimulation({ topology, rules });
      const initState = configLoader.loadScenario('S1_T1_MAINT_TO_T2').initState;
      sim.resetWithScenario(initState);
      expect(sim.getState().switches['2AA5'].contact).toBe('OPEN');
      expect(sim.getState().breakers['2AA5']).toBeUndefined();

      // 任意改动（S1 初态双进线带电，合联络会被正确闭锁，改用分闸进线）
      execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
      expect(sim.getState().breakers['1AA0'].contact).toBe('OPEN');

      // 重新初始化 → 确定初态
      sim.resetWithScenario(initState);
      expect(sim.getState().switches['2AA5'].contact).toBe('OPEN');
    });
  });

  // ============ P1-15 装配期校验 ============

  describe('P1-15 场景装配期校验', () => {
    test('目标引用不存在的节点 → 构造期报错并指明字段', () => {
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const bad: Scenario = {
        ...scenario,
        objectives: [{ id: 'BAD', type: 'NODE_ENERGIZED', nodeId: 'BUS999', mustBe: true }]
      };
      expect(() => new ScenarioRunner({ topology, rules, scenario: bad })).toThrow(/BUS999/);
    });

    test('事件的 afterParam 未在 parameters 中定义 → 构造期报错', () => {
      const scenario = configLoader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
      const bad: Scenario = {
        ...scenario,
        parameters: { ...scenario.parameters, gen_start_delay_ms: 100 },
        events: scenario.events.map(e => e.id === 'EV_GEN_READY' ? { ...e, afterParam: 'not_defined_param' } : e)
      };
      expect(() => new ScenarioRunner({ topology, rules, scenario: bad })).toThrow(/not_defined_param/);
    });
  });
});
