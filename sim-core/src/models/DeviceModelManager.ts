import { getCabinetMechanismSpec } from './CabinetMechanism';
/**
 * DeviceModelManager - Centralized management of device models
 * Provides device-level validation before actions are executed
 */

import {
  GlobalState,
  BreakerState,
  FixedRotaryState,
  ATSState,
  Action,
  TopologyConfig,
  DeviceType,
  DeviceBehaviorProfile,
  DeviceProfilesConfig
} from '../types';
import { ACB_DRAWOUT } from './ACB_DRAWOUT';
import { ACB_DRAWOUT_WITH_LOTO } from './ACB_DRAWOUT_WITH_LOTO';
import { SWITCH_FIXED_ROTARY } from './SWITCH_FIXED_ROTARY';
import { ATS_ASCO_BYPASS } from './ATS_ASCO_BYPASS';
import { KeyInterlockManager } from './KeyInterlock';
import { IsolationDevice } from './IsolationDevice';
import { EarthingDevice } from './EarthingDevice';
import type { FivePreventionConfig, SafetyDeviceDefinition, SafetyDeviceProfile } from '../types';

export interface DeviceCheckResult {
  canDo: boolean;
  reason?: string;
  /** 稳定原因码（I2-04c） */
  reasonCode?: string;
  /** 约束类别（I2-06a） */
  category?: import('../types').ConstraintCategory;
}

function reject(reasonCode: string, reason: string, category: import('../types').ConstraintCategory = 'mechanical'): DeviceCheckResult {
  return { canDo: false, reasonCode, reason, category };
}

/** 有效配置保留来源，实例证据不会被误作型号或现场事实。 */
export interface EffectiveDeviceProfile extends DeviceBehaviorProfile {
  instanceId: string;
  resolution: {
    mapping: 'instance' | 'legacy';
    parameterSources: Record<string, 'profile' | 'instance'>;
    evidenceSources: Record<string, 'profile' | 'instance'>;
  };
}

/** 唯一解析入口：显式实例优先；参数和证据逐字段覆盖，附件显式整表替换。 */
export function resolveEffectiveDeviceProfile(
  profiles: DeviceProfilesConfig,
  device: { id: string; type: DeviceType }
): EffectiveDeviceProfile | undefined {
  const instance = profiles.instances.find(item => item.id === device.id);
  const profileId = instance?.profileId ?? profiles.legacyTypeMapping?.[device.type];
  const base = profiles.behaviors.find(item => item.id === profileId);
  // 显式实例引用错误不能降级为 legacy 配置。
  if (!base) return undefined;
  const overrides = instance?.overrides;
  const parameters = { ...base.parameters, ...overrides?.parameters };
  const mechanism = base.mechanism || overrides?.mechanism
    ? getCabinetMechanismSpec({ mechanism: { ...base.mechanism, ...overrides?.mechanism } as DeviceBehaviorProfile['mechanism'] }) : undefined;
  const evidence = { ...base.evidence, ...instance?.evidence };
  const result: EffectiveDeviceProfile = {
    ...base,
    instanceId: device.id,
    parameters,
    evidence,
    capabilities: { ...base.capabilities, ...overrides?.capabilities },
    ...(mechanism ? { mechanism: { chargeStrokes: mechanism.chargeStrokes, rackStageDegrees: mechanism.stageDegrees, engageThreshold: mechanism.engageThreshold } } : {}),
    attachments: overrides?.attachments ?? base.attachments,
    visual: overrides?.visual ?? base.visual,
    resolution: {
      mapping: instance ? 'instance' : 'legacy',
      parameterSources: Object.fromEntries(Object.keys(parameters).map(key => [key,
        Object.prototype.hasOwnProperty.call(overrides?.parameters ?? {}, key) ? 'instance' : 'profile'])),
      evidenceSources: Object.fromEntries(Object.keys(evidence).map(key => [key,
        Object.prototype.hasOwnProperty.call(instance?.evidence ?? {}, key) ? 'instance' : 'profile'])),
    },
  };
  // 查询方不得污染共享型号、另一实例或下一次会话。
  return JSON.parse(JSON.stringify(result)) as EffectiveDeviceProfile;
}

