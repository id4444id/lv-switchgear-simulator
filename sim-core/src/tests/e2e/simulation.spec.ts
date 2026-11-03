/**
 * Playwright E2E Tests for LV Switchgear Simulation Core
 *
 * These tests verify the complete simulation workflow including:
 * - Configuration loading
 * - State management
 * - Rule engine evaluation
 * - Power flow calculation
 * - Scenario execution
 */

import { test, expect } from '@playwright/test';
import { Simulation } from '../../index';
import { BreakerAction, SwitchAction, ATSAction, LOTOAction, SourceType } from '../../types';

// Test configuration path
const CONFIG_PATH = './config-data';

test.describe('Configuration Loading', () => {
  test('should load all configuration files successfully', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });

    // Verify topology is loaded
    const topology = sim.getTopology();
    expect(topology).toBeDefined();
    expect(topology.nodes.length).toBeGreaterThan(0);
    expect(topology.edges.length).toBeGreaterThan(0);

    // Verify rules are loaded
    const rules = sim.getRules();
    expect(rules).toBeDefined();
    expect(rules.rules.length).toBeGreaterThan(0);

    // Verify scenarios are available
    const scenarios = sim.getAvailableScenarios();
    expect(scenarios).toContain('S1_T1_MAINT_TO_T2');
    expect(scenarios).toContain('S2_T4_MAINT_TO_T3');
  });

  test('should load loads configuration', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const loads = sim.getLoads();

    expect(loads).toBeDefined();
    expect(Object.keys(loads.panels).length).toBeGreaterThan(0);
  });

  test('should load redundancy map', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const redundancy = sim.getRedundancyMap();

    expect(redundancy).toBeDefined();
    expect(redundancy.pairs.length).toBeGreaterThan(0);
  });
});

test.describe('State Management', () => {
  test('should initialize default state correctly', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const state = sim.getState();

    // Check breakers exist
    expect(state.breakers).toBeDefined();
    expect(state.breakers['1AA0']).toBeDefined();
    expect(state.breakers['2AA0']).toBeDefined();
    expect(state.breakers['3AA0']).toBeDefined();
    expect(state.breakers['4AA0']).toBeDefined();

    // Check ATS exists
    expect(state.ats).toBeDefined();
    expect(state.ats['3AA7']).toBeDefined();
  });

  test('should support state snapshots and rollback', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Take snapshot
    const snapshotId = runner.takeSnapshot();
    expect(snapshotId).toBeDefined();

    // Modify state
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
    let state = runner.getState();
    expect(state.breakers['1AA0'].contact).toBe('OPEN');

    // Rollback
    const rollbackSuccess = runner.rollback(snapshotId);
    expect(rollbackSuccess).toBe(true);
    state = runner.getState();
    expect(state.breakers['1AA0'].contact).toBe('CLOSED');
  });
});

test.describe('Power Flow Solver', () => {
  test('should calculate energized state correctly', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Initially all buses should be energized
    expect(runner.isNodeEnergized('BUS1')).toBe(true);
    expect(runner.isNodeEnergized('BUS2')).toBe(true);
    expect(runner.isNodeEnergized('BUS3')).toBe(true);
    expect(runner.isNodeEnergized('BUS4')).toBe(true);
  });

  test('should de-energize bus when breaker opens', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Open 1AA0
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);

    // BUS1 should be de-energized
    expect(runner.isNodeEnergized('BUS1')).toBe(false);

    // Other buses should still be energized
    expect(runner.isNodeEnergized('BUS2')).toBe(true);
    expect(runner.isNodeEnergized('BUS3')).toBe(true);
    expect(runner.isNodeEnergized('BUS4')).toBe(true);
  });

  test('should track power source correctly', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    const state = runner.getState();
    expect(state.nodes['BUS1'].source).toBe(SourceType.T1);
    expect(state.nodes['BUS2'].source).toBe(SourceType.T2);
    expect(state.nodes['BUS3'].source).toBe(SourceType.T3);
    expect(state.nodes['BUS4'].source).toBe(SourceType.T4);
  });
});

