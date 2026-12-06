import { useCallback } from 'react';
import { runImmediateDeviceOperation } from '../animation/deviceOperation';
import type { CabinetOperation, CabinetControlAction } from 'lv-switchgear-sim-core';
/** 摇架阶段由内核持有；组件只负责输入、实体插值，不再拥有独立的逻辑副本。 */
import { getSimBridge } from '../bridge';
import { useCabinetState } from './useCabinetState';
export type { RackingPhase, RackingState } from 'lv-switchgear-sim-core';
export function useRackingAnimation(deviceId: string) {
    const state = useCabinetState(deviceId).racking;
    const control = useCallback((operation: CabinetOperation, args: Omit<CabinetControlAction['payload'], 'operation'> = {}) =>
        runImmediateDeviceOperation(deviceId, operation, () => getSimBridge().cabinetControl(deviceId, operation, args)), [deviceId]);
    const insertHandle = () => control('RACK_INSERT');
    const removeHandle = () => control('RACK_REMOVE');
    const pullHandle = (amount: number) => control('RACK_PULL', { amount });
    const releaseHandle = () => { if (state.phase === 'PULLING') control('RACK_PULL', { amount: 0 }); };
    const pressRelease = () => control('RACK_RELEASE');
    const rotate = (direction: 'CW' | 'CCW', amount: number) => control('RACK_TURN', { direction, amount });
    const confirmStop = () => control('RACK_CONFIRM');
    const reset = () => control('RACK_REMOVE');
    const abort = useCallback(() => control('RACK_ABORT'), [control]);
    return { state, insertHandle, removeHandle, pullHandle, releaseHandle, pressRelease, rotate, confirmStop, reset, abort,
        canRotate: state.phase === 'RELEASED' || state.phase === 'ROTATING', canClose: state.phase === 'IDLE', isAtStop: state.phase === 'POSITION_STOP' };
}
export type UseRackingAnimationReturn = ReturnType<typeof useRackingAnimation>;
