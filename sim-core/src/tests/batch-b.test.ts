/**
 * Batch B Acceptance Tests（V04–V13）
 * 对应《倒闸仿真任务实施细则》关键验收案例：
 *   V04 已储能但被锁定/待复位 → 拒绝且原因对应
 *   V05 两种储能前态下的分闸 → 弹簧状态保持（不统一清空）
 *   V06 电动再储能完成只改弹簧，不产生第二次合闸
 *   V07 再储能途中失电或重置 → 旧完成事件不写回
 *   V08 试验位本体合闸 → 触点闭合但一次母线不带电
 *   V09 合闸时摇动拒绝；快速连续摇动不越级、重复命令不重复提交
 *   V10 手动与远方失电操作按各自条件判定
 *   V11 预检成功后状态变化，提交按最新状态拒绝
 *   V12 两入口一致 + 重复命令 ID 去重
 *   V13 正常转供通过、多源并列路径被拒
 *   I2-06 设备拒绝（mechanical）/联锁违规（interlock）/无变化（noChange）可区分
 */

import { ConfigLoader } from '../config';
import { BrowserSimulation } from '../browser';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { assessCloseReadiness } from '../models/Readiness';
import { DeviceProfilesConfig, TopologyConfig, RulesConfig, BreakerState } from '../types';