export class DeviceModelManager {
  private safetyIsolations = new Map<string, IsolationDevice>();
  private safetyEarths = new Map<string, EarthingDevice>();
  private safetyDevices = new Map<string,SafetyDeviceDefinition>();
  private safetyProfiles = new Map<string,SafetyDeviceProfile>();
  initSafetyModels(config:FivePreventionConfig):void {
    this.safetyIsolations=new Map(config.isolationDevices.map(definition=>[definition.id,new IsolationDevice(definition)]));
    this.safetyEarths=new Map(config.earthingDevices.map(definition=>[definition.id,new EarthingDevice(definition)]));
    this.safetyDevices=new Map(config.devices.map(definition=>[definition.id,definition]));
    this.safetyProfiles=new Map(config.profiles.map(profile=>[profile.id,profile]));
  }
  getSafetyIsolation(id:string):IsolationDevice|undefined{return this.safetyIsolations.get(id);}
  getSafetyEarthing(id:string):EarthingDevice|undefined{return this.safetyEarths.get(id);}
  getSafetyProfile(id:string):SafetyDeviceProfile|undefined {const device=this.safetyDevices.get(id);return device?this.safetyProfiles.get(device.profileId):undefined;}
  private breakers: Map<string, ACB_DRAWOUT | ACB_DRAWOUT_WITH_LOTO> = new Map();
  private switches: Map<string, SWITCH_FIXED_ROTARY> = new Map();
  private atsDevices: Map<string, ATS_ASCO_BYPASS> = new Map();
  private deviceTypes: Map<string, DeviceType> = new Map();
  private keyManager: KeyInterlockManager = new KeyInterlockManager();
  /** 设备 → 行为配置映射（I1-04：显式教学配置，未初始化时返回 null） */
  private deviceProfiles: Map<string, EffectiveDeviceProfile> = new Map();
  private profilesVersion: string | null = null;

  /**
   * Initialize device models from topology configuration
   */
  initFromTopology(topology: TopologyConfig): void {
    for (const device of topology.devices) {
      this.deviceTypes.set(device.id, device.type);

      switch (device.type) {
        case 'ACB_DRAWOUT':
          this.breakers.set(device.id, new ACB_DRAWOUT(device.id));
          break;
        case 'ACB_DRAWOUT_WITH_LOTO':
          this.breakers.set(device.id, new ACB_DRAWOUT_WITH_LOTO(device.id));
          break;
        case 'SWITCH_FIXED_ROTARY':
          this.switches.set(device.id, new SWITCH_FIXED_ROTARY(device.id));
          break;
        case 'ATS_ASCO_BYPASS':
          this.atsDevices.set(device.id, new ATS_ASCO_BYPASS(device.id));
          break;
      }
    }
  }

  /**
   * Initialize key interlocks from configuration
   * （block 档拦截在 RuleEngine 动态规则 KEY_INTERLOCK，此处仅注册钥匙与告警配置）
   */
  initKeyInterlocks(keysConfig: { keyId: string; linkedDevices: string[]; enforcement?: 'block' | 'warn' }[]): void {
    this.keyManager.initFromConfig(keysConfig);
  }

  /**
   * 建立设备 → 行为配置映射（I1-04c）：实例显式映射优先，其余按 legacy 类型映射。
   * 批次 A 只登记与查询；行为语义在批次 B 由配置驱动。
   */
  initFromProfiles(profiles: DeviceProfilesConfig, topology: TopologyConfig): void {
    this.deviceProfiles.clear();
    this.profilesVersion = profiles.version;
    for (const device of topology.devices) {
      const effective = resolveEffectiveDeviceProfile(profiles, device);
      if (effective) this.deviceProfiles.set(device.id, effective);
    }
  }

  /** 返回防御性副本；展示和动作校验消费同一有效配置。 */
  getProfileForDevice(deviceId: string): EffectiveDeviceProfile | undefined {
    const profile = this.deviceProfiles.get(deviceId);
    return profile ? JSON.parse(JSON.stringify(profile)) as EffectiveDeviceProfile : undefined;
  }

  /** 已加载的设备配置版本（I1-04c：替换配置的版本入口） */
  getProfilesVersion(): string | null {
    return this.profilesVersion;
  }

  /**
   * Get the key interlock manager
   */
  getKeyManager(): KeyInterlockManager {
    return this.keyManager;
  }

  /**
   * Get device type
   */
  getDeviceType(deviceId: string): DeviceType | undefined {
    return this.deviceTypes.get(deviceId);
  }

  /**
   * Check if a device has LOTO capability
   */
  hasLOTOCapability(deviceId: string): boolean {
    return this.deviceTypes.get(deviceId) === 'ACB_DRAWOUT_WITH_LOTO';
  }