test.describe('Rule Engine - Interlock Rules', () => {
  test('R1: should block ATS output when 3AA0 is not isolated', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S3_ATS_BACKFEED_BUS3');
    runner.start();

    // 搭建到能触达 R1 的状态：发电机就绪 → 3AA8 合闸 → ATS 选应急源
    runner.executeAction({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '3AA8' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '3AA8' } as BreakerAction);
    const srcResult = runner.executeAction({
      type: 'ATS_SET_SOURCE',
      atsId: '3AA7',
      requestedSource: 'EMERGENCY'
    } as ATSAction);
    expect(srcResult.success).toBe(true);

    // Try to close ATS output without isolating 3AA0
    const result = runner.executeAction({
      type: 'ATS_CLOSE_OUTPUT',
      atsId: '3AA7'
    } as ATSAction);

    expect(result.allowed).toBe(false);
    // R1：3AA0 未隔离时禁止 ATS 输出（防并列/倒送）
    const r1BlockedBy = result.ruleViolation?.ruleId ?? result.error ?? '';
    expect(r1BlockedBy).toMatch(/R1|3AA0/);
  });

  test('R2: ATS should enforce BBM (Break-Before-Make)', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S3_ATS_BACKFEED_BUS3');
    runner.start();

    // The ATS model should enforce BBM (Break-Before-Make)
    const state = runner.getState();
    const ats = state.ats['3AA7'];

    // Both contacts should never be closed simultaneously
    const bothClosed = ats.contacts.NORMAL_CONTACT === 'CLOSED' &&
      ats.contacts.EMERG_CONTACT === 'CLOSED';
    expect(bothClosed).toBe(false);
  });

  test('R3: should block tie breakers during ATS backfeed from BUS4', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S3_ATS_BACKFEED_BUS3');
    runner.start();

    // Restore utility power
    runner.executeAction({
      type: 'SOURCE_CHANGE',
      payload: { utilityA_ok: true, utilityB_ok: true }
    });

    // Setup: Isolate 3AA0
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '3AA0' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);

    // Setup: Close 4AA4 for normal source
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '4AA4' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '4AA4' } as BreakerAction);

    // ATS to normal and close output
    runner.executeAction({
      type: 'ATS_SET_SOURCE',
      atsId: '3AA7',
      requestedSource: 'NORMAL'
    } as ATSAction);

    runner.executeAction({
      type: 'ATS_CLOSE_OUTPUT',
      atsId: '3AA7'
    } as ATSAction);

    // Remove LOTO from 3AA6
    runner.executeAction({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);

    // Try to rack in 3AA6 - should be blocked by R3
    const result = runner.executeAction({
      type: 'BREAKER_RACK_IN',
      breakerId: '3AA6'
    } as BreakerAction);

    expect(result.allowed).toBe(false);
    expect(result.ruleViolation?.ruleId).toContain('R3');
  });

  test('R4: should block 3AA6 operations when LOTO is attached', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S2_T4_MAINT_TO_T3');
    runner.start();

    // 3AA6 has LOTO attached by default in S2 scenario
    const result = runner.executeAction({
      type: 'BREAKER_RACK_IN',
      breakerId: '3AA6'
    } as BreakerAction);

    expect(result.allowed).toBe(false);
    // R4 可由设备模型（LOTO）或规则层拦截
    const r4BlockedBy = result.ruleViolation?.ruleId ?? result.error ?? '';
    expect(r4BlockedBy).toMatch(/R4|LOTO|挂牌/);
  });

  test('G1: should block tie when both T1 and T2 transformers are on', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Rack in 1AA5
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);

    // Try to close 1AA5 - should be blocked by G1
    const result = runner.executeAction({
      type: 'BREAKER_CLOSE',
      breakerId: '1AA5'
    } as BreakerAction);

    expect(result.allowed).toBe(false);
    // 双进线带电时合联络：被 KEY_INTERLOCK（block 档钥匙即物理防并列）或 G1 规则拦截
    const g1BlockedBy = result.ruleViolation?.ruleId ?? result.error ?? '';
    expect(g1BlockedBy).toMatch(/G1|KEY/);
  });

  test('G2: should block tie when both T3 and T4 transformers are on', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S2_T4_MAINT_TO_T3');
    runner.start();

    // Remove LOTO first
    runner.executeAction({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);

    // Rack in 3AA6
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '3AA6' } as BreakerAction);

    // Try to close 3AA6 - should be blocked by G2
    const result = runner.executeAction({
      type: 'BREAKER_CLOSE',
      breakerId: '3AA6'
    } as BreakerAction);

    expect(result.allowed).toBe(false);
    expect(result.ruleViolation?.ruleId).toContain('G2');
  });
});

