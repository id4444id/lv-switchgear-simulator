/**
 * StateStore - Immutable state container with snapshot/rollback support
 */

import {
  GlobalState,
  NodeState,
  BreakerState,
  FixedRotaryState,
  ATSState,
  KeyState,
  SourcesState,
  GeneratorState,
  SourceType,
  TopologyConfig,
  TopologyDevice
} from '../types';
import { syncMT32Fields } from './reducers';

export interface StateSnapshot {
  id: string;
  timestamp: number;
  state: GlobalState;
  description?: string;
}

export class StateStore {
  private currentState: GlobalState;
  private snapshots: StateSnapshot[] = [];
  private snapshotCounter: number = 0;

  constructor(initialState?: GlobalState) {
    this.currentState = initialState || this.createEmptyState();
  }

  private createEmptyState(): GlobalState {
    return {
      nodes: {},
      breakers: {},
      switches: {},
      ats: {},
      keys: {},
      sources: {
        utilityA_ok: true,
        utilityB_ok: true,
        gen: { running: false, ready: false }
      },
      gen: { running: false, ready: false },
      timestamp: Date.now()
    };
  }

  /**
   * Initialize state from topology configuration
   */
  initFromTopology(topology: TopologyConfig): void {
    const state = this.createEmptyState();

    // Initialize nodes
    for (const node of topology.nodes) {
      state.nodes[node.id] = {
        id: node.id,
        energized: false,
        source: SourceType.NONE,
        conflict: false
      };
    }

    // Initialize devices based on type
    for (const device of topology.devices) {
      this.initDevice(state, device, topology.defaults);
    }

    // Initialize keys based on device groupings
    this.initKeys(state, topology);

    this.currentState = state;
  }

  /**
   * Initialize key interlocks based on topology configuration
   * Reads from topology.keys if available, otherwise falls back to legacy defaults
   */
  private initKeys(state: GlobalState, topology: TopologyConfig): void {
    // 优先从拓扑配置读取钥匙定义
    if (topology.keys && Array.isArray(topology.keys)) {
      for (const keyConfig of topology.keys) {
        state.keys[keyConfig.keyId] = {
          keyId: keyConfig.keyId,
          location: keyConfig.defaultLocation,
          linkedDevices: keyConfig.linkedDevices
        };
      }
    } else {
      // 兼容旧版本：使用默认硬编码配置 (将在未来版本移除)
      console.warn('[StateStore] topology.keys not found, using legacy hardcoded defaults');
      this.initKeysLegacy(state);
    }

    // Update breaker keySlot to reflect initial key locations
    for (const [keyId, keyState] of Object.entries(state.keys)) {
      if (keyState.location !== 'OPERATOR') {
        const breaker = state.breakers[keyState.location];
        if (breaker) {
          breaker.keySlot = keyId;
        }
      }
    }
  }

  /**
   * Legacy key initialization - for backward compatibility
   * @deprecated Use topology.keys configuration instead
   */
  private initKeysLegacy(state: GlobalState): void {
    state.keys['KEY_T1_LINK'] = {
      keyId: 'KEY_T1_LINK',
      location: '1AA0',
      linkedDevices: ['1AA0', '1AA5']
    };
    state.keys['KEY_T2'] = {
      keyId: 'KEY_T2',
      location: '2AA0',
      linkedDevices: ['2AA0']
    };
    state.keys['KEY_T3_LINK'] = {
      keyId: 'KEY_T3_LINK',
      location: '3AA0',
      linkedDevices: ['3AA0', '3AA6']
    };
    state.keys['KEY_T4_LINK'] = {
      keyId: 'KEY_T4_LINK',
      location: '4AA0',
      linkedDevices: ['4AA0', '4AA4', '4AA6']
    };
    state.keys['KEY_GEN'] = {
      keyId: 'KEY_GEN',
      location: '3AA8',
      linkedDevices: ['3AA8']
    };
  }