describe('Batch B Acceptance（V04–V13）', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  /** 带电动再储能的教学配置（含控制电源附件） */
  const motorProfiles: DeviceProfilesConfig = {
    version: 'test-1',
    behaviors: [{
      id: 'test-acb-motor', kind: 'ACB_DRAWOUT', version: '1', title: '测试电动再储能断路器', teaching: true,
      capabilities: {
        rackIn: true, rackOut: true, manualCharge: true,
        electricRecharge: true, closeAtTest: true, loto: true, keyInterlock: false
      },
      attachments: [
        { id: 'chargeMotor', installed: true, parameters: {} },
        { id: 'controlPower', installed: true, parameters: { powered: true } }
      ],
      parameters: { electricRechargeMs: 100 }
    }],
    instances: [{ id: '1AA0', profileId: 'test-acb-motor' }],
    legacyTypeMapping: {
      ACB_DRAWOUT: 'test-acb-motor',
      ACB_DRAWOUT_WITH_LOTO: 'test-acb-motor',
      SWITCH_FIXED_ROTARY: 'test-acb-motor',
      ATS_ASCO_BYPASS: 'test-acb-motor'
    }
  };

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function execOK(sim: { executeAction(a: any): any }, action: any): any {
    const r = sim.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  // ============ V04 就绪与锁定 ============

  test('V04：已储能但挂牌锁定 → 合闸拒绝、状态保持、原因对应锁定条件', () => {
    const sim = new BrowserSimulation({ topology, rules });
    // 建立已储能状态
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
    // 摇回到 TEST 不可行（合闸态禁止摇动），改用挂牌路径：1AA5 是 LOTO 型，
    // LOTO 需要 DISCONNECTED——此处用 Readiness 直接评估"已储能+锁定"组合（V04 的状态矩阵）
    const lockedState: BreakerState = {
      id: 'X', contact: 'OPEN', pos: 'CONNECTED',
      spring_energy: 'CHARGED', charged: true, trip_state: 'NOT_TRIPPED',
      tag_LOTO: 'ON'
    };
    const report = assessCloseReadiness(lockedState);
    expect(report.springReady).toBe(true);
    expect(report.procedureAllowed).toBe(false);
    expect(report.canClose).toBe(false);
    expect(report.unmet.map(u => u.code)).toEqual(['LOTO_BLOCKED']);

    // 待复位条件：已储能 + 脱扣
    const trippedState: BreakerState = {
      id: 'X', contact: 'OPEN', pos: 'CONNECTED',
      spring_energy: 'CHARGED', charged: true, trip_state: 'TRIPPED',
      tag_LOTO: 'OFF'
    };
    const trippedReport = assessCloseReadiness(trippedState);
    expect(trippedReport.unmet.map(u => u.code)).toEqual(['TRIPPED_NEEDS_RESET']);
    // 就绪判定不修改状态（纯函数）
    expect(trippedState.trip_state).toBe('TRIPPED');
  });

  // ============ V05 分闸保留储能 ============

  test('V05：已储能分闸弹簧保持 CHARGED；未储能分闸保持 DISCHARGED（不统一清空）', () => {
    const sim = new BrowserSimulation({ topology, rules });
    // 前态1：已储能
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA5' }); // 合闸耗能
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA5' }); // 再储能
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA5' });   // 分闸
    expect(sim.getState().breakers['1AA5'].spring_energy).toBe('CHARGED');

    // 前态2：未储能（新设备）
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '2AA0' });
    expect(sim.getState().breakers['2AA0'].spring_energy).toBe('DISCHARGED');
  });

  // ============ V06/V07 电动再储能 ============

  test('V06（完整）：储能→合闸耗能→电机延时再储能完成，弹簧 CHARGED 且无第二次合闸', () => {
    const clock = new ManualClock();
    const sim = new BrowserSimulation({ topology, rules }, { clock, deviceProfiles: motorProfiles });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');

    clock.advance(100); // electricRechargeMs
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
    // 只改弹簧：触点保持合闸，没有第二次合闸动作产生
    expect(sim.getState().breakers['1AA0'].contact).toBe('CLOSED');
  });

  test('V07a：再储能途中重置状态 → 旧完成事件不写回', () => {
    const clock = new ManualClock();
    const sim = new BrowserSimulation({ topology, rules }, { clock, deviceProfiles: motorProfiles });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });

    // 等待期间发生其他状态变化（推进状态版本；RESET_PROTECTION 在未脱扣时是 no-change 不推进版本）
    execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    clock.advance(100);
    // 旧完成事件失效：弹簧未被写回
    expect(sim.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');
  });

  test('V07b：再储能途中控制电源失电（母线失电）→ 取消再储能', () => {
    const clock = new ManualClock();
    const runner = new ScenarioRunner({
      topology, rules,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      clock, deviceProfiles: motorProfiles
    });
    runner.start();
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    // 控制电源随母线：BUS1 失电 → 再储能取消（此处 BUS1 本就由 1AA0 供电，分闸后失电）
    // 直接走 S1 初始：1AA0 合闸 BUS1 带电 → 重新走合闸耗能流程在 1AA0 上不可行（已合闸），
    // 用 1AA5（BUS1 侧联络）验证：无母线供电时取消
    execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
    execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA5' });
    // BUS1 失电（联络投运后 BUS1 由 T2 供电，模拟市电 II 失电）
    execOK(runner, { type: 'SOURCE_CHANGE', payload: { utilityB_ok: false } });
    clock.advance(100);
    // 1AA5 控制母线为 BUS1，BUS1 仍由 T2→…供电？utilityB 失电使 T2 失电，BUS1 经 1AA5 由 T2 供电也失电
    // 结果：控制电源失电 → 再储能取消
    expect(['DISCHARGED']).toContain(runner.getState().breakers['1AA5'].spring_energy);
    runner.stop();
  });

  // ============ V08 试验位本体合闸 ============

  test('V08：closeAtTest 教学设备在试验位合闸 → 本体闭合、母线不带电', () => {
    const sim = new BrowserSimulation({ topology, rules }, { deviceProfiles: motorProfiles });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' }); // → TEST
    expect(sim.getState().breakers['1AA0'].pos).toBe('TEST');
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' }); // TEST 位本体合闸（closeAtTest）
    expect(sim.getState().breakers['1AA0'].contact).toBe('CLOSED');
    // 一次回路不送电：BUS1 仍不带电（潮流要求 CONNECTED）
    expect(sim.getState().nodes['BUS1'].energized).toBe(false);
  });

  // ============ V09 摇动约束 ============

  test('V09：合闸态摇动被拒；连续摇动不越级；重复命令 ID 不重复生效', () => {
    const sim = new BrowserSimulation({ topology, rules });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });

    // 合闸时摇动被拒
    const rackClosed = sim.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(rackClosed.success).toBe(false);
    expect(rackClosed.reasonCode).toBe('RACK_WITH_CONTACT_CLOSED');

    // 分闸后快速连续摇动：不越级（CONNECTED→TEST→DISCONNECTED），第三步被拒
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(sim.getState().breakers['1AA0'].pos).toBe('TEST');
    execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(sim.getState().breakers['1AA0'].pos).toBe('DISCONNECTED');
    const extra = sim.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(extra.success).toBe(false);

    // 重复命令 ID：同一命令不重复生效
    const r1 = sim.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA0', commandId: 'cmd-1' } as any);
    expect(r1.success).toBe(true);
    const r2 = sim.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA0', commandId: 'cmd-1' } as any);
    expect(r2.success).toBe(true);
    expect(r2.noChange).toBe(true);
    // 去重生效：位置只前进了一段
    expect(sim.getState().breakers['1AA0'].pos).toBe('TEST');
  });

  // ============ V10 手动与远方 ============

  test('V10：远方分闸需控制电源（未配置即不可用），手动分闸不受影响', () => {
    const sim = new BrowserSimulation({ topology, rules }, { deviceProfiles: motorProfiles });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '2AA0' });

    // 有控制电源附件（powered=true）→ 远方分闸可用
    const remote = sim.executeAction({ type: 'BREAKER_OPEN', breakerId: '2AA0', source: 'REMOTE' } as any);
    expect(remote.success).toBe(true);

    // 未接入控制电源配置的设备（默认教学配置无 controlPower 附件）→ 远方被拒，手动不受影响
    const plainSim = new BrowserSimulation({ topology, rules });
    execOK(plainSim, { type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
    execOK(plainSim, { type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
    execOK(plainSim, { type: 'BREAKER_CHARGE', breakerId: '3AA8' });
    execOK(plainSim, { type: 'BREAKER_CLOSE', breakerId: '3AA8' });
    const remoteRejected = plainSim.executeAction({ type: 'BREAKER_OPEN', breakerId: '3AA8', source: 'REMOTE' } as any);
    expect(remoteRejected.success).toBe(false);
    expect(remoteRejected.reasonCode).toBe('REMOTE_CONTROL_UNAVAILABLE');
    const manual = plainSim.executeAction({ type: 'BREAKER_OPEN', breakerId: '3AA8' });
    expect(manual.success).toBe(true);
  });

  // ============ V11 预检后状态变化 ============

  test('V11：预检成功后供电状态变化，提交按最新状态重新判断并拒绝', () => {
    const sim = new BrowserSimulation({ topology, rules });
    // 1AA0 摇入到位并储能（分离位自适应），预检"合 1AA0"——此时仅 T1 单源，合法
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    const preview = sim.checkAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' } as any);
    expect(preview.success).toBe(true);

    // 预检与提交之间，T2 侧建立并向 BUS1 转供（各步单独均合法）
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '2AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA5' });
    execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    expect(sim.getState().nodes['BUS1'].source).toBe('T2');

    // 提交预检过的"合 1AA0"：按最新状态判断 → T1+T2 并列 → 拒绝
    const commit = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(commit.success).toBe(false);
    expect(commit.category).toBe('interlock');
    expect(commit.error ?? '').toMatch(/并列|G1/);
  });

  // ============ V12 两入口一致 + 去重 ============

  test('V12：浏览器与场景入口执行相同命令产生一致状态迁移', () => {
    const sim = new BrowserSimulation({ topology, rules });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });

    const runner = new ScenarioRunner({
      topology, rules, scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
    runner.start();
    execOK(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });

    const a = sim.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    const b = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    expect(a.success).toBe(b.success);
    expect(a.allowed).toBe(b.allowed);
    expect(sim.getState().breakers['1AA5'].pos).toBe(runner.getState().breakers['1AA5'].pos);
    runner.stop();
  });

  // ============ V13 + I2-06 约束类别 ============

  test('V13/I2-06：正常转供通过；多源并列被拒；机械拒绝与联锁违规类别可区分', () => {
    const sim = new BrowserSimulation({ topology, rules });
    // 建立双进线带电初态（裸引擎），再走"隔离后转供"
    connect(sim, '1AA0');
    connect(sim, '2AA0');
    // 正常路径：隔离后转供
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA5' });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: '1AA5' });
    execOK(sim, { type: 'SWITCH_CLOSE', switchId: '2AA5' });
    expect(sim.getState().nodes['BUS1'].source).toBe('T2');

    // 多源并列路径被拒（interlock 类别）
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    const parallel = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(parallel.success).toBe(false);
    expect(parallel.category).toBe('interlock');

    // 机械拒绝（mechanical 类别）：未储能合闸
    const mech = sim.executeAction({ type: 'BREAKER_CLOSE', breakerId: '4AA4' });
    expect(mech.success).toBe(false);
    expect(mech.category).toBe('mechanical');

    // 无变化操作（noChange）：重复分闸
    execOK(sim, { type: 'BREAKER_OPEN', breakerId: '1AA5' });
    const repeat = sim.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA5' });
    expect(repeat.success).toBe(true);
    expect(repeat.noChange).toBe(true);
  });

  test('保护动作必须声明 PROTECTION 来源（I2-04a：不与学员按键互冒充）', () => {
    const sim = new BrowserSimulation({ topology, rules });
    connect(sim, '1AA0');
    const manualTrip = sim.executeAction({ type: 'BREAKER_TRIP', breakerId: '1AA0' });
    expect(manualTrip.success).toBe(false);
    expect(manualTrip.reasonCode).toBe('PROTECTION_ONLY');
    expect(sim.getState().breakers['1AA0'].contact).toBe('CLOSED');
  });

  function connect(sim: { executeAction(a: any): any }, id: string): void {
    for (const t of ['BREAKER_RACK_IN', 'BREAKER_RACK_IN']) execOK(sim, { type: t, breakerId: id });
    execOK(sim, { type: 'BREAKER_CHARGE', breakerId: id });
    execOK(sim, { type: 'BREAKER_CLOSE', breakerId: id });
  }
});
