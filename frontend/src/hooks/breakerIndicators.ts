import type { BreakerState } from '../types';
import { buildDeviceView } from '../config/deviceView';
/** 兼容旧调用；指示与就绪只由共享投影定义。 */
export function breakerIndicators(state: BreakerState, allowed: boolean) {
    const view = buildDeviceView({ kind: 'ACB_DRAWOUT', state, closeAllowed: allowed });
    return { charged: view.charged, ready: view.ready, contact: view.contactText, spring: view.spring,
        resetRaised: view.resetRaised, protection: view.protection, position: view.position,
        positionContacts: view.positionContacts, readinessKnown: view.readinessKnown, readyReasons: view.readyReasons };
}
