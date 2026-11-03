/**
 * KeyInterlock - Key interlock logic for breaker groups
 * Implements unique key constraint: key can only be in one location at a time
 */

import {
  KeyState,
  GlobalState,
  BreakerState
} from '../types';

export interface KeyCheckResult {
  canDo: boolean;
  reason?: string;
}

export class KeyInterlock {
  readonly keyId: string;
  readonly linkedDevices: string[];

  constructor(keyId: string, linkedDevices: string[]) {
    this.keyId = keyId;
    this.linkedDevices = linkedDevices;
  }

  /**
   * Check if key can be removed from a device
   * Precondition: device must be OPEN
   */
  canRemoveKey(
    keyState: KeyState,
    deviceId: string,
    globalState: GlobalState
  ): KeyCheckResult {
    // Key must be at this device
    if (keyState.location !== deviceId) {
      return {
        canDo: false,
        reason: `钥匙 ${this.keyId} 当前不在 ${deviceId}，无法拔出（当前位置: ${keyState.location}）`
      };
    }

    // Device must be a breaker and contact must be OPEN
    const breaker = globalState.breakers[deviceId];
    if (breaker) {
      if (breaker.contact !== 'OPEN') {
        return {
          canDo: false,
          reason: `断路器 ${deviceId} 处于合闸状态，必须先分闸才能拔出钥匙`
        };
      }
    }

    // Check if device is a switch
    const switchState = globalState.switches[deviceId];
    if (switchState) {
      if (switchState.contact !== 'OPEN') {
        return {
          canDo: false,
          reason: `开关 ${deviceId} 处于合闸状态，必须先分闸才能拔出钥匙`
        };
      }
    }

    return { canDo: true };
  }

  /**
   * Check if key can be inserted into a device
   * Precondition: key must be at OPERATOR, device must be in linkedDevices
   */
  canInsertKey(
    keyState: KeyState,
    deviceId: string,
    globalState: GlobalState
  ): KeyCheckResult {
    // Key must be at OPERATOR (in hand)
    if (keyState.location !== 'OPERATOR') {
      return {
        canDo: false,
        reason: `钥匙 ${this.keyId} 当前不在操作员手中，无法插入（当前位置: ${keyState.location}）`
      };
    }

    // Device must be in linkedDevices
    if (!this.linkedDevices.includes(deviceId)) {
      return {
        canDo: false,
        reason: `钥匙 ${this.keyId} 不适用于设备 ${deviceId}（允许的设备: ${this.linkedDevices.join(', ')}）`
      };
    }

    // Check if device already has a key (another key)
    const breaker = globalState.breakers[deviceId];
    if (breaker && breaker.keySlot && breaker.keySlot !== this.keyId) {
      return {
        canDo: false,
        reason: `设备 ${deviceId} 已插入其他钥匙 ${breaker.keySlot}`
      };
    }

    return { canDo: true };
  }

  /**
   * Get current location description
   */
  getLocationDescription(keyState: KeyState): string {
    if (keyState.location === 'OPERATOR') {
      return `钥匙 ${this.keyId} 在操作员手中`;
    }
    return `钥匙 ${this.keyId} 在设备 ${keyState.location}`;
  }

  /**
   * Check if a breaker can be closed (requires key to be inserted)
   */
  canCloseBreakerWithKey(
    keyState: KeyState,
    breakerId: string,
    globalState: GlobalState
  ): KeyCheckResult {
    // If device requires key, check if key is inserted
    if (!this.linkedDevices.includes(breakerId)) {
      // Device doesn't use this key
      return { canDo: true };
    }

    const breaker = globalState.breakers[breakerId];
    if (!breaker) {
      return { canDo: true };
    }

    // Check if key is inserted in this breaker
    if (breaker.keySlot !== this.keyId && keyState.location !== breakerId) {
      return {
        canDo: false,
        reason: `断路器 ${breakerId} 需要插入钥匙 ${this.keyId} 才能合闸`
      };
    }

    return { canDo: true };
  }
}

/**
 * KeyInterlockManager - Manages all key interlocks in the system
 */
export class KeyInterlockManager {
  private keys: Map<string, KeyInterlock> = new Map();

  /**
   * Register a key interlock
   */
  registerKey(keyId: string, linkedDevices: string[]): void {
    this.keys.set(keyId, new KeyInterlock(keyId, linkedDevices));
  }

  /**
   * Get key interlock by ID
   */
  getKey(keyId: string): KeyInterlock | undefined {
    return this.keys.get(keyId);
  }

  /**
   * Check if key can be removed
   */
  canRemoveKey(
    keyId: string,
    deviceId: string,
    globalState: GlobalState
  ): KeyCheckResult {
    const interlock = this.keys.get(keyId);
    if (!interlock) {
      return { canDo: false, reason: `未知钥匙: ${keyId}` };
    }

    const keyState = globalState.keys[keyId];
    if (!keyState) {
      return { canDo: false, reason: `钥匙状态未初始化: ${keyId}` };
    }

    return interlock.canRemoveKey(keyState, deviceId, globalState);
  }

  /**
   * Check if key can be inserted
   */
  canInsertKey(
    keyId: string,
    deviceId: string,
    globalState: GlobalState
  ): KeyCheckResult {
    const interlock = this.keys.get(keyId);
    if (!interlock) {
      return { canDo: false, reason: `未知钥匙: ${keyId}` };
    }

    const keyState = globalState.keys[keyId];
    if (!keyState) {
      return { canDo: false, reason: `钥匙状态未初始化: ${keyId}` };
    }

    return interlock.canInsertKey(keyState, deviceId, globalState);
  }

  /**
   * Get all registered key IDs
   */
  getKeyIds(): string[] {
    return Array.from(this.keys.keys());
  }

  /**
   * Initialize from topology config (if keys are defined)
   * enforcement 由 DeviceModelManager.keyEnforcement 统一保管
   */
  initFromConfig(keysConfig: { keyId: string; linkedDevices: string[]; enforcement?: 'block' | 'warn' }[]): void {
    for (const config of keysConfig) {
      this.registerKey(config.keyId, config.linkedDevices);
    }
  }
}

export default KeyInterlock;
