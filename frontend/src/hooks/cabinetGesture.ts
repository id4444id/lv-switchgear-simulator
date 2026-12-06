export interface CabinetGesture {
    door: boolean; pulled: boolean; strokes: number; keyId: string; keyStage: 'idle' | 'seated' | 'release'; lockPrepared: boolean;
}
export const emptyGesture = (): CabinetGesture => ({ door: false, pulled: false, strokes: 0, keyId: '', keyStage: 'idle', lockPrepared: false });
export function pumpGesture(pulled: boolean, count: number, action: 'pull' | 'return') {
    if (count >= 4) return { pulled: false, count: 4, complete: false };
    if (action === 'pull') return { pulled: true, count, complete: false };
    if (!pulled) return { pulled, count, complete: false };
    return { pulled: false, count: Math.min(4, count + 1), complete: count + 1 >= 4 };
}

/** 正面模型中0为竖向；启用竖向、拔出横向，旋转量为教学参数。 */
export function keyAngleForMode(mode: 'enabled' | 'release' | 'seated' | 'tray', travel = Math.PI / 2) {
    return mode === 'enabled' ? 0 : travel;
}

/** 重复pointerdown与第二指都不能接管当前手势。 */
export function canOwnPointer(owner: number | null, incoming: number): boolean {
    return owner === null && Number.isInteger(incoming);
}
/** 微小位移累计到阈值再输出，避免高分辨率触控每次1px永远无法转动。 */
export function accumulatePointerMotion(pending: number, delta: number, threshold = 2) {
    if (!Number.isFinite(delta) || !Number.isFinite(pending)) return { pending: 0, amount: 0 };
    const total = pending + delta;
    return Math.abs(total) >= threshold ? { pending: 0, amount: total } : { pending: total, amount: 0 };
}
