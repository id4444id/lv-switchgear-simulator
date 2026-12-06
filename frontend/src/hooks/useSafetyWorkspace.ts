import { useCallback, useSyncExternalStore } from 'react';
import type { SafetyAction } from 'lv-switchgear-sim-core';
import { getSimBridge } from '../bridge';
import { deviceOperations } from '../animation/deviceOperation';

/** Snapshot facts come exclusively from the active core session; selection is presentation only. */
export function useSafetyWorkspace(deviceId = '') {
    const bridge = getSimBridge();
    const subscribe = useCallback((listener: () => void) => {
        const state = bridge.subscribe(listener), operations = deviceOperations.subscribe(listener);
        return () => { state(); operations(); };
    }, [bridge]);
    const snapshot = useCallback(() => bridge.getSafetyWorkspace(deviceId), [bridge, deviceId]);
    const workspace = useSyncExternalStore(subscribe, snapshot, snapshot);
    const dispatch = useCallback((action: SafetyAction) => bridge.dispatchSafetyAction(deviceId, action, workspace.epoch), [bridge, deviceId, workspace.epoch]);
    const preview = useCallback((action: SafetyAction) => bridge.getSafetyPreview(deviceId, action, workspace.epoch), [bridge, deviceId, workspace.epoch]);
    return { workspace, dispatch, preview };
}