test.describe('Scenario S1: T1 Maintenance to T2 Transfer', () => {
  test('should complete full transfer workflow', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Step 1: Open 1AA0
    let result = runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
    expect(result.success).toBe(true);
    expect(runner.isNodeEnergized('BUS1')).toBe(false);

    // Step 2: Rack out 1AA0
    result = runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
    expect(result.success).toBe(true);

    // Step 2.5: 转移 T1 联锁钥匙（block 档）
    result = runner.executeAction({ type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
    expect(result.success).toBe(true);

    // Step 3: Rack in and close 1AA5
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);
    expect(result.success).toBe(true);

    // Step 4: Close 2AA5
    result = runner.executeAction({ type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
    expect(result.success).toBe(true);

    // Verify BUS1 is energized from T2
    expect(runner.isNodeEnergized('BUS1')).toBe(true);
    const state = runner.getState();
    expect(state.nodes['BUS1'].source).toBe(SourceType.T2);
  });

  test('should record operation log', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);

    const log = runner.getOperationLog();
    expect(log.length).toBeGreaterThan(0);
    expect(log[0].action.type).toBe('BREAKER_OPEN');
  });
});

test.describe('Scenario S2: T4 Maintenance to T3 Transfer', () => {
  test('should complete full transfer workflow', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S2_T4_MAINT_TO_T3');
    runner.start();

    // Step 1: Open 4AA0
    let result = runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '4AA0' } as BreakerAction);
    expect(result.success).toBe(true);
    expect(runner.isNodeEnergized('BUS4')).toBe(false);

    // Step 2: Rack out 4AA0
    result = runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '4AA0' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '4AA0' } as BreakerAction);
    expect(result.success).toBe(true);

    // Step 3: Remove LOTO from 3AA6
    result = runner.executeAction({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);
    expect(result.success).toBe(true);

    // Step 4: Rack in and close 3AA6
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '3AA6' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '3AA6' } as BreakerAction);
    expect(result.success).toBe(true);

    // Step 5: Rack in and close 4AA6
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA6' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA6' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '4AA6' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '4AA6' } as BreakerAction);
    expect(result.success).toBe(true);

    // Verify BUS4 is energized from T3
    expect(runner.isNodeEnergized('BUS4')).toBe(true);
    const state = runner.getState();
    expect(state.nodes['BUS4'].source).toBe(SourceType.T3);
  });

  test('should verify LOTO safety mechanism', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S2_T4_MAINT_TO_T3');
    runner.start();

    // Check initial LOTO state
    const initialState = runner.getState();
    expect(initialState.breakers['3AA6'].tag_LOTO).toBe('ON');

    // Try to rack in without removing LOTO - should fail
    const result = runner.executeAction({
      type: 'BREAKER_RACK_IN',
      breakerId: '3AA6'
    } as BreakerAction);

    expect(result.allowed).toBe(false);

    // Remove LOTO
    runner.executeAction({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);

    // Now rack in should succeed
    const result2 = runner.executeAction({
      type: 'BREAKER_RACK_IN',
      breakerId: '3AA6'
    } as BreakerAction);

    expect(result2.success).toBe(true);
  });
});

test.describe('Scenario S3: ATS Backfeed BUS3', () => {
  test('should complete full ATS backfeed workflow', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S3_ATS_BACKFEED_BUS3');
    runner.start();

    // Step 1: Isolate 3AA0
    let result = runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '3AA0' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);
    expect(result.success).toBe(true);

    // Step 2: Start generator (rack in and close 3AA8)
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '3AA8' } as BreakerAction);
    expect(result.success).toBe(true);
    result = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '3AA8' } as BreakerAction);
    expect(result.success).toBe(true);

    // Start generator
    result = runner.executeAction({
      type: 'SOURCE_CHANGE',
      payload: { gen: { ready: true, running: true } }
    });
    expect(result.success).toBe(true);

    // Step 3: Switch ATS to emergency source
    result = runner.executeAction({
      type: 'ATS_SET_SOURCE',
      atsId: '3AA7',
      requestedSource: 'EMERGENCY'
    } as ATSAction);
    expect(result.success).toBe(true);

    // Step 4: Close ATS output
    result = runner.executeAction({
      type: 'ATS_CLOSE_OUTPUT',
      atsId: '3AA7'
    } as ATSAction);
    expect(result.success).toBe(true);

    // Verify BUS3 is energized from generator
    expect(runner.isNodeEnergized('BUS3')).toBe(true);
    const state = runner.getState();
    expect(state.nodes['BUS3'].source).toBe(SourceType.GEN);
  });

  test('should verify R1 interlock during ATS backfeed', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S3_ATS_BACKFEED_BUS3');
    runner.start();

    // 搭建到能触达 R1 的状态：发电机就绪 → 3AA8 合闸 → ATS 选应急源
    runner.executeAction({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '3AA8' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '3AA8' } as BreakerAction);
    const srcResult = runner.executeAction({
      type: 'ATS_SET_SOURCE',
      atsId: '3AA7',
      requestedSource: 'EMERGENCY'
    } as ATSAction);
    expect(srcResult.success).toBe(true);

    // 3AA0 仍在 CLOSED/CONNECTED（未隔离），关闭 ATS 输出必须被 R1 拦截
    const result = runner.executeAction({
      type: 'ATS_CLOSE_OUTPUT',
      atsId: '3AA7'
    } as ATSAction);

    expect(result.allowed).toBe(false);
    const r1BlockedBy = result.ruleViolation?.ruleId ?? result.error ?? '';
    expect(r1BlockedBy).toMatch(/R1|3AA0/);
  });
});