  /**
   * Validate an action against device model constraints
   * This is called BEFORE rule engine evaluation
   */
  validateAction(action: Action, state: GlobalState): DeviceCheckResult {
    switch (action.type) {
      case 'BREAKER_OPEN':
      case 'OPEN':
        if ('breakerId' in action) {
          return this.validateBreakerOpen(action.breakerId, state, action.source);
        }
        break;

      case 'BREAKER_CLOSE':
      case 'CLOSE':
        if ('breakerId' in action) {
          return this.validateBreakerClose(action.breakerId, state, action.source);
        } else if ('switchId' in action) {
          return this.validateSwitchClose(action.switchId, state);
        }
        break;

      case 'BREAKER_RACK_OUT':
      case 'RACK_OUT':
        if ('breakerId' in action) {
          return this.validateBreakerRackOut(action.breakerId, state, action.source);
        }
        break;

      case 'BREAKER_RACK_IN':
      case 'RACK_IN':
        if ('breakerId' in action) {
          return this.validateBreakerRackIn(action.breakerId, state);
        }
        break;

      case 'BREAKER_CHARGE':
        if ('breakerId' in action) {
          return this.validateBreakerCharge(action.breakerId, state);
        }
        break;

      case 'BREAKER_TRIP':
        if ('breakerId' in action) {
          return this.validateBreakerTrip(action as any, state);
        }
        break;

      case 'RESET_PROTECTION':
        if ('breakerId' in action) {
          return this.validateProtectionReset(action.breakerId, state);
        }
        break;

      case 'SWITCH_OPEN':
        if ('switchId' in action) {
          return this.validateSwitchOpen(action.switchId, state);
        }
        break;

      case 'SWITCH_CLOSE':
        if ('switchId' in action) {
          return this.validateSwitchClose(action.switchId, state);
        }
        break;

      case 'LOTO_ATTACH':
        if ('breakerId' in action) {
          return this.validateLOTOAttach(action.breakerId, state, action);
        }
        break;

      case 'LOTO_REMOVE':
        if ('breakerId' in action) {
          return this.validateLOTORemove(action.breakerId, state, action);
        }
        break;

      case 'ATS_SET_SOURCE':
        if ('atsId' in action) {
          return this.validateATSSetSource(action.atsId, action.requestedSource, state);
        }
        break;

      case 'ATS_CLOSE_OUTPUT':
        if ('atsId' in action) {
          return this.validateATSCloseOutput(action.atsId, state);
        }
        break;

      case 'ATS_SET_MODE':
        if ('atsId' in action) {
          const model = this.atsDevices.get(action.atsId), ats = state.ats[action.atsId];
          if (!model || !ats) return reject('UNKNOWN_DEVICE', `未知 ATS: ${action.atsId}`);
          return model.canSetMode(ats, action.mode!);
        }
        break;

      case 'ATS_OPEN_OUTPUT':
        if ('atsId' in action) {
          return this.validateATSOpenOutput(action.atsId, state);
        }
        break;

      case 'KEY_REMOVE':
        if ('keyId' in action && 'deviceId' in action) {
          return this.validateKeyRemove(action.keyId, action.deviceId, state);
        }
        break;

      case 'KEY_INSERT':
        if ('keyId' in action && 'deviceId' in action) {
          return this.validateKeyInsert(action.keyId, action.deviceId, state);
        }
        break;
    }

    // Default: allow if not a recognized device action
    return { canDo: true };
  }

  // ============ Breaker Validations ============

