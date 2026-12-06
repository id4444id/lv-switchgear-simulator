/**
 * I-04 演示/练习组合回归：把场景 scriptHints 当作脚本逐条执行，
 * 验证五套课程的“正确路径”确实能走通，而不是只在纸面上存在。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { Scenario, DeviceProfilesConfig } from '../types';

/** 剧本动作 → 内核动作（含 SUBMIT_CHECK / START_GEN 这类教学动作） */
type Bot = { submitCheck: (id: string) => { accepted: boolean; message?: string } };

describe('I-04 课程脚本可执行性', () => {
  const loader = new ConfigLoader('./config-data');

  function makeRunner(scenario: Scenario, mode: 'demo' | 'practice' | 'exam', deviceProfiles?: DeviceProfilesConfig): ScenarioRunner {
    return new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario, mode, deviceProfiles });
  }

  interface Hint { step: number; device?: string; action?: string; payload?: Record<string, unknown>; subSteps?: Hint[] }

  function runSubStep(runner: ScenarioRunner, sub: Hint) {
    const device = sub.device ?? '';
    const payload = sub.payload ?? {};
    const act = sub.action ?? '';
    const exec = (action: Record<string, unknown>) => runner.executeAction(action as never);
    switch (act) {
      case 'SUBMIT_CHECK': {
        const result = runner.submitCheck(String(payload.checkId));
        if (!result.accepted) throw new Error(`检查未通过 ${payload.checkId}: ${result.message}`);
        return;
      }
      case 'OPEN': return void exec({ type: 'BREAKER_OPEN', breakerId: device });
      case 'CLOSE': return void exec({ type: 'BREAKER_CLOSE', breakerId: device });
      case 'RACK_IN': return void exec({ type: 'BREAKER_RACK_IN', breakerId: device });
      case 'RACK_OUT': return void exec({ type: 'BREAKER_RACK_OUT', breakerId: device });
      case 'CHARGE': return void exec({ type: 'BREAKER_CHARGE', breakerId: device });
      case 'SWITCH_ON': return void exec({ type: 'SWITCH_CLOSE', switchId: device });
      case 'SWITCH_OFF': return void exec({ type: 'SWITCH_OPEN', switchId: device });
      case 'LOTO_TAG_ON': return void exec({ type: 'LOTO_ATTACH', breakerId: device, payload: { workId: `WORK_${device}`, role: 'TRAINEE' } });
      case 'LOTO_TAG_OFF': return void exec({ type: 'LOTO_REMOVE', breakerId: device, payload: { workId: `WORK_${device}`, role: 'TRAINEE' } });
      case 'KEY_INSERT': return void exec({ type: 'KEY_INSERT', keyId: payload.keyId, deviceId: device });
      case 'KEY_REMOVE': return void exec({ type: 'KEY_REMOVE', keyId: payload.keyId, deviceId: device });
      case 'ATS_SET_EMERGENCY': return void exec({ type: 'ATS_SET_SOURCE', atsId: device, requestedSource: 'EMERGENCY' });
      case 'ATS_SET_MODE': return void exec({ type: 'ATS_SET_MODE', atsId: device, mode: payload.mode });
      case 'ATS_SET_NORMAL': return void exec({ type: 'ATS_SET_SOURCE', atsId: device, requestedSource: 'NORMAL' });
      case 'ATS_CLOSE_OUTPUT': return void exec({ type: 'ATS_CLOSE_OUTPUT', atsId: device });
      case 'ATS_OPEN_OUTPUT': return void exec({ type: 'ATS_OPEN_OUTPUT', atsId: device });
      case 'START_GEN': return void runner.executeAction({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } } as never, 'SYSTEM');
      case 'TRIGGER_GRID_RESTORED': return void runner.trigger('GRID_RESTORED');
      default: throw new Error(`脚本里有未映射的动作: ${act}`);
    }
  }

  /** 与演示引擎同口径：每步之后，对“当前状态已满足”的检查项自动确认（S1 没有显式检查步骤） */
  function autoSubmitSatisfied(runner: ScenarioRunner) {
    const procedure = runner.procedure;
    if (!procedure) return;
    for (const step of procedure.getSteps()) {
      if (procedure.isEvidenceValid(step.id)) continue;
      runner.submitCheck(step.id);
    }
  }

  function playScenario(scenarioId: string, mode: 'demo' | 'practice' | 'exam', deviceProfiles?: DeviceProfilesConfig) {
    const scenario = loader.loadScenario(scenarioId);
    const runner = makeRunner(scenario, mode, deviceProfiles);
    runner.start();
    const hints = scenario.scriptHints as unknown as Hint[];
    const failures: string[] = [];
    for (const hint of hints) {
      for (const sub of hint.subSteps ?? []) {
        try {
          runSubStep(runner, sub);
        } catch (error) {
          failures.push(`步骤 ${hint.step} ${sub.action} ${sub.device ?? ''}: ${(error as Error).message}`);
        }
        const bad = runner.getOperationLog().slice(-1)[0];
        if (bad && bad.result === 'BLOCKED') failures.push(`步骤 ${hint.step} ${sub.action} ${sub.device ?? ''}: ${bad.denyReason ?? '被拒'}`);
      }
      autoSubmitSatisfied(runner);
    }
    return { runner, failures };
  }

  test('E-04 同一S1课程替换为无品牌虚拟设备定义仍可完成，无需复制课程逻辑', () => {
    const profiles = structuredClone(loader.loadDeviceProfiles(loader.loadTopology())!);
    for (const profile of profiles.behaviors) {
      profile.title = profile.kind === 'ACB_DRAWOUT' ? '虚拟教学抽出式断路器' : profile.kind === 'SWITCH_FIXED_ROTARY' ? '虚拟教学固定开关' : '虚拟教学ATS';
      profile.teaching = true;
      for (const key of Object.keys(profile.parameters)) if (key.startsWith('reference')) delete profile.parameters[key];
      for (const key of Object.keys(profile.evidence ?? {})) if (key.startsWith('reference')) delete profile.evidence![key];
      if (profile.kind === 'ACB_DRAWOUT') profile.mechanism = { chargeStrokes: 6, rackStageDegrees: 360, engageThreshold: 4 };
    }
    const { runner, failures } = playScenario('S1_T1_MAINT_TO_T2', 'practice', profiles);
    try { expect(failures).toEqual([]); expect(runner.isComplete()).toBe(true); }
    finally { runner.stop(); }
  });

  const ALL = ['S1_T1_MAINT_TO_T2', 'S1B_T1_BUS_DEAD', 'S1C_T1_FAULT_TRANSFER', 'S2_T4_MAINT_TO_T3', 'S2B_T4_ATS_CHECK', 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3', 'S3C_ATS_MANUAL', 'S4_UTILITY1_LOSS', 'S4B_PRIORITY_TRANSFER', 'S5_UTILITY2_LOSS', 'S5B_LOAD_SHED_TRANSFER'];

  test.each(ALL)('%s 演示脚本可完整执行', (id) => {
    const { runner, failures } = playScenario(id, 'demo');
    try {
      expect(failures).toEqual([]);
      expect(runner.isComplete()).toBe(true);
      expect(runner.getViolations()).toHaveLength(0);
    } finally {
      runner.stop();
    }
  });

  test.each(ALL)('%s 练习脚本可完整执行', (id) => {
    const { runner, failures } = playScenario(id, 'practice');
    try {
      expect(failures).toEqual([]);
      expect(runner.isComplete()).toBe(true);
    } finally {
      runner.stop();
    }
  });

  test.each(['S1_T1_MAINT_TO_T2', 'S2_T4_MAINT_TO_T3', 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'])('%s 考核模式仍可完成学员路径', (id) => {
    const { runner, failures } = playScenario(id, 'exam');
    try {
      expect(failures).toEqual([]);
      expect(runner.isComplete()).toBe(true);
    } finally {
      runner.stop();
    }
  });

  test('考核模式下学员不能注入教员命令（S3 的市电恢复触发）', () => {
    const scenario = loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
    const runner = makeRunner(scenario, 'exam');
    runner.start();
    try {
      const denied = runner.executeAction({ type: 'SOURCE_CHANGE', payload: { utilityA_ok: true } } as never, 'TRAINEE');
      expect(denied.success).toBe(false);
      expect(denied.reasonCode).toBe('MODE_FORBIDDEN');
    } finally { runner.stop(); }
  });

  test('错误顺序：还没隔离就提交恢复检查会被拒', () => {
    const scenario = loader.loadScenario('S2_T4_MAINT_TO_T3');
    const runner = makeRunner(scenario, 'practice');
    runner.start();
    try {
      const result = runner.submitCheck('RESTORE_4AA0');
      expect(result.accepted).toBe(false);
      expect(result.message).toBeTruthy();
    } finally {
      runner.stop();
    }
  });

  test('保存恢复：中途存档后继续走完仍可完成', () => {
    const scenario = loader.loadScenario('S2_T4_MAINT_TO_T3');
    const runner = makeRunner(scenario, 'practice');
    runner.start();
    const hints = scenario.scriptHints as unknown as Hint[];
    // 走完前一半（隔离 + 摘牌 + 第一条母联）
    for (const hint of hints.slice(0, 4)) {
      for (const sub of hint.subSteps ?? []) runSubStep(runner, sub);
    }
    const snapshot = runner.exportSession();
    runner.stop();

    const resumed = makeRunner(scenario, 'practice');
    resumed.restoreSession(snapshot);
    try {
      for (const hint of hints.slice(4)) {
        for (const sub of hint.subSteps ?? []) runSubStep(resumed, sub);
        autoSubmitSatisfied(resumed);
      }
      expect(resumed.isComplete()).toBe(true);
    } finally {
      resumed.stop();
    }
  });
});
