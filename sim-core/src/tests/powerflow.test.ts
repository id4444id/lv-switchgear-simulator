/**
 * Power Flow Solver Tests
 */

import { ConfigLoader } from '../config';
import { StateStore } from '../state';
import { PowerFlowSolver } from '../engine/PowerFlowSolver';
import { SourceType, GlobalState, BreakerState, ATSState } from '../types';

describe('PowerFlowSolver', () => {
  let configLoader: ConfigLoader;
  let stateStore: StateStore;
  let solver: PowerFlowSolver;

  beforeAll(() => {
    configLoader = new ConfigLoader('./config-data');
    const topology = configLoader.loadTopology();

    stateStore = new StateStore();
    stateStore.initFromTopology(topology);
    solver = new PowerFlowSolver(topology);
  });

  beforeEach(() => {
    const topology = configLoader.loadTopology();
    stateStore.initFromTopology(topology);
  });

  /**
   * Helper to modify state
   */
  function modifyState(
    state: GlobalState,
    breakers?: Record<string, Partial<BreakerState>>,
    switches?: Record<string, { contact: 'OPEN' | 'CLOSED' }>,
    ats?: Record<string, Partial<ATSState>>,
    sources?: Partial<GlobalState['sources']>
  ): GlobalState {
    const newState = JSON.parse(JSON.stringify(state));

    if (breakers) {
      for (const [id, override] of Object.entries(breakers)) {
        newState.breakers[id] = { ...newState.breakers[id], ...override };
      }
    }

    if (switches) {
      for (const [id, override] of Object.entries(switches)) {
        newState.switches[id] = { ...newState.switches[id], ...override };
      }
    }

    if (ats) {
      for (const [id, override] of Object.entries(ats)) {
        newState.ats[id] = {
          ...newState.ats[id],
          ...override,
          contacts: override.contacts
            ? { ...newState.ats[id].contacts, ...override.contacts }
            : newState.ats[id].contacts
        };
      }
    }

    if (sources) {
      newState.sources = { ...newState.sources, ...sources };
      if (sources.gen) {
        newState.gen = { ...newState.gen, ...sources.gen };
      }
    }

    return newState;
  }

  describe('Basic Power Flow', () => {
    test('should energize BUS1 when T1 is connected', () => {
      let state = stateStore.getState();

      // Close and connect 1AA0
      state = modifyState(state, {
        '1AA0': { contact: 'CLOSED', pos: 'CONNECTED' }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS1')?.energized).toBe(true);
      expect(result.nodes.get('BUS1')?.source).toBe(SourceType.T1);
    });

    test('should not energize BUS1 when 1AA0 is open', () => {
      let state = stateStore.getState();

      // 1AA0 is open
      state = modifyState(state, {
        '1AA0': { contact: 'OPEN', pos: 'CONNECTED' }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS1')?.energized).toBe(false);
    });

    test('should not energize BUS1 when 1AA0 is disconnected', () => {
      let state = stateStore.getState();

      // 1AA0 is disconnected (even if contact is closed)
      state = modifyState(state, {
        '1AA0': { contact: 'CLOSED', pos: 'DISCONNECTED' }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS1')?.energized).toBe(false);
    });
  });

  describe('Tie Breaker Power Flow', () => {
    test('should transfer power from BUS2 to BUS1 via tie', () => {
      let state = stateStore.getState();

      // T2 on, T1 off, tie closed
      state = modifyState(state, {
        '1AA0': { contact: 'OPEN', pos: 'DISCONNECTED' },
        '2AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '1AA5': { contact: 'CLOSED', pos: 'CONNECTED' }
      }, {
        '2AA5': { contact: 'CLOSED' }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS1')?.energized).toBe(true);
      expect(result.nodes.get('BUS2')?.energized).toBe(true);
      // Both should show T2 as source
      expect(result.nodes.get('BUS2')?.source).toBe(SourceType.T2);
    });

    test('should detect conflict when both T1 and T2 can reach BUS1', () => {
      let state = stateStore.getState();

      // Both T1 and T2 on, tie closed - creates conflict
      state = modifyState(state, {
        '1AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '2AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '1AA5': { contact: 'CLOSED', pos: 'CONNECTED' }
      }, {
        '2AA5': { contact: 'CLOSED' }
      });

      const result = solver.solve(state);

      // LINK_12 should have conflict
      const linkConflict = result.conflicts.find(c => c.nodeId === 'LINK_12');
      expect(linkConflict).toBeDefined();
    });
  });

  describe('ATS Power Flow', () => {
    test('should energize BUS3 via ATS from generator', () => {
      let state = stateStore.getState();

      // T3 off, generator on, ATS to emergency, output closed
      state = modifyState(state, {
        '3AA0': { contact: 'OPEN', pos: 'DISCONNECTED' },
        '3AA8': { contact: 'CLOSED', pos: 'CONNECTED' }
      }, undefined, {
        '3AA7': {
          selectedSource: 'EMERGENCY',
          contacts: {
            NORMAL_CONTACT: 'OPEN',
            EMERG_CONTACT: 'CLOSED',
            OUTPUT_ISOLATOR: 'CLOSED'
          }
        }
      }, {
        gen: { running: true, ready: true }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS3')?.energized).toBe(true);
      expect(result.nodes.get('GEN_BUS')?.energized).toBe(true);
    });

    test('should not energize BUS3 when ATS output is open', () => {
      let state = stateStore.getState();

      // Generator on, ATS to emergency, but output open
      state = modifyState(state, {
        '3AA0': { contact: 'OPEN', pos: 'DISCONNECTED' },
        '3AA8': { contact: 'CLOSED', pos: 'CONNECTED' }
      }, undefined, {
        '3AA7': {
          selectedSource: 'EMERGENCY',
          contacts: {
            NORMAL_CONTACT: 'OPEN',
            EMERG_CONTACT: 'CLOSED',
            OUTPUT_ISOLATOR: 'OPEN' // Output open
          }
        }
      }, {
        gen: { running: true, ready: true }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS3')?.energized).toBe(false);
    });

    test('should energize BUS3 via ATS from BUS4 (normal source)', () => {
      let state = stateStore.getState();

      // T3 off, T4 on, 4AA4 closed, ATS to normal
      state = modifyState(state, {
        '3AA0': { contact: 'OPEN', pos: 'DISCONNECTED' },
        '4AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '4AA4': { contact: 'CLOSED', pos: 'CONNECTED' }
      }, undefined, {
        '3AA7': {
          selectedSource: 'NORMAL',
          contacts: {
            NORMAL_CONTACT: 'CLOSED',
            EMERG_CONTACT: 'OPEN',
            OUTPUT_ISOLATOR: 'CLOSED'
          }
        }
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS3')?.energized).toBe(true);
      expect(result.nodes.get('BUS4')?.energized).toBe(true);
    });
  });

  describe('Utility Loss', () => {
    test('should de-energize buses when utility is lost', () => {
      let state = stateStore.getState();

      // All breakers closed, but utility is lost
      state = modifyState(state, {
        '1AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '2AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '3AA0': { contact: 'CLOSED', pos: 'CONNECTED' },
        '4AA0': { contact: 'CLOSED', pos: 'CONNECTED' }
      }, undefined, undefined, {
        utilityA_ok: false,
        utilityB_ok: false
      });

      const result = solver.solve(state);

      expect(result.nodes.get('BUS1')?.energized).toBe(false);
      expect(result.nodes.get('BUS2')?.energized).toBe(false);
      expect(result.nodes.get('BUS3')?.energized).toBe(false);
      expect(result.nodes.get('BUS4')?.energized).toBe(false);
    });
  });

  describe('Active Path Tracking', () => {
    test('should track active path for energized nodes', () => {
      let state = stateStore.getState();

      state = modifyState(state, {
        '1AA0': { contact: 'CLOSED', pos: 'CONNECTED' }
      });

      const result = solver.solve(state);

      expect(result.paths.get('BUS1')).toBeDefined();
      expect(result.paths.get('BUS1')?.length).toBeGreaterThan(0);
    });
  });
});
