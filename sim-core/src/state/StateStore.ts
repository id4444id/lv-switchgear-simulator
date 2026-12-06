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
import { normalizeGeneratorState } from '../engine/GeneratorProcess';
import { initialCabinet } from '../models/CabinetMechanism';

export interface StateSnapshot {
  id: string;
  timestamp: number;
  state: GlobalState;
  description?: string;
}

export interface StateStoreOptions {
  /** 全量设备检查点按插入顺序淘汰；日志由会话单独保留。 */
  snapshotLimit?: number;
}

export class StateStore {
  private currentState: GlobalState;
  private snapshots: StateSnapshot[] = [];
  private snapshotCounter: number = 0;
  private utilityFields = ['utilityA_ok', 'utilityB_ok'];
  /** 状态版本（I2-05c）：每次提交递增；延时任务凭版本判断状态是否已被其他命令改变 */
  private stateVersion: number = 0;

  private readonly snapshotLimit: number;
  private readonlyView?: Readonly<GlobalState>;

  constructor(initialState?: GlobalState, options: StateStoreOptions = {}) {
    const limit = options.snapshotLimit ?? 32;
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('snapshotLimit 必须是非负整数');
    this.snapshotLimit = limit;
    this.currentState = initialState ? this.cloneState(initialState) : this.createEmptyState();
  }

  /** 所有初始化/恢复提交都推进版本并废弃只读缓存。 */
  private commit(state: GlobalState): void {
    this.currentState = state;
    this.stateVersion += 1;
    this.readonlyView = undefined;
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
    this.utilityFields = topology.sources ? topology.sources.flatMap(source => source.availability.kind === 'utility' ? [source.availability.field] : []) : ['utilityA_ok', 'utilityB_ok'];
    // 配置电源必须有显式可用位；新增市电默认失电，旧A/B保留兼容初态。
    for (const source of topology.sources ?? []) if (source.availability.kind === 'utility') {
      const field = source.availability.field;
      if (field === 'gen') throw new Error('市电可用字段不能占用 gen');
      if (!Object.prototype.hasOwnProperty.call(state.sources, field)) state.sources[field] = false;
    }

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

    this.commit(state);
  }

  /**
   * 建立/校正抽出式断路器的柜内机构状态（B-01）。
   *
   * 必须在场景初态叠加之后调用：机构里的 currentPosition 必须与断路器实际位置一致。
   * 这样“同一物理状态”不依赖“是否曾经打开过三维柜门”，也让工具占用、储能手柄、
   * 钥匙阶段和锁牌准备的约束对所有入口同时生效。
   */
  initCabinets(): void {
    const state = this.currentState;
    const cabinets = { ...(state.cabinets ?? {}) };
    let changed = false;
    for (const [id, breaker] of Object.entries(state.breakers)) {
      if (!breaker.pos) continue; // 固定式开关 / ATS 没有柜内抽屉机构
      const existing = cabinets[id];
      if (!existing) {
        cabinets[id] = initialCabinet(breaker.pos);
        changed = true;
      } else if (existing.racking.currentPosition !== breaker.pos) {
        cabinets[id] = { ...existing, racking: { ...existing.racking, currentPosition: breaker.pos } };
        changed = true;
      }
    }
    if (changed) this.commit({ ...state, cabinets });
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
          linkedDevices: [...keyConfig.linkedDevices]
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
    keys?: Record<string,{location:string}>;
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
      for (const [field, value] of Object.entries(scenarioState.sources)) {
        if (!Object.prototype.hasOwnProperty.call(state.sources, field)) throw new Error(`场景引用未知电源可用字段: ${field}`);
        if (field !== 'gen' && typeof value !== 'boolean') throw new Error(`电源可用字段 ${field} 必须为布尔值`);
      }
      state.sources = {
        ...state.sources,
        ...scenarioState.sources,
        gen: scenarioState.sources.gen
          ? normalizeGeneratorState(scenarioState.sources.gen, state.sources.gen)
          : state.sources.gen
      };
      state.gen = state.sources.gen;
    }