  private validateBreakerOpen(breakerId: string, state: GlobalState, source?: string): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }
    if (source === 'REMOTE' && !this.hasControlPower(breakerId)) {
      return reject('REMOTE_CONTROL_UNAVAILABLE', `断路器 ${breakerId} 的远方操作控制电源不可用`, 'mechanical');
    }
    return model.canOpen(breakerState);
  }

  /**
   * 保护脱扣只接受 PROTECTION 来源（I2-04a）：
   * 学员按键与保护动作不会互相冒充。
   */
  private validateBreakerTrip(action: { source?: string }, state: GlobalState): DeviceCheckResult {
    void state;
    if (action.source !== 'PROTECTION') {
      return reject('PROTECTION_ONLY', '脱扣是保护动作，学员不能手动触发', 'procedure');
    }
    return { canDo: true };
  }

  /** 保护指示复位（I2-02c）：与机械复位分离，不清除故障、不改变触点 */
  private validateProtectionReset(breakerId: string, state: GlobalState): DeviceCheckResult {
    if (!state.breakers[breakerId]) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }
    return { canDo: true };
  }

  private validateBreakerClose(breakerId: string, state: GlobalState, source?: string): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }

    // 远方操作需要控制电源附件（I2-04b）：手动操作不受影响
    if (source === 'REMOTE' && !this.hasControlPower(breakerId)) {
      return reject('REMOTE_CONTROL_UNAVAILABLE', `断路器 ${breakerId} 的远方操作控制电源不可用`, 'mechanical');
    }

    // 首先检查设备模型约束（含位置动作表与就绪条件）
    const baseCaps = this.getProfileForDevice(breakerId)?.capabilities;
    const virtualDevice=[...this.safetyDevices.values()].find(device=>device.mainSwitchId===breakerId);
    const virtualCaps=virtualDevice?this.safetyProfiles.get(virtualDevice.profileId)?.capabilities:undefined;
    const caps = virtualCaps?{...baseCaps,closeAtTest:virtualCaps.closeAtTest}:baseCaps;
    if(virtualCaps?.secondaryRequiredAtTest&&breakerState.pos==='TEST'&&breakerState.engagement?.secondary_control!=='ENGAGED') return reject('TEST_SECONDARY_REQUIRED','虚拟试验位本体合闸需确认二次连接。');
    const modelCheck = model.canClose(breakerState, caps);
    if (!modelCheck.canDo) {
      return modelCheck;
    }

    // 钥匙联锁的 block 拦截由 RuleEngine 动态规则（KEY_INTERLOCK）执行，
    // 此处仅对 warn 档钥匙输出告警日志（不阻止操作）
    for (const [keyId, keyState] of Object.entries(state.keys)) {
      if (!keyState.linkedDevices.includes(breakerId)) continue;

      // 钥匙已插入本设备 - 正常
      if (keyState.location === breakerId || breakerState.keySlot === keyId) continue;

      const otherDevice = keyState.location;
      if (otherDevice === 'OPERATOR') {
        console.warn(`[KeyInterlock] 建议先将钥匙 ${keyId} 插入 ${breakerId} 再合闸`);
      } else {
        const otherBreaker = state.breakers[otherDevice];
        if (otherBreaker && otherBreaker.pos === 'CONNECTED' && otherBreaker.contact === 'CLOSED') {
          console.warn(`[KeyInterlock] 钥匙 ${keyId} 在 ${otherDevice}（已合闸），建议先分闸拔出钥匙后转移到 ${breakerId}`);
        }
      }
    }

    return { canDo: true };
  }

  private validateBreakerRackOut(breakerId: string, state: GlobalState, source?: string): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }
    if (source === 'REMOTE' && !this.hasControlPower(breakerId)) {
      return reject('REMOTE_CONTROL_UNAVAILABLE', `断路器 ${breakerId} 的远方操作控制电源不可用`, 'mechanical');
    }
    return model.canRackOut(breakerState);
  }

  private validateBreakerRackIn(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }

    return model.canRackIn(breakerState);
  }

  /** 控制电源附件检查（I2-04b）：无附件 → 远方操作不可用，手动操作不受影响 */
  hasControlPower(breakerId: string): boolean {
    // 未接入设备配置 = 未提供控制电源（I2-04b：无附件/无配置不提供远方能力）；
    // 手动操作不受影响（V10）
    const caps = this.getProfileForDevice(breakerId);
    if (!caps) return false;
    const cp = caps.attachments.find(a => a.id === 'controlPower');
    if (!cp || cp.installed !== true) return false;
    return cp.parameters?.powered !== false;
  }

  private validateBreakerCharge(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }

    return model.canCharge(breakerState, this.getProfileForDevice(breakerId)?.capabilities);
  }

  // ============ Switch Validations ============

  private validateSwitchOpen(switchId: string, state: GlobalState): DeviceCheckResult {
    const model = this.switches.get(switchId);
    const switchState = state.switches[switchId];

    if (!model || !switchState) {
      return reject('UNKNOWN_DEVICE', `未知开关: ${switchId}`);
    }

    return model.canOpen(switchState);
  }

  private validateSwitchClose(switchId: string, state: GlobalState): DeviceCheckResult {
    const model = this.switches.get(switchId);
    const switchState = state.switches[switchId];

    if (!model || !switchState) {
      return reject('UNKNOWN_DEVICE', `未知开关: ${switchId}`);
    }

    return model.canClose(switchState);
  }

  // ============ LOTO Validations ============

  private validateLOTOAttach(breakerId: string, state: GlobalState, action?: Action): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return reject('UNKNOWN_DEVICE', `未知断路器: ${breakerId}`);
    }

    // G-02：显式传空作业号/空角色时拒绝，不能悄悄落成默认值让牌面与记录不一致
    const attachPayload = (((action as any)?.payload ?? {}) as { workId?: string; role?: string });
    if (typeof attachPayload.workId === 'string' && !attachPayload.workId.trim()) {
      return reject('LOTO_WORK_REQUIRED', '作业编号不能为空', 'teaching');
    }
    if (typeof attachPayload.role === 'string' && !attachPayload.role.trim()) {
      return reject('LOTO_ROLE_REQUIRED', '责任角色不能为空', 'teaching');
    }

    // Check if device supports LOTO（能力来自设备配置）
    if (!(model instanceof ACB_DRAWOUT_WITH_LOTO)) {
      return reject('LOTO_NOT_SUPPORTED', `断路器 ${breakerId} 不支持挂牌操作`, 'mechanical');
    }

    return model.canAttachLOTO(breakerState);
  }

  private validateLOTORemove(breakerId: string, state: GlobalState, action?: Action): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    // Check if device supports LOTO
    if (!(model instanceof ACB_DRAWOUT_WITH_LOTO)) {
      return reject('LOTO_NOT_SUPPORTED', `断路器 ${breakerId} 不支持挂牌操作`, 'mechanical');
    }

    // I4-03c：按作业归属解除（V20）。有作业记录的牌：作业 ID 不匹配则拒绝；
    // 旧牌（LEGACY）允许无作业 ID 移除（兼容历史流程）
    const record = state.lotoRecords?.[breakerId];
    const payload = ((action as any)?.payload ?? {}) as { workId?: string; role?: string };
    if (record && record.workId !== 'LEGACY' && payload.workId !== record.workId) {
      return reject(
        'LOTO_WORK_MISMATCH',
        `断路器 ${breakerId} 的挂牌属于作业 ${record.workId}，当前作业${payload.workId ? ` ${payload.workId}` : '（未提供作业 ID）'}不能解除`,
        'interlock'
      );
    }
    // G-02：错角色不能解除别人的牌（未提供角色时按同班组处理，兼容只传作业号的入口）
    const role = typeof payload.role === 'string' ? payload.role.trim() : '';
    if (record && role && record.ownerRole !== role) {
      return reject(
        'LOTO_ROLE_MISMATCH',
        `断路器 ${breakerId} 的挂牌由 ${record.ownerRole} 办理，当前角色 ${role} 不能解除`,
        'interlock'
      );
    }

    return model.canRemoveLOTO(breakerState);
  }

  // ============ ATS Validations ============

  private validateATSSetSource(atsId: string, requestedSource: any, state: GlobalState): DeviceCheckResult {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return reject('UNKNOWN_DEVICE', `未知 ATS: ${atsId}`);
    }

    return model.canSetSource(atsState, requestedSource);
  }

  private validateATSCloseOutput(atsId: string, state: GlobalState): DeviceCheckResult {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return reject('UNKNOWN_DEVICE', `未知 ATS: ${atsId}`);
    }

    return model.canCloseOutput(atsState);
  }

  private validateATSOpenOutput(atsId: string, state: GlobalState): DeviceCheckResult {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return reject('UNKNOWN_DEVICE', `未知 ATS: ${atsId}`);
    }

    return model.canOpenOutput(atsState);
  }

  // ============ Key Validations ============

  private validateKeyRemove(keyId: string, deviceId: string, state: GlobalState): DeviceCheckResult {
    return this.keyManager.canRemoveKey(keyId, deviceId, state);
  }

  private validateKeyInsert(keyId: string, deviceId: string, state: GlobalState): DeviceCheckResult {
    return this.keyManager.canInsertKey(keyId, deviceId, state);
  }

  // ============ Utility Methods ============

  /**
   * Get valid actions for a breaker
   */
  getBreakerValidActions(breakerId: string, state: GlobalState): string[] {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return [];
    }

    return model.getValidActions(breakerState);
  }

  /**
   * Get valid actions for a switch
   */
  getSwitchValidActions(switchId: string, state: GlobalState): string[] {
    const model = this.switches.get(switchId);
    const switchState = state.switches[switchId];

    if (!model || !switchState) {
      return [];
    }

    return model.getValidActions(switchState);
  }

  /**
   * Get valid actions for an ATS
   */
  getATSValidActions(atsId: string, state: GlobalState): string[] {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return [];
    }

    return model.getValidActions(atsState);
  }
}

export default DeviceModelManager;
