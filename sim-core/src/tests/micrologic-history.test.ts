/**
 * H-04 Micrologic 脱扣历史（最近 10 次）行为验收
 *
 * 界面口径（frontend/src/hooks/micrologicView.ts）：
 *   bridge.getCoreHistory(deviceId)
 *     .filter(e => e.result === 'ALLOWED' && e.action.type === 'BREAKER_TRIP')
 *     .slice(-10)      // 超容量只保留最近 10 条
 *     .reverse()       // 最新在前
 * 因此内核日志必须按发生顺序追加，UI 才能用同一表达式取到"最近 10 次、最新在前"。
 *
 * 说明（原因未分类）：Micrologic 5.0 E 教学页固定显示"原因未分类"，
 * 内核 BREAKER_TRIP 动作也没有原因字段；本测试断言内核不会凭空生成
 * Ir/Isd/Ii 一类脱扣原因，避免界面把未知原因伪装成保护整定动作。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { OperationLogEntry, RulesConfig, TopologyConfig } from '../types';

/** 与 frontend/src/hooks/micrologicView.ts 第 6 行完全一致的取数口径 */
function uiTripHistory(log: OperationLogEntry[], deviceId = '1AA0'): OperationLogEntry[] {
  return log
    .filter(e => ('breakerId' in e.action ? e.action.breakerId : 'deviceId' in e.action ? e.action.deviceId : '') === deviceId)
    .filter(e => e.result === 'ALLOWED' && e.action.type === 'BREAKER_TRIP')
    .slice(-10)
    .reverse();
}

