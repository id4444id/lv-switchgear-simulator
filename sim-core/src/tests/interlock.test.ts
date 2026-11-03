/**
 * Interlock Rules Tests
 * Tests for R1-R5, G1-G2 rules
 */

import { ConfigLoader } from '../config';
import { StateStore } from '../state';
import { RuleEngine } from '../engine/RuleEngine';
import { BreakerAction, ATSAction, GlobalState, BreakerState, ATSState } from '../types';

describe('Interlock Rules', () => {
  let configLoader: ConfigLoader;
  let stateStore: StateStore;
  let ruleEngine: RuleEngine;

  beforeAll(() => {
    configLoader = new ConfigLoader('./config-data');
    const topology = configLoader.loadTopology();
    const rules = configLoader.loadRules();

    stateStore = new StateStore();
    stateStore.initFromTopology(topology);
    ruleEngine = new RuleEngine(rules);
  });

  beforeEach(() => {
    // Reset state before each test
    const topology = configLoader.loadTopology();
    stateStore.initFromTopology(topology);
  });

  /**
   * Helper to set breaker state
   */
  function setBreaker(state: GlobalState, id: string, overrides: Partial<BreakerState>): GlobalState {
    return {
      ...state,
      breakers: {
        ...state.breakers,
        [id]: { ...state.breakers[id], ...overrides }
      }
    };
  }

  /**
   * Helper to set ATS state
   */
  function setATS(state: GlobalState, id: string, overrides: Partial<ATSState>): GlobalState {
    return {
      ...state,
      ats: {
        ...state.ats,
        [id]: {
          ...state.ats[id],
          ...overrides,
          contacts: overrides.contacts
            ? { ...state.ats[id].contacts, ...overrides.contacts }
            : state.ats[id].contacts
        }
      }
    };
  }

  /**
   * Helper to set node state
   */
  function setNode(state: GlobalState, id: string, energized: boolean): GlobalState {
    return {
      ...state,
      nodes: {
        ...state.nodes,
        [id]: { ...state.nodes[id], energized }
      }
    };
  }

  describe('R1 - ATS Backfeed Requires 3AA0 Isolated', () => {
    test('should block ATS_CLOSE_OUTPUT when 3AA0 is not isolated', () => {
      let state = stateStore.getState();

      // 3AA0 is closed and connected (not isolated)
      state = setBreaker(state, '3AA0', { contact: 'CLOSED', pos: 'CONNECTED' });

      const action: ATSAction = {
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R1_ATS_BACKFEED_REQUIRES_3AA0_ISOLATED');
    });

    test('should allow ATS_CLOSE_OUTPUT when 3AA0 is isolated', () => {
      let state = stateStore.getState();

      // 3AA0 is open and disconnected (isolated)
      state = setBreaker(state, '3AA0', { contact: 'OPEN', pos: 'DISCONNECTED' });

      const action: ATSAction = {
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(true);
    });
  });

  describe('R3 - Hard Block Tie During ATS Backfeed', () => {
    test('should block RACK_IN on 3AA6 when ATS is backfeeding from BUS4', () => {
      let state = stateStore.getState();

      // Set up backfeed condition
      state = setBreaker(state, '4AA4', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setATS(state, '3AA7', {
        selectedSource: 'NORMAL',
        contacts: {
          NORMAL_CONTACT: 'CLOSED',
          EMERG_CONTACT: 'OPEN',
          OUTPUT_ISOLATOR: 'CLOSED'
        }
      });
      state = setNode(state, 'BUS4', true);

      const action: BreakerAction = {
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED');
    });

    test('should block CLOSE on 4AA6 when ATS is backfeeding from BUS4', () => {
      let state = stateStore.getState();

      // Set up backfeed condition
      state = setBreaker(state, '4AA4', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '4AA6', { contact: 'OPEN', pos: 'CONNECTED' }); // Already racked in
      state = setATS(state, '3AA7', {
        selectedSource: 'NORMAL',
        contacts: {
          NORMAL_CONTACT: 'CLOSED',
          EMERG_CONTACT: 'OPEN',
          OUTPUT_ISOLATOR: 'CLOSED'
        }
      });
      state = setNode(state, 'BUS4', true);

      const action: BreakerAction = {
        type: 'BREAKER_CLOSE',
        breakerId: '4AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED');
    });

    test('should allow tie breaker operation when ATS is not backfeeding', () => {
      let state = stateStore.getState();

      // ATS output is open (not backfeeding)
      state = setATS(state, '3AA7', {
        selectedSource: 'NONE',
        contacts: {
          NORMAL_CONTACT: 'OPEN',
          EMERG_CONTACT: 'OPEN',
          OUTPUT_ISOLATOR: 'OPEN'
        }
      });

      const action: BreakerAction = {
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      // Should not be blocked by R3
      if (!result.allowed) {
        expect(result.ruleId).not.toBe('R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED');
      }
    });
  });

  describe('R4 - LOTO Tag Blocks 3AA6', () => {
    test('should block RACK_IN when 3AA6 has LOTO tag', () => {
      let state = stateStore.getState();

      // 3AA6 has LOTO tag
      state = setBreaker(state, '3AA6', {
        contact: 'OPEN',
        pos: 'DISCONNECTED',
        tag_LOTO: 'ON'
      });

      const action: BreakerAction = {
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      // Dynamic LOTO rule uses pattern: LOTO_DYNAMIC_BLOCK_{deviceId}
      expect(result.ruleId).toMatch(/^(R4_LOTO_TAG_BLOCKS_3AA6|LOTO_DYNAMIC_BLOCK_3AA6)$/);
    });

    test('should allow RACK_IN when LOTO tag is removed', () => {
      let state = stateStore.getState();

      // 3AA6 no LOTO tag
      state = setBreaker(state, '3AA6', {
        contact: 'OPEN',
        pos: 'DISCONNECTED',
        tag_LOTO: 'OFF'
      });

      const action: BreakerAction = {
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      // Should not be blocked by R4
      if (!result.allowed) {
        expect(result.ruleId).not.toBe('R4_LOTO_TAG_BLOCKS_3AA6');
      }
    });
  });

  describe('G1 - No Parallel T1-T2', () => {
    test('should block closing 1AA5 when both 1AA0 and 2AA0 are on', () => {
      let state = stateStore.getState();

      // Both transformers connected
      state = setBreaker(state, '1AA0', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '2AA0', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '1AA5', { contact: 'OPEN', pos: 'CONNECTED' });

      const action: BreakerAction = {
        type: 'BREAKER_CLOSE',
        breakerId: '1AA5'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('G1_NO_PARALLEL_T12');
    });

    test('should allow closing 1AA5 when 1AA0 is off', () => {
      let state = stateStore.getState();

      // Only T2 connected
      state = setBreaker(state, '1AA0', { contact: 'OPEN', pos: 'DISCONNECTED' });
      state = setBreaker(state, '2AA0', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '1AA5', { contact: 'OPEN', pos: 'CONNECTED', charged: true });

      const action: BreakerAction = {
        type: 'BREAKER_CLOSE',
        breakerId: '1AA5'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(true);
    });
  });

  describe('G2 - No Parallel T3-T4', () => {
    test('should block closing 3AA6 when both 3AA0 and 4AA0 are on', () => {
      let state = stateStore.getState();

      // Both transformers connected
      state = setBreaker(state, '3AA0', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '4AA0', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '3AA6', { contact: 'OPEN', pos: 'CONNECTED', tag_LOTO: 'OFF' });

      const action: BreakerAction = {
        type: 'BREAKER_CLOSE',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('G2_NO_PARALLEL_T34');
    });

    test('should allow closing 3AA6 when 4AA0 is off', () => {
      let state = stateStore.getState();

      // Only T3 connected
      state = setBreaker(state, '3AA0', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '4AA0', { contact: 'OPEN', pos: 'DISCONNECTED' });
      state = setBreaker(state, '3AA6', { contact: 'OPEN', pos: 'CONNECTED', tag_LOTO: 'OFF', charged: true });

      const action: BreakerAction = {
        type: 'BREAKER_CLOSE',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(true);
    });
  });

  describe('R3 - EMERGENCY Source Backfeed (Generator)', () => {
    test('should block RACK_IN on 3AA6 when ATS is backfeeding from Generator', () => {
      let state = stateStore.getState();

      // Set up EMERGENCY backfeed condition (generator powering BUS3)
      state = setBreaker(state, '3AA8', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setATS(state, '3AA7', {
        selectedSource: 'EMERGENCY',
        contacts: {
          NORMAL_CONTACT: 'OPEN',
          EMERG_CONTACT: 'CLOSED',
          OUTPUT_ISOLATOR: 'CLOSED'
        }
      });
      state = {
        ...state,
        gen: { running: true, ready: true }
      };

      const action: BreakerAction = {
        type: 'BREAKER_RACK_IN',
        breakerId: '3AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED');
    });

    test('should block CLOSE on 4AA6 when ATS is backfeeding from Generator', () => {
      let state = stateStore.getState();

      // Set up EMERGENCY backfeed condition
      state = setBreaker(state, '3AA8', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setBreaker(state, '4AA6', { contact: 'OPEN', pos: 'CONNECTED' });
      state = setATS(state, '3AA7', {
        selectedSource: 'EMERGENCY',
        contacts: {
          NORMAL_CONTACT: 'OPEN',
          EMERG_CONTACT: 'CLOSED',
          OUTPUT_ISOLATOR: 'CLOSED'
        }
      });
      state = {
        ...state,
        gen: { running: true, ready: true }
      };

      const action: BreakerAction = {
        type: 'BREAKER_CLOSE',
        breakerId: '4AA6'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED');
    });
  });

  describe('R2 - ATS BBM (Break-Before-Make)', () => {
    test('should block ATS_INTERNAL_COMMIT when both contacts are CLOSED', () => {
      let state = stateStore.getState();

      // Simulate BBM violation: both contacts closed
      state = setATS(state, '3AA7', {
        selectedSource: 'NORMAL',
        contacts: {
          NORMAL_CONTACT: 'CLOSED',
          EMERG_CONTACT: 'CLOSED', // Both closed - violation!
          OUTPUT_ISOLATOR: 'CLOSED'
        }
      });

      const action: ATSAction = {
        type: 'ATS_INTERNAL_COMMIT',
        atsId: '3AA7'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R2_ATS_MUTUAL_EXCLUSION_BBM');
    });

    test('should allow ATS_INTERNAL_COMMIT when only one contact is CLOSED', () => {
      let state = stateStore.getState();

      // Normal state: only NORMAL_CONTACT closed
      state = setATS(state, '3AA7', {
        selectedSource: 'NORMAL',
        contacts: {
          NORMAL_CONTACT: 'CLOSED',
          EMERG_CONTACT: 'OPEN',
          OUTPUT_ISOLATOR: 'CLOSED'
        }
      });

      const action: ATSAction = {
        type: 'ATS_INTERNAL_COMMIT',
        atsId: '3AA7'
      };

      const result = ruleEngine.evaluate(action, state);

      // Should not be blocked by R2
      if (!result.allowed) {
        expect(result.ruleId).not.toBe('R2_ATS_MUTUAL_EXCLUSION_BBM');
      }
    });
  });

  describe('R5 - ATS Source Availability', () => {
    test('should block ATS_SET_SOURCE to NORMAL when 4AA4 is not closed', () => {
      let state = stateStore.getState();

      // 4AA4 is open, BUS4 is energized
      state = setBreaker(state, '4AA4', { contact: 'OPEN', pos: 'CONNECTED' });
      state = setNode(state, 'BUS4', true);

      const action: ATSAction = {
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'NORMAL'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R5_ATS_SOURCE_AVAILABILITY');
    });

    test('should block ATS_SET_SOURCE to NORMAL when BUS4 is not energized', () => {
      let state = stateStore.getState();

      // 4AA4 is closed but BUS4 has no power
      state = setBreaker(state, '4AA4', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setNode(state, 'BUS4', false);

      const action: ATSAction = {
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'NORMAL'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R5_ATS_SOURCE_AVAILABILITY');
    });

    test('should allow ATS_SET_SOURCE to NORMAL when conditions are met', () => {
      let state = stateStore.getState();

      // 4AA4 is closed and BUS4 is energized
      state = setBreaker(state, '4AA4', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = setNode(state, 'BUS4', true);

      const action: ATSAction = {
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'NORMAL'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(true);
    });

    test('should block ATS_SET_SOURCE to EMERGENCY when generator is not ready', () => {
      let state = stateStore.getState();

      // Generator not ready
      state = setBreaker(state, '3AA8', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = {
        ...state,
        gen: { running: false, ready: false }
      };

      const action: ATSAction = {
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'EMERGENCY'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R5_ATS_SOURCE_AVAILABILITY');
    });

    test('should block ATS_SET_SOURCE to EMERGENCY when 3AA8 is not closed', () => {
      let state = stateStore.getState();

      // Generator ready but 3AA8 is open
      state = setBreaker(state, '3AA8', { contact: 'OPEN', pos: 'CONNECTED' });
      state = {
        ...state,
        gen: { running: true, ready: true }
      };

      const action: ATSAction = {
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'EMERGENCY'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(false);
      expect(result.ruleId).toBe('R5_ATS_SOURCE_AVAILABILITY');
    });

    test('should allow ATS_SET_SOURCE to EMERGENCY when conditions are met', () => {
      let state = stateStore.getState();

      // Generator ready and 3AA8 closed
      state = setBreaker(state, '3AA8', { contact: 'CLOSED', pos: 'CONNECTED' });
      state = {
        ...state,
        gen: { running: true, ready: true }
      };

      const action: ATSAction = {
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'EMERGENCY'
      };

      const result = ruleEngine.evaluate(action, state);

      expect(result.allowed).toBe(true);
    });
  });
});
