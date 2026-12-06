/**
 * Reducers - Pure functions for state transformations
 * These functions take current state and an action, return new state
 *
 * NOTE: Device model validation should be performed BEFORE calling reducers.
 * Reducers assume preconditions are met and will silently skip invalid operations.
 */

import {
  GlobalState,
  BreakerState,
  FixedRotaryState,
  ATSState,
  Action,
  BreakerAction,
  SwitchAction,
  LOTOAction,
  ATSAction,
  KeyAction,
  SourceChangeAction,
  ATSSelectedSource
} from '../types';

import { normalizeGeneratorState } from '../engine/GeneratorProcess';
import { atsTransferPhase } from '../models/ATS_ASCO_BYPASS';
import { SAFETY_ACTION_TYPES } from '../types/safetyActions';

/**
 * Custom clone function with structuredClone fallback
 * More efficient than JSON.parse/stringify for complex objects
 */
function cloneState(state: GlobalState): GlobalState {
  // Use structuredClone if available (Node 17+, modern browsers)
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  // Fallback to JSON clone
  return JSON.parse(JSON.stringify(state));
}

/**
 * 同步 MT32 真实建模字段
 * 根据当前位置更新 position_contacts, engagement
 */
export function syncMT32Fields(breaker: BreakerState): void {
  // 更新位置触点 (CE/CT/CD) - 只有一个为 true
  breaker.position_contacts = {
    CE: breaker.pos === 'CONNECTED',
    CT: breaker.pos === 'TEST',
    CD: breaker.pos === 'DISCONNECTED'
  };

  // 更新接入状态
  // Connected: 一次+二次 都接入
  // Test: 一次断开, 二次接入 (可测试控制)
  // Disconnected: 一次+二次 都断开
  breaker.engagement = {
    primary_clusters: breaker.pos === 'CONNECTED' ? 'ENGAGED' : 'DISENGAGED',
    secondary_control: breaker.pos === 'DISCONNECTED' ? 'DISENGAGED' : 'ENGAGED'
  };

  // 初始化 trip_state / protection_indication (如果未设置)
  if (!breaker.trip_state) {
    breaker.trip_state = 'NOT_TRIPPED';
  }
  if (!breaker.protection_indication) {
    breaker.protection_indication = 'NORMAL';
  }

  // 统一 charged 与 spring_energy（两个字段表达同一事实，禁止出现互相矛盾的组合）
  if (breaker.charged === undefined && breaker.spring_energy !== undefined) {
    breaker.charged = breaker.spring_energy === 'CHARGED';
  }
  if (breaker.spring_energy === undefined && breaker.charged !== undefined) {
    breaker.spring_energy = breaker.charged ? 'CHARGED' : 'DISCHARGED';
  }
}

/**
 * Breaker OPEN reducer
 */