describe('H-04 Micrologic 脱扣历史（最近 10 次）', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function makeRunner(clock: ManualClock = new ManualClock()): ScenarioRunner {
    return new ScenarioRunner({
      topology,
      rules,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
      clock
    });
  }

  /** 保证 1AA0 处于可再次脱扣的合闸状态（机械复位 → 储能 → 合闸） */
  function reclose(runner: ScenarioRunner): void {
    let b = runner.getState().breakers['1AA0'];
    if (b.contact === 'CLOSED') return;

    if (b.trip_state === 'TRIPPED') {
      const reset = runner.executeAction({ type: 'RESET_TRIP', breakerId: '1AA0' });
      expect(reset.success).toBe(true);
      expect(runner.getState().breakers['1AA0'].trip_state).toBe('NOT_TRIPPED');
    }
    b = runner.getState().breakers['1AA0'];
    if (b.spring_energy !== 'CHARGED' && b.charged !== true) {
      const charge = runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' });
      expect(charge.success).toBe(true);
    }
    const close = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(close.success).toBe(true);
    expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
  }

  /** 真实脱扣一次（保护来源，SYSTEM 操作员），并返回该次动作的仿真时刻 */
  function tripOnce(runner: ScenarioRunner, clock: ManualClock): number {
    clock.advance(1000); // 让每条脱扣记录有可判别的 simTimeMs，便于断言顺序
    const simTime = clock.now();
    const result = runner.executeAction(
      { type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' },
      'SYSTEM'
    );
    expect(result.success).toBe(true);
    const b = runner.getState().breakers['1AA0'];
    expect(b.contact).toBe('OPEN');
    expect(b.trip_state).toBe('TRIPPED');
    expect(b.protection_indication).toBe('TRIPPED');
    return simTime;
  }

  test('连续 12 次脱扣：日志保留 12 条，UI 只显示最近 10 条且最新在前', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    const tripTimes: number[] = [];

    for (let i = 0; i < 12; i++) {
      reclose(runner);
      tripTimes.push(tripOnce(runner, clock));
    }

    const log = runner.getOperationLog();
    const trips = log.filter(e => e.result === 'ALLOWED' && e.action.type === 'BREAKER_TRIP');
    expect(trips).toHaveLength(12);

    // 内核日志按发生顺序追加（旧在前），UI 的 slice(-10).reverse() 才有稳定语义
    expect(trips.map(e => e.simTimeMs)).toEqual(tripTimes);

    const uiTrips = uiTripHistory(log);
    expect(uiTrips).toHaveLength(10);

    // 超容量截取：丢弃最早 2 次，保留第 3～12 次
    expect(uiTrips.map(e => e.simTimeMs)).toEqual(tripTimes.slice(2).reverse());
    expect(uiTrips[0].simTimeMs).toBe(tripTimes[11]);
    expect(uiTrips[9].simTimeMs).toBe(tripTimes[2]);
    expect(uiTrips.some(e => e.simTimeMs === tripTimes[0] || e.simTimeMs === tripTimes[1])).toBe(false);

    // UI 直接复用内核条目（含仿真时刻），不是重新造的摘要
    expect(uiTrips.every(e => e.action.type === 'BREAKER_TRIP')).toBe(true);
    expect(uiTrips.every(e => 'breakerId' in e.action && e.action.breakerId === '1AA0')).toBe(true);
  });

  test('机械复位 RESET_TRIP 与保护指示复位 RESET_PROTECTION 不删除脱扣历史', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    const tripTimes: number[] = [];

    for (let i = 0; i < 3; i++) {
      reclose(runner);
      tripTimes.push(tripOnce(runner, clock));
    }

    const before = runner.getOperationLog().filter(e => e.action.type === 'BREAKER_TRIP');
    expect(before).toHaveLength(3);

    // 机械复位：只清 trip_state，保护指示与历史保留
    const reset = runner.executeAction({ type: 'RESET_TRIP', breakerId: '1AA0' });
    expect(reset.success).toBe(true);
    let b = runner.getState().breakers['1AA0'];
    expect(b.trip_state).toBe('NOT_TRIPPED');
    expect(b.protection_indication).toBe('TRIPPED');

    // 保护指示复位：只清指示，不删历史、不自动合闸
    const resetIndication = runner.executeAction({ type: 'RESET_PROTECTION', breakerId: '1AA0' });
    expect(resetIndication.success).toBe(true);
    b = runner.getState().breakers['1AA0'];
    expect(b.protection_indication).toBe('NORMAL');
    expect(b.contact).toBe('OPEN');

    const after = runner.getOperationLog().filter(e => e.action.type === 'BREAKER_TRIP');
    expect(after).toHaveLength(3);
    expect(after.map(e => e.simTimeMs)).toEqual(tripTimes);
    expect(uiTripHistory(runner.getOperationLog()).map(e => e.simTimeMs)).toEqual(tripTimes.slice().reverse());

    // 复位动作本身可复盘，但不是脱扣记录
    const resetTypes = runner.getOperationLog().map(e => e.action.type);
    expect(resetTypes).toEqual(expect.arrayContaining(['RESET_TRIP', 'RESET_PROTECTION']));
  });

  test('exportSession → 新 runner restoreSession 后，脱扣历史条数与最近 10 次顺序一致', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    for (let i = 0; i < 12; i++) {
      reclose(runner);
      tripOnce(runner, clock);
    }

    const beforeLog = runner.getOperationLog();
    const beforeTrips = beforeLog.filter(e => e.action.type === 'BREAKER_TRIP');
    const beforeUi = uiTripHistory(beforeLog);
    expect(beforeTrips).toHaveLength(12);
    expect(beforeUi).toHaveLength(10);

    const snapshot = runner.exportSession();
    const restoredClock = new ManualClock(snapshot.simNow);
    const restored = makeRunner(restoredClock);
    restored.restoreSession(snapshot);

    const afterLog = restored.getOperationLog();
    const afterTrips = afterLog.filter(e => e.action.type === 'BREAKER_TRIP');
    expect(afterTrips).toHaveLength(beforeTrips.length);
    expect(afterTrips.map(e => e.simTimeMs)).toEqual(beforeTrips.map(e => e.simTimeMs));
    expect(uiTripHistory(afterLog).map(e => e.simTimeMs)).toEqual(beforeUi.map(e => e.simTimeMs));

    // 恢复后历史仍可继续追加，且 UI 仍只取最近 10 次
    restoredClock.advance(1000);
    reclose(restored);
    const next = restored.executeAction(
      { type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' },
      'SYSTEM'
    );
    expect(next.success).toBe(true);
    const afterAppend = uiTripHistory(restored.getOperationLog());
    expect(afterAppend).toHaveLength(10);
    expect(afterAppend[0].simTimeMs).toBe(restoredClock.now());
    expect(afterAppend.map(e => e.simTimeMs)).toEqual(
      [...beforeTrips.map(e => e.simTimeMs), restoredClock.now()].slice(-10).reverse()
    );
  });

  test('脱扣原因未分类：内核不凭空生成 Ir/Isd/Ii 原因字段', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    reclose(runner);
    tripOnce(runner, clock);
    // 教学情境入口（保护动作）同样不应携带原因
    reclose(runner);
    expect(runner.injectDeviceFault('1AA0', 'protection', 'SYSTEM').success).toBe(true);
    expect(runner.getState().breakers['1AA0'].contact).toBe('OPEN');
    expect(runner.getDeviceSymptoms('1AA0').length).toBe(1);

    const trips = runner.getOperationLog().filter(e => e.action.type === 'BREAKER_TRIP');
    expect(trips.length).toBeGreaterThanOrEqual(2);

    for (const entry of trips) {
      // 动作只有类型/设备/来源，没有 cause/tripCause/protectionType 等整定原因
      expect(Object.keys(entry.action).sort()).toEqual(['breakerId', 'source', 'type']);
      expect(entry.denyReason).toBeUndefined();
      // 整条记录（含 changes）不出现 Ir/Isd/Ii 原因标签
      expect(JSON.stringify(entry)).not.toMatch(/\b(Ir|Isd|Ii)\b/);
    }

    // 设备侧只有保护指示，没有原因分类字段
    const b = runner.getState().breakers['1AA0'];
    expect(b.protection_indication).toBe('TRIPPED');
    expect(Object.keys(b).some(k => /cause|tripType|protectionType/i.test(k))).toBe(false);
  });
});
