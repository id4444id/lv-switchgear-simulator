import { useCallback, useSyncExternalStore } from 'react';
import { getSimBridge } from '../bridge';
import { getBusForCabinet } from '../config';
export function useCabinetState(deviceId: string) {
    const bridge = getSimBridge();
    const busId = getBusForCabinet(deviceId);
    const subscribe = useCallback((listener: () => void) => bridge.subscribeCabinet(deviceId, listener, busId), [bridge, deviceId, busId]);
    const snapshot = useCallback(() => bridge.getCabinetView(deviceId, busId), [bridge, deviceId, busId]);
    return useSyncExternalStore(subscribe, snapshot, snapshot).cabinet;
}
