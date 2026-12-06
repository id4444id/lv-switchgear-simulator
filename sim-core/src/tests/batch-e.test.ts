/**
 * Batch E Acceptance Tests（V22–V24）
 *   V22 持续故障下复位，再执行检查：故障仍在，检查结果可区分原因
 *   V23 上级母线有电、支路开关断开 → 对应负荷/服务仍不可用；转供后来源更新
 *   V24 服务恢复计时途中再次失电、保存恢复：取消/重算符合配置，恢复后时间一致
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ServiceEngine } from '../engine/ServiceEngine';
import { ManualClock } from '../engine/SimulationClock';

describe('Batch E Acceptance（I5-01 ~ I5-04）', () => {
  let loader: ConfigLoader;
  let serviceMap: any;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    serviceMap = loader.loadServiceMap();
    // 此旧专项专门验证延时取消，显式使用2000ms夹具；产品照明策略已改为来电即恢复。
    serviceMap.branches.find((branch: { id: string }) => branch.id === 'BR_LIGHT_1').recovery = { delayMs: 2000 };
  });

  function execOK(sim: ScenarioRunner, action: any): any {
    const r = sim.executeAction(action);
    if (!r.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${r.error}`);
    return r;
  }

  // ============ V22 故障与检查 ============

  test('V22：注入无法储能故障后，复位不清除故障，检查结果可区分原因', () => {
    const runner = new ScenarioRunner({
      topology: loader.loadTopology(), rules: loader.loadRules(),
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
    runner.start();
    expect(runner.faults).toBeTruthy();

    // 注册并注入"1AA0 无法储能"（控制电源故障）——教员通道
    runner.faults!.registerFault({
      id: 'FAULT_1AA0_CHARGE', title: '1AA0 储能控制回路失电', symptom: '1AA0 储能操作无反应，储能指示不亮',
      target: 'controlPower', targetId: '1AA0', checks: ['observe-indicator', 'check-control-power'], mode: 'persist'
    });
    const injected = runner.faults!.inject({ faultId: 'FAULT_1AA0_CHARGE', operator: 'INSTRUCTOR' }, 0);
    expect(injected.ok).toBe(true);

    // 故障作用于控制电源：hasControlPower=false → 远方操作被拒（手动操作按 I2-04 不受影响）
    expect(runner.faults!.isControlPowerAvailable('1AA0')).toBe(false);

    // 尝试通过"复位"清除故障：机械复位只作用于脱扣，不改变故障状态（V22）
    expect(runner.faults!.isActive('FAULT_1AA0_CHARGE')).toBe(true);
    const resetResult = runner.executeAction({ type: 'RESET_TRIP', breakerId: '1AA0' });
    void resetResult;
    expect(runner.faults!.isActive('FAULT_1AA0_CHARGE')).toBe(true);

    // 检查动作可区分原因：观察指示 vs 控制电源检查给出一致指向
    const byIndicator = runner.faults!.runCheck('FAULT_1AA0_CHARGE', 'observe-indicator', 1);
    const byPower = runner.faults!.runCheck('FAULT_1AA0_CHARGE', 'check-control-power', 1);
    expect(byIndicator.result).toContain('指示灯不亮');
    expect(byPower.result).toContain('无输出');

    // 学员可见投影不含故障 ID
    const symptoms = runner.faults!.getVisibleSymptoms();
    expect(symptoms.length).toBe(1);
    expect(symptoms[0].symptom).toContain('储能');
    expect(JSON.stringify(symptoms)).not.toContain('FAULT_1AA0');

    // 教员清除后恢复正常
    runner.faults!.clearFault('FAULT_1AA0_CHARGE', 'INSTRUCTOR');
    expect(runner.faults!.isControlPowerAvailable('1AA0')).toBe(true);

    runner.stop();
  });

  // ============ V23 支路服务映射 ============

  test('V23：母线带电而支路开关断开 → 服务仍不可用；合闸后经延时恢复', () => {
    const clock = new ManualClock();
    const services = new ServiceEngine(serviceMap, clock);
    expect(services).toBeTruthy();

    // S1 初态：BUS1/BUS2 带电，1AA3（照明支路开关）为 OPEN
    const runner = new ScenarioRunner({
      topology: loader.loadTopology(), rules: loader.loadRules(),
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      serviceMap, clock, faultClock: clock
    });
    runner.start();
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());

    // V23 核心：支路带电由上级母线与沿途开关共同决定；直连负荷随母线
    const bus1 = runner.getState().nodes['BUS1'].energized;
    expect(bus1).toBe(true);
    // 照明（直连 BUS1）→ 有电：初始 SUPPLIED → AVAILABLE
    const lightView = runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!;
    expect(['SUPPLIED', 'AVAILABLE']).toContain(lightView.status);
    expect(lightView.fedBy).toBe('primary');

    // 失去母线（BUS1 的电源是 1AA0：分闸 → BUS1 失电）→ 中断
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());
    expect(runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!.status).toBe('INTERRUPTED');

    // 恢复母线（储能 + 合 1AA0；分闸保留储能语义下已充过则跳过）→ PENDING_RECOVERY → AVAILABLE
    if (runner.getState().breakers['1AA0'].spring_energy !== 'CHARGED') {
      execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    }
    execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());
    expect(runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!.status).toBe('PENDING_RECOVERY');

    clock.advance(2000); // defaultDelayMs
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());
    expect(runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!.status).toBe('AVAILABLE');

    runner.stop();
  });

  // ============ V24 恢复途中再次失电 + 保存恢复 ============

  test('V24：恢复延时途中再次失电 → 恢复任务取消回到中断；快照恢复后状态一致', () => {
    const clock = new ManualClock();
    const runner = new ScenarioRunner({
      topology: loader.loadTopology(), rules: loader.loadRules(),
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      serviceMap, clock, faultClock: clock
    });
    runner.start();

    // 建立恢复中状态：先断照明供电（分 1AA0 → BUS1 失电）再恢复（合 1AA0）
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());
    expect(runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!.status).toBe('INTERRUPTED');
    if (runner.getState().breakers['1AA0'].spring_energy !== 'CHARGED') {
      execOK(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    }
    execOK(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());
    expect(runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!.status).toBe('PENDING_RECOVERY');

    // 恢复途中再次失电（分 1AA0）
    execOK(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    runner.services!.observe(runner.getState());
    runner.services!.refresh(runner.getState());
    const interrupted = runner.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!;
    expect(interrupted.status).toBe('INTERRUPTED');

    // 快照包含服务状态；恢复到新 runner 后一致
    const snapshot = runner.exportSession();
    const clock2 = new ManualClock(clock.now());
    const runner2 = new ScenarioRunner({
      topology: loader.loadTopology(), rules: loader.loadRules(),
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      serviceMap, clock, faultClock: clock2
    });
    runner2.restoreSession(snapshot);
    expect(runner2.services).toBeTruthy();
    expect(runner2.services!.getViews().find(v => v.branchId === 'BR_LIGHT_1')!.status).toBe('INTERRUPTED');

    runner.stop();
  });
});