  private initDevice(state: GlobalState, device: TopologyDevice, defaults: TopologyConfig['defaults']): void {
    switch (device.type) {
      case 'ACB_DRAWOUT':
        state.breakers[device.id] = {
          id: device.id,
          contact: defaults.breaker_state.contact || 'OPEN',
          pos: defaults.breaker_state.pos || 'DISCONNECTED',
          charged: false
        };
        break;

      case 'ACB_DRAWOUT_WITH_LOTO':
        state.breakers[device.id] = {
          id: device.id,
          contact: defaults.breaker_state.contact || 'OPEN',
          pos: defaults.breaker_state.pos || 'DISCONNECTED',
          tag_LOTO: defaults.breaker_state.tag_LOTO || 'OFF',
          charged: false
        };
        break;

      case 'SWITCH_FIXED_ROTARY':
        state.switches[device.id] = {
          id: device.id,
          contact: defaults.switch_fixed_rotary_state.contact || 'OPEN'
        };
        break;

      case 'ATS_ASCO_BYPASS':
        const atsDefaults = defaults.ats_state;
        state.ats[device.id] = {
          id: device.id,
          mode: atsDefaults.mode || 'AUTO',
          selectedSource: atsDefaults.selectedSource || 'NONE',
          bypassHandle: atsDefaults.bypassHandle || 'AUTO',
          contacts: {
            NORMAL_CONTACT: atsDefaults.contacts?.NORMAL_CONTACT || 'OPEN',
            EMERG_CONTACT: atsDefaults.contacts?.EMERG_CONTACT || 'OPEN',
            OUTPUT_ISOLATOR: atsDefaults.contacts?.OUTPUT_ISOLATOR || 'OPEN'
          }
        };
        break;
    }
  }

  /**
   * Apply scenario initial state overrides
   */
  applyScenarioState(scenarioState: {
    breakers?: Record<string, Partial<BreakerState>>;
    switches?: Record<string, Partial<FixedRotaryState>>;
    ats?: Record<string, Partial<ATSState>>;
    sources?: Partial<SourcesState>;
  }): void {
    const state = this.cloneState(this.currentState);

    // Apply breaker overrides
    if (scenarioState.breakers) {
      for (const [id, override] of Object.entries(scenarioState.breakers)) {
        if (state.breakers[id]) {
          const merged = { ...state.breakers[id], ...override };
          // 初态触碰储能字段时做一致性收敛（charged 与 spring_energy 表达同一事实，
          // 以 override 意图为准，spring_energy 为规范字段），避免 UI 与校验各信一半
          if (override.spring_energy !== undefined) {
            merged.charged = override.spring_energy === 'CHARGED';
          } else if (override.charged !== undefined) {
            merged.spring_energy = override.charged ? 'CHARGED' : 'DISCHARGED';
          }
          syncMT32Fields(merged);
          state.breakers[id] = merged;
        } else if (state.switches[id]) {
          // Handle 2AA5 which is a switch
          state.switches[id] = { ...state.switches[id], ...override as Partial<FixedRotaryState> };
        } else {
          console.warn(`[StateStore] initState.breakers 引用了未知设备: ${id}（已忽略）`);
        }
      }
    }

    // Apply switch overrides
    if (scenarioState.switches) {
      for (const [id, override] of Object.entries(scenarioState.switches)) {
        if (state.switches[id]) {
          state.switches[id] = { ...state.switches[id], ...override };
        } else {
          console.warn(`[StateStore] initState.switches 引用了未知开关: ${id}（已忽略）`);
        }
      }
    }

    // Apply ATS overrides
    if (scenarioState.ats) {
      for (const [id, override] of Object.entries(scenarioState.ats)) {
        if (state.ats[id]) {
          state.ats[id] = {
            ...state.ats[id],
            ...override,
            contacts: override.contacts
              ? { ...state.ats[id].contacts, ...override.contacts }
              : state.ats[id].contacts
          };
        }
      }
    }

    // Apply sources overrides
    if (scenarioState.sources) {
      state.sources = {
        ...state.sources,
        ...scenarioState.sources,
        gen: scenarioState.sources.gen
          ? { ...state.sources.gen, ...scenarioState.sources.gen }
          : state.sources.gen
      };
      state.gen = state.sources.gen;
    }

    state.timestamp = Date.now();
    this.currentState = state;
  }

