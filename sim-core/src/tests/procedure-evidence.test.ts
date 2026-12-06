/**
 * G-03 检查/许可与机械操作分离
 *
 *  - 摇到分离位不会自动完成隔离确认，必须显式提交
 *  - 恢复检查要单独提交，摘牌不会替学员确认恢复
 *  - 关键供电变化后，恢复检查证据失效，需要补做
 */

import { ProcedureEngine } from '../engine/ProcedureEngine';
import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('G-03 检查与机械操作分离', () => {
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

  function execOK(r: ScenarioRunner, action: any) {
    const result = r.executeAction(action);
    if (!result.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${result.error}`);
    return result;
  }

  function isolate1AA0(r: ScenarioRunner) {
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(r.getState().breakers['1AA0'].pos).toBe('DISCONNECTED');
  }

  function restore1AA0(r: ScenarioRunner) {
    execOK(r, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_CHARGE', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(r.getState().breakers['1AA0'].pos).toBe('CONNECTED');
    expect(r.getState().breakers['1AA0'].contact).toBe('CLOSED');
  }

  test('摇到分离位不会自动完成隔离确认', () => {
    const r = makeRunner();
    expect(r.procedure).toBeTruthy();
    isolate1AA0(r);
    // 机械状态已经到位，但检查证据仍为空
    expect(r.procedure!.isEvidenceValid('STEP_ISOLATE_CHECK')).toBe(false);
    const submitted = r.submitCheck('STEP_ISOLATE_CHECK');
    expect(submitted.accepted).toBe(true);
    expect(r.procedure!.isEvidenceValid('STEP_ISOLATE_CHECK')).toBe(true);
  });

  test('恢复合闸后仍需单独提交恢复检查', () => {
    const r = makeRunner();
    isolate1AA0(r);
    r.submitCheck('STEP_ISOLATE_CHECK');
    r.submitCheck('STEP_TRANSFER_CONFIRM');
    restore1AA0(r);

    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(false);
    const submitted = r.submitCheck('STEP_RESTORE_CHECK');
    expect(submitted.accepted).toBe(true);
    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(true);
  });

  test('相关供电变化后恢复检查证据失效，无关母线不误失效', () => {
    const r = makeRunner();
    isolate1AA0(r);
    r.submitCheck('STEP_ISOLATE_CHECK');
    r.submitCheck('STEP_TRANSFER_CONFIRM');
    restore1AA0(r);
    expect(r.submitCheck('STEP_RESTORE_CHECK').accepted).toBe(true);
    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(true);

    execOK(r, { type: 'SOURCE_CHANGE', payload: { utilityB_ok: false } });
    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(true);
    execOK(r, { type: 'SOURCE_CHANGE', payload: { utilityA_ok: false } });
    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(false);

    // 补做入口有效：1AA0 本身仍在工作位合闸，重新核对可以恢复有效
    const retry = r.submitCheck('STEP_RESTORE_CHECK');
    expect(retry.accepted).toBe(true);
    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(true);

    // 但如果设备状态不再满足预期，补做必须被明确拒绝
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    const stale = r.submitCheck('STEP_RESTORE_CHECK');
    expect(stale.accepted).toBe(false);
    expect(stale.message).toBeTruthy();
  });

  test('摘牌不会替学员确认恢复检查', () => {
    const r = makeRunner();
    // S1 初态 3AA6 为课程预置挂牌（LEGACY，可直接摘）
    execOK(r, { type: 'LOTO_REMOVE', breakerId: '3AA6' });
    expect(r.getState().breakers['3AA6'].tag_LOTO).toBe('OFF');
    expect(r.procedure!.isEvidenceValid('STEP_RESTORE_CHECK')).toBe(false);
    expect(r.procedure!.isEvidenceValid('STEP_ISOLATE_CHECK')).toBe(false);
  });
});


describe('D-04 dependency snapshots', () => {
  test('same-voltage source/path and device position changes stale only the related check across restore', () => {
    const fields: Record<string, Record<string, unknown>> = {
      BUS1: { energized: true, source: 'T1', activePath: ['edge-A'] },
      BUS2: { energized: true, source: 'T2' }, A: { contact: 'CLOSED', pos: 'CONNECTED' }
    };
    let version = 1;
    const steps = [{ id: 'verify', title: 'related check', requiresEvidence: true, deviceId: 'A', expect: { contact: 'CLOSED' },
      evidenceDependencies: [{ target: 'node' as const, id: 'BUS1', fields: ['energized','source','activePath'] }, { target: 'device' as const, id: 'A', fields: ['pos'] }] }];
    const dependencies = { getDeviceFields: (id: string) => fields[id], getVersion: () => version, getLastPowerChangeVersion: () => version };
    const procedure = new ProcedureEngine(steps, dependencies);
    expect(procedure.submitCheck('verify').accepted).toBe(true);
    fields.BUS2.source = 'T4'; version++;
    expect(procedure.isEvidenceValid('verify')).toBe(true);
    fields.BUS1.source = 'T2'; version++;
    expect(procedure.getEvidenceStatus('verify')).toMatchObject({ state: 'STALE' });
    expect(procedure.getEvidenceStatus('verify').reason).toContain('source');
    const restored = new ProcedureEngine(steps, dependencies); restored.restoreEvidence(procedure.exportEvidence());
    expect(restored.isEvidenceValid('verify')).toBe(false);
    restored.submitCheck('verify'); fields.BUS1.activePath = ['edge-B'];
    expect(restored.getEvidenceStatus('verify').reason).toContain('activePath');
    restored.submitCheck('verify'); fields.A.pos = 'TEST';
    expect(restored.getEvidenceStatus('verify').reason).toContain('pos');
  });
});
