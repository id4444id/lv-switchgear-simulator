import type { EnabledSafetyState, FivePreventionConfig, IsolationDeviceDefinition } from '../types';
import { safetyRequire } from '../engine/safetyErrors';
export function requireSafetyKeys(ids: string[] | undefined, lockId: string, safety: EnabledSafetyState): void {
    for (const id of ids ?? []) {
        const key = safety.keys[id];
        safetyRequire(key && !key.lost && key.location === lockId && key.position === 'LOCKED', 'SAFETY_KEY_REQUIRED', '指定钥匙必须插入对应锁位并转到操作位置。');
    }
}
export function isolationCloseInterlock(definition: IsolationDeviceDefinition, safety: EnabledSafetyState, config: FivePreventionConfig): void {
    for (const earth of config.earthingDevices.filter(item => item.deviceId === definition.deviceId))
        safetyRequire(safety.earthingDevices[earth.id]?.position === 'OPEN' && safety.earthingDevices[earth.id]?.auxiliaryPosition === 'OPEN', 'EARTHING_OPEN_REQUIRED', '隔离合闸或接通一次触头前，地刀必须可靠分闸。');
    for (const compartment of config.compartments.filter(item => item.deviceId === definition.deviceId)) {
        const fact = safety.compartments[compartment.id];
        safetyRequire(fact && fact.door === 'CLOSED' && fact.locked === true && !fact.occupantIds.length, 'COMPARTMENT_SECURED_REQUIRED', '接通前隔室须关闭、锁闭且人员退出。');
    }
}