test.describe('Load Management', () => {
  test('should categorize loads by tier', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const loadManager = sim.getLoadManager();

    const l0Loads = loadManager.getLoadsByTier('L0');
    const l1Loads = loadManager.getLoadsByTier('L1');
    const l2Loads = loadManager.getLoadsByTier('L2');

    expect(l0Loads.length).toBeGreaterThan(0);
    expect(l2Loads.length).toBeGreaterThan(0);
  });

  test('should check redundancy pairs', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    const loadManager = sim.getLoadManager();
    const redundancyStatus = loadManager.checkAllRedundancy(runner.getState());

    // With all buses energized, redundancy pairs should be OK
    expect(redundancyStatus.length).toBeGreaterThan(0);
    const bothOk = redundancyStatus.filter(r => r.status === 'BOTH_OK');
    expect(bothOk.length).toBeGreaterThan(0);
  });

  test('should provide load shedding suggestions', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const loadManager = sim.getLoadManager();

    const suggestions = loadManager.getSheddingSuggestions('GEN_LIMITED_ESSENTIALS');

    // Should suggest shedding L2 loads
    expect(suggestions.length).toBeGreaterThan(0);
    for (const circuit of suggestions) {
      expect(circuit.tier).toBe('L2');
    }
  });
});

test.describe('Scoring System', () => {
  test('should calculate score based on violations', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Complete scenario without violations
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
      // 转移 T1 联锁钥匙（KEY_T1_LINK 为 block 档）
      runner.executeAction({ type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
      runner.executeAction({ type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);

    const score = runner.getScore();
    expect(score).toBe(100);
  });

  test('should deduct points for rule violations', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // Try to violate G1 rule
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction); // Should be blocked

    const violations = runner.getViolations();
    expect(violations.length).toBeGreaterThan(0);
  });
});

test.describe('Edge Cases and Error Handling', () => {
  test('should prevent rack out while breaker is closed', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // 1AA0 is closed initially, try to rack out
    const result = runner.executeAction({
      type: 'BREAKER_RACK_OUT',
      breakerId: '1AA0'
    } as BreakerAction);

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });

  test('should prevent rack in while breaker is closed', async () => {
    const sim = new Simulation({ configPath: CONFIG_PATH });
    const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');
    runner.start();

    // 先合法隔离 1AA0 并转移钥匙，再合闸 1AA5
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
    runner.executeAction({ type: 'KEY_REMOVE', keyId: 'KEY_T1_LINK', deviceId: '1AA0' } as any);
    runner.executeAction({ type: 'KEY_INSERT', keyId: 'KEY_T1_LINK', deviceId: '1AA5' } as any);

    const rackInResult = runner.executeAction({
      type: 'BREAKER_RACK_IN',
      breakerId: '1AA5'
    } as BreakerAction);
    expect(rackInResult.success).toBe(true);
    runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
    runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);

    // Verify 1AA5 is now CLOSED
    const state = runner.getState();
    expect(state.breakers['1AA5'].contact).toBe('CLOSED');

    // 合闸状态下再摇入必须被拒绝
    const rackInWhileClosed = runner.executeAction({
      type: 'BREAKER_RACK_IN',
      breakerId: '1AA5'
    } as BreakerAction);
    expect(rackInWhileClosed.success).toBe(false);
    expect(rackInWhileClosed.error).toBeDefined();
  });
});
