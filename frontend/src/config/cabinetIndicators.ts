import { deviceViewForId } from './deviceView';
import type { BreakerState, SwitchState, ATSState } from '../types';
export interface CabinetIndicator {
    /** 未知设备保留null，不能用OPEN伪造已分闸事实。 */
    contact: 'OPEN' | 'CLOSED' | null;
    pos?: 'CONNECTED' | 'TEST' | 'DISCONNECTED';
    tag_LOTO?: 'ON' | 'OFF';
}
/** 全景旧入口的轻量适配；设备识别与接点语义只有一处定义。 */
export function cabinetIndicator(id: string,
    breakers: Record<string, Partial<BreakerState>>,
    switches: Record<string, Partial<SwitchState>>,
    ats: Record<string, Partial<ATSState>>,
): CabinetIndicator {
    const view = deviceViewForId(id, { breakers, switches, ats });
    return view.kind === 'ACB_DRAWOUT' ? { contact: view.contact,
        ...(view.pos ? { pos: view.pos } : {}), ...(view.tag_LOTO ? { tag_LOTO: view.tag_LOTO } : {}) }
        : { contact: view.contact };
}
