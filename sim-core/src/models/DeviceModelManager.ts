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
  DeviceType
} from '../types';
import { ACB_DRAWOUT } from './ACB_DRAWOUT';
import { ACB_DRAWOUT_WITH_LOTO } from './ACB_DRAWOUT_WITH_LOTO';
import { SWITCH_FIXED_ROTARY } from './SWITCH_FIXED_ROTARY';
import { ATS_ASCO_BYPASS } from './ATS_ASCO_BYPASS';
import { KeyInterlockManager } from './KeyInterlock';

export interface DeviceCheckResult {
  canDo: boolean;
  reason?: string;
}

export class DeviceModelManager {
  private breakers: Map<string, ACB_DRAWOUT | ACB_DRAWOUT_WITH_LOTO> = new Map();
  private switches: Map<string, SWITCH_FIXED_ROTARY> = new Map();
  private atsDevices: Map<string, ATS_ASCO_BYPASS> = new Map();
  private deviceTypes: Map<string, DeviceType> = new Map();
  private keyManager: KeyInterlockManager = new KeyInterlockManager();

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
   */
  initKeyInterlocks(keysConfig: { keyId: string; linkedDevices: string[] }[]): void {
    this.keyManager.initFromConfig(keysConfig);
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
          return this.validateBreakerOpen(action.breakerId, state);
        }
        break;

      case 'BREAKER_CLOSE':
      case 'CLOSE':
        if ('breakerId' in action) {
          return this.validateBreakerClose(action.breakerId, state);
        } else if ('switchId' in action) {
          return this.validateSwitchClose(action.switchId, state);
        }
        break;

      case 'BREAKER_RACK_OUT':
      case 'RACK_OUT':
        if ('breakerId' in action) {
          return this.validateBreakerRackOut(action.breakerId, state);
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
          return this.validateLOTOAttach(action.breakerId, state);
        }
        break;

      case 'LOTO_REMOVE':
        if ('breakerId' in action) {
          return this.validateLOTORemove(action.breakerId, state);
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

  private validateBreakerOpen(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    return model.canOpen(breakerState);
  }

  private validateBreakerClose(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    // 首先检查设备模型约束
    const modelCheck = model.canClose(breakerState);
    if (!modelCheck.canDo) {
      return modelCheck;
    }

    // 检查钥匙联锁要求（目前仅作为警告，不阻止操作）
    // TODO: 未来可添加严格模式配置
    for (const [keyId, keyState] of Object.entries(state.keys)) {
      if (keyState.linkedDevices.includes(breakerId)) {
        // 钥匙在当前设备 - 正常
        if (keyState.location === breakerId || breakerState.keySlot === keyId) {
          continue;
        }

        // 钥匙在另一个关联设备：检查那个设备是否已在工作位合闸
        const otherDevice = keyState.location;
        if (otherDevice !== 'OPERATOR') {
          const otherBreaker = state.breakers[otherDevice];
          if (otherBreaker && otherBreaker.pos === 'CONNECTED' && otherBreaker.contact === 'CLOSED') {
            // 目前仅警告，不阻止（待未来启用严格模式）
            console.warn(`[KeyInterlock] 钥匙 ${keyId} 在 ${otherDevice}（已合闸），建议先分闸拔出钥匙后转移到 ${breakerId}`);
          }
        }

        // 钥匙在操作员手中时也仅警告
        if (keyState.location === 'OPERATOR') {
          console.warn(`[KeyInterlock] 建议先将钥匙 ${keyId} 插入 ${breakerId} 再合闸`);
        }
      }
    }

    return { canDo: true };
  }

  private validateBreakerRackOut(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    return model.canRackOut(breakerState);
  }

  private validateBreakerRackIn(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    return model.canRackIn(breakerState);
  }

  private validateBreakerCharge(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    return model.canCharge(breakerState);
  }

  // ============ Switch Validations ============

  private validateSwitchOpen(switchId: string, state: GlobalState): DeviceCheckResult {
    const model = this.switches.get(switchId);
    const switchState = state.switches[switchId];

    if (!model || !switchState) {
      return { canDo: false, reason: `未知开关: ${switchId}` };
    }

    return model.canOpen(switchState);
  }

  private validateSwitchClose(switchId: string, state: GlobalState): DeviceCheckResult {
    const model = this.switches.get(switchId);
    const switchState = state.switches[switchId];

    if (!model || !switchState) {
      return { canDo: false, reason: `未知开关: ${switchId}` };
    }

    return model.canClose(switchState);
  }

  // ============ LOTO Validations ============

  private validateLOTOAttach(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    // Check if device supports LOTO
    if (!(model instanceof ACB_DRAWOUT_WITH_LOTO)) {
      return { canDo: false, reason: `断路器 ${breakerId} 不支持挂牌操作` };
    }

    return model.canAttachLOTO(breakerState);
  }

  private validateLOTORemove(breakerId: string, state: GlobalState): DeviceCheckResult {
    const model = this.breakers.get(breakerId);
    const breakerState = state.breakers[breakerId];

    if (!model || !breakerState) {
      return { canDo: false, reason: `未知断路器: ${breakerId}` };
    }

    // Check if device supports LOTO
    if (!(model instanceof ACB_DRAWOUT_WITH_LOTO)) {
      return { canDo: false, reason: `断路器 ${breakerId} 不支持挂牌操作` };
    }

    return model.canRemoveLOTO(breakerState);
  }

  // ============ ATS Validations ============

  private validateATSSetSource(atsId: string, requestedSource: any, state: GlobalState): DeviceCheckResult {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return { canDo: false, reason: `未知 ATS: ${atsId}` };
    }

    return model.canSetSource(atsState, requestedSource);
  }

  private validateATSCloseOutput(atsId: string, state: GlobalState): DeviceCheckResult {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return { canDo: false, reason: `未知 ATS: ${atsId}` };
    }

    return model.canCloseOutput(atsState);
  }

  private validateATSOpenOutput(atsId: string, state: GlobalState): DeviceCheckResult {
    const model = this.atsDevices.get(atsId);
    const atsState = state.ats[atsId];

    if (!model || !atsState) {
      return { canDo: false, reason: `未知 ATS: ${atsId}` };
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