    if(scenarioState.keys!==undefined){
      if(!scenarioState.keys||typeof scenarioState.keys!=='object'||Array.isArray(scenarioState.keys))throw new Error('初态钥匙位置必须为对象');
      for(const [id,value] of Object.entries(scenarioState.keys)){
        const key=state.keys[id];if(!key||!value||Object.keys(value).some(k=>k!=='location')||typeof value.location!=='string'||(value.location!=='OPERATOR'&&(!key.linkedDevices.includes(value.location)||!state.breakers[value.location])))throw new Error('未知钥匙、关联设备或非法初态钥匙字段');
        key.location=value.location;
      }
      for(const b of Object.values(state.breakers))if(b.keySlot&&state.keys[b.keySlot])b.keySlot=null;
      for(const key of Object.values(state.keys))if(key.location!=='OPERATOR'){
        const b=state.breakers[key.location];if(!b||b.keySlot)throw new Error('钥匙初态槽位重复或不支持');b.keySlot=key.keyId;
      }
    }
    for(const b of Object.values(state.breakers))if(b.control_mode!==undefined&&!['LOCAL','REMOTE'].includes(b.control_mode))throw new Error('无效控制模式初态');
    state.timestamp = Date.now();
    this.commit(this.cloneState(state));
  }

  /**
   * Get current state (immutable copy)
   */
  getState(): GlobalState {
    return this.cloneState(this.currentState);
  }

  /** 按状态版本缓存的深冻结视图；需要编辑候选状态时使用 getState() 的独立副本。 */
  getReadonlyState(): Readonly<GlobalState> {
    if (!this.readonlyView) {
      const freeze = (value: unknown): void => {
        if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
        for (const child of Object.values(value)) freeze(child);
        Object.freeze(value);
      };
      this.readonlyView = this.cloneState(this.currentState);
      freeze(this.readonlyView);
    }
    return this.readonlyView;
  }

  /**
   * Update state with a new state object
   */
  setState(newState: GlobalState, options: { versionFloor?: number } = {}): void {
    const floor = options.versionFloor ?? this.stateVersion;
    if (!Number.isSafeInteger(floor) || floor < 0) throw new Error('versionFloor 必须是非负整数');
    const state = this.cloneState(newState);
    this.stateVersion = Math.max(this.stateVersion, floor);
    state.timestamp = Date.now();
    this.commit(state);
  }

  /** 当前状态版本（I2-05c） */
  getVersion(): number {
    return this.stateVersion;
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
    if (this.snapshots.length > this.snapshotLimit) this.snapshots.splice(0, this.snapshots.length - this.snapshotLimit);
    return snapshotId;
  }

  /** @deprecated 设备快照不包含评分、故障与任务，不能作为会话撤销入口。 */
  rollbackToSnapshot(_snapshotId: string): boolean {
    throw new Error('设备级回滚已停用；请通过 ScenarioRunner.rollback 恢复完整会话检查点');
  }

  /**
   * Get all snapshots
   */
  getSnapshots(): StateSnapshot[] {
    return this.snapshots.map(snapshot => ({ ...snapshot, state: this.cloneState(snapshot.state) }));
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
    const value = this.currentState.breakers[breakerId];
    return value ? structuredClone(value) : undefined;
  }

  /**
   * Get switch state
   */
  getSwitch(switchId: string): FixedRotaryState | undefined {
    const value = this.currentState.switches[switchId];
    return value ? structuredClone(value) : undefined;
  }

  /**
   * Get ATS state
   */
  getATS(atsId: string): ATSState | undefined {
    const value = this.currentState.ats[atsId];
    return value ? structuredClone(value) : undefined;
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
    return this.utilityFields.some(field => this.currentState.sources[field] === true);
  }
}

export default StateStore;
