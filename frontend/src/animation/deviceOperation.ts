import type { ActionResult } from '../types';

export type OperationPhase = 'PRECHECK' | 'INTERACTING' | 'COMMITTING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
export interface OperationSnapshot {
    id: number; deviceId: string; action: string; phase: OperationPhase; busy: boolean; committed: boolean;
}
export interface OperationToken { id: number; deviceId: string; owner: symbol; signal: AbortSignal }
const IDLE: OperationSnapshot = Object.freeze({ id: 0, deviceId: '', action: '', phase: 'COMPLETED', busy: false, committed: false });

/** 设备级同步租约：多个面板共用，不把React渲染延迟当作锁。 */
export class DeviceOperationCoordinator {
    private sequence = 0;
    private entries = new Map<string, { snapshot: OperationSnapshot; token: OperationToken; abort: AbortController }>();
    private listeners = new Set<() => void>();
    private committing: OperationToken | null = null;
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    getSnapshot = (deviceId: string): OperationSnapshot => this.entries.get(deviceId)?.snapshot ?? IDLE;
    private emit() { for (const listener of this.listeners) listener(); }
    begin(deviceId: string, action: string, owner = Symbol('device-operation')): OperationToken | null {
        if (this.getSnapshot(deviceId).busy) return null;
        const abort = new AbortController();
        const token = { id: ++this.sequence, deviceId, owner, signal: abort.signal };
        this.entries.set(deviceId, { token, abort, snapshot: { id: token.id, deviceId, action, phase: 'PRECHECK', busy: true, committed: false } });
        this.emit(); return token;
    }
    private current(token: OperationToken) {
        const entry = this.entries.get(token.deviceId);
        return entry?.token.id === token.id ? entry : undefined;
    }
    phase(token: OperationToken, phase: OperationPhase) {
        const entry = this.current(token);
        if (!entry?.snapshot.busy) return;
        entry.snapshot = { ...entry.snapshot, phase }; this.emit();
    }
    commit<T>(token: OperationToken, command: () => T): T {
        const entry = this.current(token);
        if (!entry?.snapshot.busy || entry.snapshot.committed || token.signal.aborted) throw new Error('操作已中断或已经提交');
        entry.snapshot = { ...entry.snapshot, phase: 'COMMITTING', committed: true }; this.emit();
        const previous = this.committing;
        this.committing = token;
        try { return command(); } finally { this.committing = previous; }
    }
    isOwnedCommit(deviceId: string) { return this.committing?.deviceId === deviceId; }
    finish(token: OperationToken, phase: 'COMPLETED' | 'REJECTED' | 'CANCELLED') {
        const entry = this.current(token);
        if (!entry?.snapshot.busy) return;
        entry.snapshot = { ...entry.snapshot, phase, busy: false }; this.emit();
    }
    cancel(token: OperationToken) {
        const entry = this.current(token);
        if (!entry?.snapshot.busy) return;
        entry.abort.abort();
        // 提交后的真实命令继续等待确认；取消只终止视觉，不回退业务事实。
        if (!entry.snapshot.committed) this.finish(token, 'CANCELLED');
    }
    cancelPending() { for (const entry of this.entries.values()) this.cancel(entry.token); }
    /** Runtime replacement owns a new session; old acknowledgements must not hold its leases. */
    releaseSessionLeases() {
        for (const entry of this.entries.values()) entry.abort.abort();
        this.entries.clear(); this.emit();
    }
    cancelOwner(owner: symbol) { for (const entry of this.entries.values()) if (entry.token.owner === owner) this.cancel(entry.token); }
}
export const deviceOperations = new DeviceOperationCoordinator();
const busyResult = (): ActionResult => ({ success: false, blocked: true, status: 'REJECTED', message: '本设备已有操作进行中，请等待完成或取消' });
const cancelledResult = (): ActionResult => ({ success: false, status: 'CANCELLED', message: '动作已中断，未提交设备状态' });

/** 同步面板、钥匙/锁牌和机构命令也必须经过同一忙碌边界。 */
export function runImmediateDeviceOperation(deviceId: string, action: string, command: () => ActionResult): ActionResult {
    if (deviceOperations.isOwnedCommit(deviceId)) return command();
    const token = deviceOperations.begin(deviceId, action);
    if (!token) return busyResult();
    try {
        const result = deviceOperations.commit(token, command);
        deviceOperations.finish(token, result.success ? 'COMPLETED' : 'REJECTED');
        return result;
    } catch (error) {
        deviceOperations.finish(token, 'REJECTED');
        return { success: false, message: error instanceof Error ? error.message : '操作失败' };
    }
}

export async function executeDeviceOperation(options: {
    deviceId: string; action: string; owner: symbol;
    isCurrent: () => boolean;
    onBegin?: (token: OperationToken) => void;
    validate: () => { allowed: boolean; message?: string; ruleId?: string };
    interact?: (token: OperationToken) => Promise<void>;
    command: () => ActionResult | Promise<ActionResult>;
    settle?: (result: ActionResult, token: OperationToken) => Promise<void>;
    cancelVisual?: () => void;
    interruptVisual?: () => void;
}, coordinator = deviceOperations): Promise<ActionResult> {
    const token = coordinator.begin(options.deviceId, options.action, options.owner);
    if (!token) return busyResult();
    let committed = false;
    let visualRestored = false;
    const restoreVisual = () => {
        if (!committed && !visualRestored && coordinator.getSnapshot(options.deviceId).id === token.id) {
            visualRestored = true; options.cancelVisual?.();
        }
    };
    const abortVisual = () => {
        if (coordinator.getSnapshot(options.deviceId).id === token.id) {
            options.interruptVisual?.(); restoreVisual();
        }
    };
    token.signal.addEventListener('abort', abortVisual, { once: true });
    const interrupted = () => token.signal.aborted || !options.isCurrent();
    const rejected = (check: ReturnType<typeof options.validate>): ActionResult => ({ success: false, blocked: true, status: 'REJECTED', message: check.message, ruleId: check.ruleId });
    try {
        options.onBegin?.(token);
        if (interrupted()) { coordinator.cancel(token); return cancelledResult(); }
        const first = options.validate();
        if (!first.allowed) { coordinator.finish(token, 'REJECTED'); return rejected(first); }
        coordinator.phase(token, 'INTERACTING');
        await options.interact?.(token);
        if (interrupted()) { coordinator.cancel(token); return cancelledResult(); }
        // 预检到提交之间状态可能变化，必须在实际提交点重新核验。
        const current = options.validate();
        if (!current.allowed) { coordinator.finish(token, 'REJECTED'); return rejected(current); }
        committed = true;
        const result = await coordinator.commit(token, options.command);
        // 已提交后中断，返回内核真实结果，不冒称“未提交”或恢复旧事实。
        if (!interrupted()) await options.settle?.(result, token);
        coordinator.finish(token, result.success ? 'COMPLETED' : 'REJECTED');
        return result;
    } catch (error) {
        coordinator.finish(token, 'REJECTED');
        return { success: false, message: error instanceof Error ? error.message : '操作失败' };
    } finally {
        token.signal.removeEventListener('abort', abortVisual);
        restoreVisual();
        if (coordinator.getSnapshot(options.deviceId).id === token.id && coordinator.getSnapshot(options.deviceId).busy) coordinator.finish(token, committed ? 'REJECTED' : 'CANCELLED');
    }
}
