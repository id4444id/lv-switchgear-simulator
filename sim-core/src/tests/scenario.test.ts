/**
 * Scenario Tests
 * Tests for S1, S2, S3 scenarios
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { BreakerAction, SwitchAction, ATSAction, LOTOAction } from '../types';

describe('Scenario Tests', () => {
  let configLoader: ConfigLoader;

  beforeAll(() => {
    configLoader = new ConfigLoader('./config-data');
  });

  describe('S1: T1 Maintenance to T2 Transfer', () => {
    let runner: ScenarioRunner;

    beforeEach(() => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');

      runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();
    });

    afterEach(() => {
      runner.stop();
    });

    test('should transfer BUS1 to T2 via tie breakers', async () => {
      // Initial: 1AA0 CLOSED/CONNECTED, 2AA0 CLOSED/CONNECTED
      // Need to: isolate T1, enable tie

      // Step 1: Open 1AA0
      let result = runner.executeAction({
        type: 'BREAKER_OPEN',
        breakerId: '1AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 1.5: 拔出 T1 联锁钥匙（KEY_T1_LINK 为 block 档，合联络前必须转移钥匙）
      result = runner.executeAction({
        type: 'KEY_REMOVE',
        keyId: 'KEY_T1_LINK',
        deviceId: '1AA0'
      } as any);
      expect(result.success).toBe(true);

      // Step 2: Rack out 1AA0
      result = runner.executeAction({
        type: 'BREAKER_RACK_OUT',
        breakerId: '1AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_OUT',
        breakerId: '1AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 2.5: 钥匙插入 1AA5
      result = runner.executeAction({
        type: 'KEY_INSERT',
        keyId: 'KEY_T1_LINK',
        deviceId: '1AA5'
      } as any);
      expect(result.success).toBe(true);

      // Step 3: Rack in 1AA5
      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '1AA5'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '1AA5'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 4: Charge and close 1AA5
      result = runner.executeAction({
        type: 'BREAKER_CHARGE',
        breakerId: '1AA5'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_CLOSE',
        breakerId: '1AA5'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 5: Close 2AA5 (fixed rotary switch)
      result = runner.executeAction({
        type: 'SWITCH_CLOSE',
        switchId: '2AA5'
      } as SwitchAction);
      expect(result.success).toBe(true);

      // Verify BUS1 is energized
      expect(runner.isNodeEnergized('BUS1')).toBe(true);

      // Verify no rule violations
      expect(runner.getViolations().length).toBe(0);

      // Check objectives
      const objectives = runner.checkObjectives();
      const obj1 = objectives.find(o => o.id === 'OBJ1');
      expect(obj1?.passed).toBe(true);
    });

    test('should block closing tie when both transformers are on (G1)', async () => {
      // Try to close 1AA5 without first isolating 1AA0
      // 1AA0 is already CLOSED/CONNECTED in init state

      // Rack in and charge 1AA5
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);

      // Try to close - must be blocked（KEY_T1_LINK 为 block 档：钥匙未转移时被 KEY_INTERLOCK 拦截；
      // 该拦锁本身正是"两路不能同时合闸"的物理实现）
      const result = runner.executeAction({
        type: 'BREAKER_CLOSE',
        breakerId: '1AA5'
      } as BreakerAction);

      expect(result.allowed).toBe(false);
      const blockedBy = result.ruleViolation?.ruleId ?? result.error ?? '';
      expect(blockedBy).toMatch(/G1_NO_PARALLEL_T12|KEY_INTERLOCK/);
    });
  });

  describe('S2: T4 Maintenance to T3 Transfer', () => {
    let runner: ScenarioRunner;

    beforeEach(() => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S2_T4_MAINT_TO_T3');

      runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();
    });

    afterEach(() => {
      runner.stop();
    });

    test('should transfer BUS4 to T3 via tie breakers', async () => {
      // Step 1: Open 4AA0
      let result = runner.executeAction({
        type: 'BREAKER_OPEN',
        breakerId: '4AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 2: Rack out 4AA0
      result = runner.executeAction({
        type: 'BREAKER_RACK_OUT',
        breakerId: '4AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_OUT',
        breakerId: '4AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 3: Remove LOTO from 3AA6
      result = runner.executeAction({
        type: 'LOTO_REMOVE',
        breakerId: '3AA6'
      } as LOTOAction);
      expect(result.success).toBe(true);

      // Step 4: Rack in 3AA6
      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 5: Charge and close 3AA6
      result = runner.executeAction({
        type: 'BREAKER_CHARGE',
        breakerId: '3AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_CLOSE',
        breakerId: '3AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 6: Rack in and close 4AA6
      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '4AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '4AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_CHARGE',
        breakerId: '4AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_CLOSE',
        breakerId: '4AA6'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Verify BUS4 is energized
      expect(runner.isNodeEnergized('BUS4')).toBe(true);

      // Verify no critical violations
      const violations = runner.getViolations();
      const criticalViolations = violations.filter(v =>
        v.ruleId === 'R4_LOTO_TAG_BLOCKS_3AA6' ||
        v.ruleId === 'G2_NO_PARALLEL_T34'
      );
      expect(criticalViolations.length).toBe(0);
    });

    test('should block operations on 3AA6 when LOTO is attached (R4)', async () => {
      // 3AA6 has LOTO tag in init state

      // Try to rack in 3AA6 without removing LOTO - should be blocked
      const result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      } as BreakerAction);

      expect(result.allowed).toBe(false);
      // Could be blocked by device model, dynamic LOTO rule, or static R4 rule
      if (result.ruleViolation?.ruleId) {
        expect(result.ruleViolation.ruleId).toMatch(/^(R4_LOTO_TAG_BLOCKS_3AA6|LOTO_DYNAMIC_BLOCK_3AA6)$/);
      } else {
        // Blocked by device model check - error should mention LOTO
        expect(result.error).toBeDefined();
        expect(result.error).toMatch(/LOTO|挂牌|禁止/);
      }
    });
  });

  describe('S3: Blackout to Generator ATS Backfeed', () => {
    let runner: ScenarioRunner;

    beforeEach(() => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');

      runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();
    });

    afterEach(() => {
      runner.stop();
    });

    test('should backfeed BUS3 via ATS from generator', async () => {
      // Step 1: Open and rack out 3AA0
      let result = runner.executeAction({
        type: 'BREAKER_OPEN',
        breakerId: '3AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_OUT',
        breakerId: '3AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_OUT',
        breakerId: '3AA0'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 2: Rack in and close 3AA8 (generator breaker)
      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA8'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA8'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_CHARGE',
        breakerId: '3AA8'
      } as BreakerAction);
      expect(result.success).toBe(true);

      result = runner.executeAction({
        type: 'BREAKER_CLOSE',
        breakerId: '3AA8'
      } as BreakerAction);
      expect(result.success).toBe(true);

      // Step 3: Start generator
      result = runner.executeAction({
        type: 'SOURCE_CHANGE',
        payload: { gen: { running: true, ready: true } }
      });
      expect(result.success).toBe(true);

      // Step 4: Set ATS to emergency
      result = runner.executeAction({
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'EMERGENCY'
      } as ATSAction);
      expect(result.success).toBe(true);

      // Step 5: Close ATS output
      result = runner.executeAction({
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      } as ATSAction);
      expect(result.success).toBe(true);

      // Verify BUS3 is energized
      expect(runner.isNodeEnergized('BUS3')).toBe(true);

      // Check state
      const state = runner.getState();
      expect(state.ats['3AA7'].selectedSource).toBe('EMERGENCY');
      expect(state.ats['3AA7'].contacts.OUTPUT_ISOLATOR).toBe('CLOSED');
    });

    test('should block ATS output when 3AA0 is not isolated (R1)', async () => {
      // 3AA0 is CLOSED/CONNECTED in init state

      // Try to close ATS output without isolating 3AA0
      const result = runner.executeAction({
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      } as ATSAction);

      expect(result.allowed).toBe(false);
      // Could be blocked by device model or R1 rule
      if (result.ruleViolation) {
        expect(result.ruleViolation.ruleId).toBe('R1_ATS_BACKFEED_REQUIRES_3AA0_ISOLATED');
      } else {
        // Blocked by device model check
        expect(result.error).toBeDefined();
      }
    });

    test('should block tie breakers when ATS is backfeeding from BUS4 (R3)', async () => {
      // This test needs utility power available, so we need to restore it first
      // In S3 scenario, utility is lost at T+0, we need a different setup

      // Restore utility first
      runner.executeAction({
        type: 'SOURCE_CHANGE',
        payload: { utilityA_ok: true, utilityB_ok: true }
      });

      // Set up ATS backfeed from BUS4 (normal source)
      // First isolate 3AA0
      runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '3AA0' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);

      // 4AA0 should still be closed/connected from init, providing BUS4 power
      // Set up 4AA4 for normal source
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '4AA4' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '4AA4' } as BreakerAction);

      // Verify BUS4 is energized now
      expect(runner.isNodeEnergized('BUS4')).toBe(true);

      // ATS to normal and close output
      const atsResult = runner.executeAction({
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'NORMAL'
      } as ATSAction);
      expect(atsResult.success).toBe(true);

      const outputResult = runner.executeAction({
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      } as ATSAction);
      expect(outputResult.success).toBe(true);

      // Now try to operate tie breakers - should be blocked by R3
      // Remove LOTO first
      runner.executeAction({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);

      const result = runner.executeAction({
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      } as BreakerAction);

      expect(result.allowed).toBe(false);
      expect(result.ruleViolation?.ruleId).toBe('R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED');
    });
  });
});
