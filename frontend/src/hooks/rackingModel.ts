import type { BreakerPosition } from '../types';
export const RACKING_POSITIONS: BreakerPosition[] = ['DISCONNECTED', 'TEST', 'CONNECTED'];
/**
 * 教学手势阈值，不代表实机摇柄圈数或角度。反向拖动抵消已有进度。
 * stageDegrees 由调用方从内核 CABINET_SPEC 传入（H-05：改一处规格即可同步内核与界面）。
 */
export function advanceRacking(position: BreakerPosition, progress: number, direction: 'CW' | 'CCW', amount: number, stageDegrees = 180) {
    if (!Number.isFinite(amount) || amount < 0) return { progress, target: null };
    const next = progress + (direction === 'CW' ? amount : -amount);
    const index = RACKING_POSITIONS.indexOf(position);
    if ((index === 0 && next < 0) || (index === 2 && next > 0)) return { progress: 0, target: null };
    return { progress: next, target: Math.abs(next) >= stageDegrees ? RACKING_POSITIONS[index + (next > 0 ? 1 : -1)] : null };
}
export function rackingAction(from: BreakerPosition, to: BreakerPosition): 'RACK_IN' | 'RACK_OUT' | null {
    const delta = RACKING_POSITIONS.indexOf(to) - RACKING_POSITIONS.indexOf(from);
    return Math.abs(delta) !== 1 ? null : delta > 0 ? 'RACK_IN' : 'RACK_OUT';
}

/** 只返回相邻档之间的教学几何插值；不改变内核档位或接点。取消进度归零。 */
export function rackingTravel(position: BreakerPosition, signedProgress: number, stageDegrees = 180) {
    const nextIndex = RACKING_POSITIONS.indexOf(position) + (signedProgress > 0 ? 1 : -1);
    return { from: position, to: RACKING_POSITIONS[nextIndex] ?? position,
        fraction: Number.isFinite(signedProgress) ? Math.min(1, Math.abs(signedProgress) / stageDegrees) : 0 };
}