  /**
   * Get current state (immutable copy)
   */
  getState(): GlobalState {
    return this.cloneState(this.currentState);
  }

  /**
   * Update state with a new state object
   */
  setState(newState: GlobalState): void {
    this.currentState = this.cloneState(newState);
    this.currentState.timestamp = Date.now();
  }

  /**
   * Create a snapshot of current state
   */
  createSnapshot(description?: string): string {
    const snapshotId = `snapshot_${++this.snapshotCounter}`;
    this.snapshots.push({
      id: snapshotId,
      timestamp: Date.now(),
      state: this.cloneState(this.currentState),
      description
    });
    return snapshotId;
  }

  /**
   * Rollback to a specific snapshot
   */
  rollbackToSnapshot(snapshotId: string): boolean {
    const snapshot = this.snapshots.find(s => s.id === snapshotId);
    if (!snapshot) {
      return false;
    }
    this.currentState = this.cloneState(snapshot.state);
    return true;
  }

  /**
   * Get all snapshots
   */
  getSnapshots(): StateSnapshot[] {
    return [...this.snapshots];
  }

  /**
   * Clear all snapshots
   */
  clearSnapshots(): void {
    this.snapshots = [];
  }

  /**
   * Deep clone state object
   * Uses structuredClone when available for better performance
   */
  private cloneState(state: GlobalState): GlobalState {
    if (typeof structuredClone === 'function') {
      return structuredClone(state);
    }
    return JSON.parse(JSON.stringify(state));
  }

  // ============ Selectors ============

  /**
   * Check if a node is energized
   */
  isNodeEnergized(nodeId: string): boolean {
    return this.currentState.nodes[nodeId]?.energized || false;
  }

  /**
   * Get node source
   */
  getNodeSource(nodeId: string): SourceType {
    return this.currentState.nodes[nodeId]?.source || SourceType.NONE;
  }

  /**
   * Get breaker state
   */
  getBreaker(breakerId: string): BreakerState | undefined {
    return this.currentState.breakers[breakerId];
  }

  /**
   * Get switch state
   */
  getSwitch(switchId: string): FixedRotaryState | undefined {
    return this.currentState.switches[switchId];
  }

  /**
   * Get ATS state
   */
  getATS(atsId: string): ATSState | undefined {
    return this.currentState.ats[atsId];
  }

  /**
   * Check if breaker is in connected position with closed contact
   */
  isBreakerFullyOn(breakerId: string): boolean {
    const breaker = this.currentState.breakers[breakerId];
    if (!breaker) return false;
    return breaker.contact === 'CLOSED' && breaker.pos === 'CONNECTED';
  }

  /**
   * Check if switch is closed
   */
  isSwitchClosed(switchId: string): boolean {
    const sw = this.currentState.switches[switchId];
    if (!sw) return false;
    return sw.contact === 'CLOSED';
  }

  /**
   * Check if LOTO tag is on for a breaker
   */
  hasLOTOTag(breakerId: string): boolean {
    const breaker = this.currentState.breakers[breakerId];
    if (!breaker) return false;
    return breaker.tag_LOTO === 'ON';
  }

  /**
   * Get generator state
   */
  getGeneratorState(): GeneratorState {
    return { ...this.currentState.gen };
  }

  /**
   * Check if utility power is available
   */
  isUtilityAvailable(): boolean {
    return this.currentState.sources.utilityA_ok || this.currentState.sources.utilityB_ok;
  }
}

export default StateStore;