export function reduceBreakerOpen(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  breaker.contact = 'OPEN';
  // I2-02a：分闸不无条件清除合闸弹簧储能（弹簧状态保留，由前态与配置决定）
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Breaker CLOSE reducer
 */
export function reduceBreakerClose(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  // Precondition: 分离位禁止合闸（试验位本体合闸是否允许由设备能力在模型层把关；
  // 一次送电由潮流求解的 CONNECTED 条件保证，I2-03c）
  if (breaker.pos === 'DISCONNECTED') {
    console.warn(`[Reducer] Cannot close ${action.breakerId}: at DISCONNECTED position`);
    return state;
  }

  // Precondition: must be charged (spring energy stored)
  if (breaker.spring_energy === 'DISCHARGED') {
    console.warn(`[Reducer] Cannot close ${action.breakerId}: spring not charged`);
    return state;
  }

  // Precondition: must not be tripped（防线：模型校验应先拦截，这里兜底）
  if (breaker.trip_state === 'TRIPPED') {
    console.warn(`[Reducer] Cannot close ${action.breakerId}: tripped, must reset first`);
    return state;
  }

  breaker.contact = 'CLOSED';
  breaker.charged = false;
  breaker.spring_energy = 'DISCHARGED'; // Closing uses stored energy
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Breaker RACK_OUT reducer
 */
export function reduceBreakerRackOut(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  // Must be OPEN before racking out
  if (breaker.contact !== 'OPEN') {
    console.warn(`[Reducer] Cannot rack out ${action.breakerId}: contact must be OPEN`);
    return state;
  }

  // Progress through positions: CONNECTED -> TEST -> DISCONNECTED
  if (breaker.pos === 'CONNECTED') {
    breaker.pos = 'TEST';
  } else if (breaker.pos === 'TEST') {
    breaker.pos = 'DISCONNECTED';
  } else {
    // Already at DISCONNECTED
    console.warn(`[Reducer] ${action.breakerId} already at DISCONNECTED position`);
    return state;
  }

  // 同步 MT32 字段
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Breaker RACK_IN reducer
 */
export function reduceBreakerRackIn(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  // Must be OPEN before racking in (physical constraint)
  if (breaker.contact !== 'OPEN') {
    console.warn(`[Reducer] Cannot rack in ${action.breakerId}: contact must be OPEN`);
    return state;
  }

  // Progress through positions: DISCONNECTED -> TEST -> CONNECTED
  if (breaker.pos === 'DISCONNECTED') {
    breaker.pos = 'TEST';
  } else if (breaker.pos === 'TEST') {
    breaker.pos = 'CONNECTED';
  } else {
    // Already at CONNECTED
    console.warn(`[Reducer] ${action.breakerId} already at CONNECTED position`);
    return state;
  }

  // 同步 MT32 字段
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Breaker CHARGE reducer
 */
export function reduceBreakerCharge(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  // I2-03a：手动储能允许在工作位或试验位（分离位不可）
  if (breaker.pos === 'DISCONNECTED') {
    console.warn(`[Reducer] Cannot charge ${action.breakerId}: at DISCONNECTED position`);
    return state;
  }

  if (breaker.charged) {
    console.warn(`[Reducer] ${action.breakerId} already charged`);
    return state;
  }

  breaker.charged = true;
  breaker.spring_energy = 'CHARGED';
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Breaker TRIP reducer (protection action)
 * 保护动作触发脱扣
 */
export function reduceBreakerTrip(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  if (breaker.contact !== 'CLOSED') {
    console.warn(`[Reducer] Cannot trip ${action.breakerId}: already open`);
    return state;
  }

  breaker.contact = 'OPEN';
  breaker.trip_state = 'TRIPPED';
  // I2-02c：保护脱扣记录指示；不无条件消耗合闸弹簧（是否保持由配置机制决定）
  breaker.protection_indication = 'TRIPPED';
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Breaker RESET reducer（I2-02c：机械复位）
 * - 只清除机械脱扣状态；不清除保护指示、不清除任何故障、不自动合闸；
 * - 机械复位必须在分闸状态进行。
 */
export function reduceBreakerReset(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  if (breaker.contact !== 'OPEN') {
    console.warn(`[Reducer] Cannot reset ${action.breakerId}: mechanical reset requires contact OPEN`);
    return state;
  }

  if (breaker.trip_state !== 'TRIPPED') {
    console.warn(`[Reducer] Cannot reset ${action.breakerId}: not tripped`);
    return state;
  }

  breaker.trip_state = 'NOT_TRIPPED';
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * 保护指示复位（I2-02c）：RESET_PROTECTION 只复位保护指示，
 * 与机械复位分离；不改变触点/位置/弹簧，也不是故障清除。
 */
export function reduceBreakerProtectionReset(state: GlobalState, action: BreakerAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker: ${action.breakerId}`);
    return state;
  }

  breaker.protection_indication = 'NORMAL';
  syncMT32Fields(breaker);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Switch OPEN reducer
 */
export function reduceSwitchOpen(state: GlobalState, action: SwitchAction): GlobalState {
  const newState = cloneState(state);
  const switchDevice = newState.switches[action.switchId];
  if (!switchDevice) {
    console.warn(`[Reducer] Unknown switch: ${action.switchId}`);
    return state;
  }

  if (switchDevice.contact === 'OPEN') {
    console.warn(`[Reducer] ${action.switchId} already OPEN`);
    return state;
  }

  switchDevice.contact = 'OPEN';
  newState.timestamp = Date.now();
  return newState;
}

/**
 * Switch CLOSE reducer
 */
export function reduceSwitchClose(state: GlobalState, action: SwitchAction): GlobalState {
  const newState = cloneState(state);
  const switchDevice = newState.switches[action.switchId];
  if (!switchDevice) {
    console.warn(`[Reducer] Unknown switch: ${action.switchId}`);
    return state;
  }

  if (switchDevice.contact === 'CLOSED') {
    console.warn(`[Reducer] ${action.switchId} already CLOSED`);
    return state;
  }

  switchDevice.contact = 'CLOSED';
  newState.timestamp = Date.now();
  return newState;
}

/**
 * LOTO ATTACH reducer
 */
export function reduceLOTOAttach(state: GlobalState, action: LOTOAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker for LOTO: ${action.breakerId}`);
    return state;
  }

  // Preconditions: OPEN and DISCONNECTED
  if (breaker.contact !== 'OPEN' || breaker.pos !== 'DISCONNECTED') {
    console.warn(`[Reducer] Cannot attach LOTO to ${action.breakerId}: must be OPEN and DISCONNECTED`);
    return state;
  }

  if (breaker.tag_LOTO === 'ON') {
    console.warn(`[Reducer] ${action.breakerId} already has LOTO tag`);
    return state;
  }

  breaker.tag_LOTO = 'ON';
  // I4-03a：挂牌记录作业归属（workId/责任角色/原因），旧布尔挂牌迁移为教学作业记录
  const payload = (action as any).payload ?? {};
  const rawWork = typeof payload.workId === 'string' ? payload.workId.trim() : '';
  const rawRole = typeof payload.role === 'string' ? payload.role.trim() : '';
  // G-02：显式传了空作业号/空角色就拒绝，不能悄悄落成默认值让牌面与记录不一致
  if (payload.workId !== undefined && !rawWork) {
    console.warn(`[Reducer] Cannot attach LOTO to ${action.breakerId}: 作业编号为空`);
    return state;
  }
  if (payload.role !== undefined && !rawRole) {
    console.warn(`[Reducer] Cannot attach LOTO to ${action.breakerId}: 责任角色为空`);
    return state;
  }
  newState.lotoRecords = newState.lotoRecords ?? {};
  newState.lotoRecords[action.breakerId] = {
    workId: rawWork || `WORK_${action.breakerId}`,
    ownerRole: rawRole || 'TRAINEE',
    reason: typeof payload.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : '检修隔离',
    createdAt: Date.now()
  };
  newState.timestamp = Date.now();
  return newState;
}

/**
 * LOTO REMOVE reducer
 */
export function reduceLOTORemove(state: GlobalState, action: LOTOAction): GlobalState {
  const newState = cloneState(state);
  const breaker = newState.breakers[action.breakerId];
  if (!breaker) {
    console.warn(`[Reducer] Unknown breaker for LOTO: ${action.breakerId}`);
    return state;
  }

  if (breaker.tag_LOTO !== 'ON') {
    console.warn(`[Reducer] ${action.breakerId} has no LOTO tag to remove`);
    return state;
  }

  // I4-03c：按作业归属解除。旧牌（LEGACY）允许无作业 ID 移除（兼容历史流程）；
  // 有作业记录的牌：作业 ID 不匹配则拒绝（其他作业不能由当前作业直接移除）
  const record = newState.lotoRecords?.[action.breakerId];
  const payload = (action as any).payload ?? {};
  const requestedWork = payload.workId as string | undefined;
  const requestedRole = typeof payload.role === 'string' && payload.role.trim() ? payload.role.trim() : undefined;
  if (record && record.workId !== 'LEGACY' && requestedWork !== record.workId) {
    console.warn(
      `[Reducer] Cannot remove LOTO from ${action.breakerId}: 作业不匹配（牌属于 ${record.workId}，请求 ${requestedWork ?? '(未提供)'}）`
    );
    return state;
  }
  // G-02：错角色不能解除别人的牌；未提供角色时按同班组处理（兼容只传作业号的入口）
  if (record && requestedRole && record.ownerRole !== requestedRole) {
    console.warn(
      `[Reducer] Cannot remove LOTO from ${action.breakerId}: 责任角色不匹配（牌属于 ${record.ownerRole}，请求 ${requestedRole}）`
    );
    return state;
  }

  breaker.tag_LOTO = 'OFF';
  if (newState.lotoRecords) {
    delete newState.lotoRecords[action.breakerId];
  }
  newState.timestamp = Date.now();
  return newState;
}

/**
 * ATS SET_SOURCE reducer
 * Implements Break-Before-Make (BBM) logic
 */
export function reduceATSSetSource(state: GlobalState, action: ATSAction): GlobalState {
  const newState = cloneState(state);
  const ats = newState.ats[action.atsId];
  if (!ats) {
    console.warn(`[Reducer] Unknown ATS: ${action.atsId}`);
    return state;
  }

  if (!action.requestedSource || !['NONE', 'NORMAL', 'EMERGENCY'].includes(action.requestedSource)) {
    console.warn(`[Reducer] No valid requestedSource specified for ATS_SET_SOURCE`);
    return state;
  }

  const requestedSource = action.requestedSource;

  // BBM：候选状态先断开两个输入，再闭合目标；提交是原子事务，不暴露双导通。
  ats.contacts.NORMAL_CONTACT = 'OPEN';
  ats.contacts.EMERG_CONTACT = 'OPEN';

  // Update selected source
  ats.selectedSource = requestedSource;

  // Close new contact
  if (requestedSource === 'NORMAL') {
    ats.contacts.NORMAL_CONTACT = 'CLOSED';
  } else if (requestedSource === 'EMERGENCY') {
    ats.contacts.EMERG_CONTACT = 'CLOSED';
  }

  ats.transferPhase = atsTransferPhase(ats);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * ATS CLOSE_OUTPUT reducer
 */
export function reduceATSCloseOutput(state: GlobalState, action: ATSAction): GlobalState {
  const newState = cloneState(state);
  const ats = newState.ats[action.atsId];
  if (!ats) {
    console.warn(`[Reducer] Unknown ATS: ${action.atsId}`);
    return state;
  }

  if (ats.contacts.OUTPUT_ISOLATOR === 'CLOSED') {
    console.warn(`[Reducer] ${action.atsId} OUTPUT_ISOLATOR already CLOSED`);
    return state;
  }

  ats.contacts.OUTPUT_ISOLATOR = 'CLOSED';
  ats.transferPhase = atsTransferPhase(ats);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * ATS OPEN_OUTPUT reducer
 */
export function reduceATSOpenOutput(state: GlobalState, action: ATSAction): GlobalState {
  const newState = cloneState(state);
  const ats = newState.ats[action.atsId];
  if (!ats) {
    console.warn(`[Reducer] Unknown ATS: ${action.atsId}`);
    return state;
  }

  if (ats.contacts.OUTPUT_ISOLATOR === 'OPEN') {
    console.warn(`[Reducer] ${action.atsId} OUTPUT_ISOLATOR already OPEN`);
    return state;
  }

  ats.contacts.OUTPUT_ISOLATOR = 'OPEN';
  ats.transferPhase = atsTransferPhase(ats);
  newState.timestamp = Date.now();
  return newState;
}

/**
 * ATS SET_MODE reducer
 */
export function reduceATSSetMode(state: GlobalState, action: ATSAction): GlobalState {
  const newState = cloneState(state);
  const ats = newState.ats[action.atsId];
  if (!ats) {
    console.warn(`[Reducer] Unknown ATS: ${action.atsId}`);
    return state;
  }

  if (!action.mode || !['AUTO', 'MANUAL'].includes(action.mode)) {
    console.warn(`[Reducer] No mode specified for ATS_SET_MODE`);
    return state;
  }

  if (ats.mode === action.mode) {
    console.warn(`[Reducer] ${action.atsId} already in ${action.mode} mode`);
    return state;
  }

  ats.mode = action.mode;
  newState.timestamp = Date.now();
  return newState;
}

/**
 * SOURCE_CHANGE reducer
 */
export function reduceSourceChange(state: GlobalState, action: SourceChangeAction): GlobalState {
  const newState = cloneState(state);

  for (const [field, value] of Object.entries(action.payload)) {
    if (field === 'gen') continue;
    if (!Object.prototype.hasOwnProperty.call(newState.sources, field)) throw new Error(`未知电源可用条件: ${field}`);
    if (typeof value !== 'boolean') throw new Error(`电源可用条件 ${field} 必须为布尔值`);
    newState.sources[field] = value;
  }
  if (action.payload.gen) {
    newState.sources.gen = normalizeGeneratorState(action.payload.gen, newState.sources.gen);
    newState.gen = newState.sources.gen;
  }

  newState.timestamp = Date.now();
  return newState;
}

/**
 * KEY_REMOVE reducer
 * Remove key from a device to operator's hand
 */
export function reduceKeyRemove(state: GlobalState, action: KeyAction): GlobalState {
  const newState = cloneState(state);
  const key = newState.keys[action.keyId];

  if (!key) {
    console.warn(`[Reducer] Unknown key: ${action.keyId}`);
    return state;
  }

  // Verify key is at the specified device
  if (key.location !== action.deviceId) {
    console.warn(`[Reducer] Key ${action.keyId} not at ${action.deviceId}, current: ${key.location}`);
    return state;
  }

  // Check device is OPEN
  const breaker = newState.breakers[action.deviceId];
  if (breaker && breaker.contact !== 'OPEN') {
    console.warn(`[Reducer] Cannot remove key from ${action.deviceId}: breaker not OPEN`);
    return state;
  }

  const switchDevice = newState.switches[action.deviceId];
  if (switchDevice && switchDevice.contact !== 'OPEN') {
    console.warn(`[Reducer] Cannot remove key from ${action.deviceId}: switch not OPEN`);
    return state;
  }

  // Move key to operator
  key.location = 'OPERATOR';

  // Clear keySlot on breaker if applicable
  if (breaker) {
    breaker.keySlot = null;
  }

  newState.timestamp = Date.now();
  return newState;
}

/**
 * KEY_INSERT reducer
 * Insert key from operator's hand into a device
 */
export function reduceKeyInsert(state: GlobalState, action: KeyAction): GlobalState {
  const newState = cloneState(state);
  const key = newState.keys[action.keyId];

  if (!key) {
    console.warn(`[Reducer] Unknown key: ${action.keyId}`);
    return state;
  }

  // Verify key is at OPERATOR
  if (key.location !== 'OPERATOR') {
    console.warn(`[Reducer] Key ${action.keyId} not at OPERATOR, current: ${key.location}`);
    return state;
  }

  // Verify device is in linkedDevices
  if (!key.linkedDevices.includes(action.deviceId)) {
    console.warn(`[Reducer] Key ${action.keyId} not compatible with ${action.deviceId}`);
    return state;
  }

  // Check device doesn't already have a different key
  const breaker = newState.breakers[action.deviceId];
  if (breaker && breaker.keySlot && breaker.keySlot !== action.keyId) {
    console.warn(`[Reducer] Device ${action.deviceId} already has key ${breaker.keySlot}`);
    return state;
  }

  // Move key to device
  key.location = action.deviceId;

  // Set keySlot on breaker if applicable
  if (breaker) {
    breaker.keySlot = action.keyId;
  }

  newState.timestamp = Date.now();
  return newState;
}

/**
 * Normalize action type to canonical form
 * This consolidates alias handling in one place
 */
export function normalizeActionType(type: string): string {
  const aliases: Record<string, string> = {
    'OPEN': 'BREAKER_OPEN',
    'CLOSE': 'BREAKER_CLOSE',
    'RACK_IN': 'BREAKER_RACK_IN',
    'RACK_OUT': 'BREAKER_RACK_OUT'
  };
  return aliases[type] || type;
}

/**
 * Main reducer - routes action to specific reducer
 */
export function reduce(state: GlobalState, action: Action): GlobalState {
  switch (action.type) {
    case 'BREAKER_OPEN':
    case 'OPEN':
      if ('breakerId' in action) {
        return reduceBreakerOpen(state, action as BreakerAction);
      } else if ('switchId' in action) {
        return reduceSwitchOpen(state, action as SwitchAction);
      }
      break;

    case 'BREAKER_CLOSE':
    case 'CLOSE':
      if ('breakerId' in action) {
        return reduceBreakerClose(state, action as BreakerAction);
      } else if ('switchId' in action) {
        return reduceSwitchClose(state, action as SwitchAction);
      }
      break;

    case 'BREAKER_RACK_OUT':
    case 'RACK_OUT':
      if ('breakerId' in action) {
        return reduceBreakerRackOut(state, action as BreakerAction);
      }
      break;

    case 'BREAKER_RACK_IN':
    case 'RACK_IN':
      if ('breakerId' in action) {
        return reduceBreakerRackIn(state, action as BreakerAction);
      }
      break;

    case 'BREAKER_CHARGE':
    case 'CHARGE':
      if ('breakerId' in action) {
        return reduceBreakerCharge(state, action as BreakerAction);
      }
      break;

    case 'BREAKER_TRIP':
      if ('breakerId' in action) {
        return reduceBreakerTrip(state, action as BreakerAction);
      }
      break;

    case 'BREAKER_RESET':
    case 'RESET_TRIP':
      if ('breakerId' in action) {
        return reduceBreakerReset(state, action as BreakerAction);
      }
      break;

    case 'RESET_PROTECTION':
      if ('breakerId' in action) {
        return reduceBreakerProtectionReset(state, action as BreakerAction);
      }
      break;

    case 'SWITCH_OPEN':
      if ('switchId' in action) {
        return reduceSwitchOpen(state, action as SwitchAction);
      }
      break;

    case 'SWITCH_CLOSE':
      if ('switchId' in action) {
        return reduceSwitchClose(state, action as SwitchAction);
      }
      break;

    case 'LOTO_ATTACH':
      if ('breakerId' in action) {
        return reduceLOTOAttach(state, action as LOTOAction);
      }
      break;

    case 'LOTO_REMOVE':
      if ('breakerId' in action) {
        return reduceLOTORemove(state, action as LOTOAction);
      }
      break;

    case 'ATS_SET_SOURCE':
      if ('atsId' in action) {
        return reduceATSSetSource(state, action as ATSAction);
      }
      break;

    case 'ATS_CLOSE_OUTPUT':
      if ('atsId' in action) {
        return reduceATSCloseOutput(state, action as ATSAction);
      }
      break;

    case 'ATS_OPEN_OUTPUT':
      if ('atsId' in action) {
        return reduceATSOpenOutput(state, action as ATSAction);
      }
      break;

    case 'ATS_SET_MODE':
      if ('atsId' in action) {
        return reduceATSSetMode(state, action as ATSAction);
      }
      break;

    case 'SOURCE_CHANGE':
      return reduceSourceChange(state, action as SourceChangeAction);

    case 'RESTORE_DISPLAY_SUPPLY': {if(!state.cabinets?.[action.deviceId])return state;const next=JSON.parse(JSON.stringify(state)) as GlobalState;next.cabinets![action.deviceId].auxiliaryPower=true;return next;}
    case 'SET_CONTROL_MODE': {if(!(action.deviceId in state.breakers)||!['LOCAL','REMOTE'].includes(action.mode))return state;const next=JSON.parse(JSON.stringify(state)) as GlobalState;next.breakers[action.deviceId].control_mode=action.mode;return next;}
    case 'KEY_REMOVE':
      if ('keyId' in action && 'deviceId' in action) {
        return reduceKeyRemove(state, action as KeyAction);
      }
      break;

    case 'KEY_INSERT':
      if ('keyId' in action && 'deviceId' in action) {
        return reduceKeyInsert(state, action as KeyAction);
      }
      break;

    default:
      console.warn(`[Reducer] Unknown action type: ${(action as any).type}`);
      return state;
  }

  // If we got here, action was recognized but missing required fields
  console.warn(`[Reducer] Action missing required fields`);
  return state;
}

/**
 * reduce() 能实际执行的动作类型集合（不含 ATS_INTERNAL_COMMIT 这类仅用于规则声明的伪动作）。
 * 执行入口（BrowserSimulation/ScenarioRunner）用它拒绝未知动作，杜绝"原状态返回=成功"。
 */
const KNOWN_ACTION_TYPES: ReadonlySet<string> = new Set([
  ...SAFETY_ACTION_TYPES,
  'BREAKER_OPEN', 'BREAKER_CLOSE', 'BREAKER_RACK_IN', 'BREAKER_RACK_OUT', 'BREAKER_CHARGE',
  'BREAKER_TRIP', 'BREAKER_RESET', 'RESET_PROTECTION',
  'SWITCH_OPEN', 'SWITCH_CLOSE',
  'LOTO_ATTACH', 'LOTO_REMOVE',
  'ATS_SET_SOURCE', 'ATS_CLOSE_OUTPUT', 'ATS_OPEN_OUTPUT', 'ATS_SET_MODE',
  'RESTORE_DISPLAY_SUPPLY', 'SET_CONTROL_MODE', 'KEY_REMOVE', 'KEY_INSERT',
  'SOURCE_CHANGE', 'CABINET_CONTROL',
  'RACK_IN', 'RACK_OUT', 'CLOSE', 'OPEN', 'RESET_TRIP', 'CHARGE'
]);

export function isKnownActionType(type: string): boolean {
  return KNOWN_ACTION_TYPES.has(type);
}

export default reduce;
