/** 供电、设备启动与服务恢复分别建模；所有延时通过会话时钟管理。 */
import type { SimulationClock } from './SimulationClock';
import type { GlobalState } from '../types';

export type ServiceStatus = 'SUPPLIED' | 'PENDING_RECOVERY' | 'AVAILABLE' | 'INTERRUPTED';
export type ServicePendingReason = 'NO_POWER' | 'CONFIRMATION_REQUIRED' | 'RESTART_REQUIRED' | 'RECOVERING';
export interface ServiceRecoveryPolicy {
  delayMs?: number;
  requiresConfirm?: boolean;
  requiresRestart?: boolean;
  /** 初始正常运行是教学初态；false 可用于“首次启动也需人工步骤”的课程。 */
  initiallyRunning?: boolean;
  note?: string;
}
export interface ServiceBranch {
  id: string;
  service: 'lighting' | 'elevator' | 'water' | 'it' | string;
  label: string;
  busId: string;
  switchId?: string | null;
  loadId: string;
  backup?: { busId: string; switchId?: string | null; note?: string };
  recovery?: ServiceRecoveryPolicy;
}
export interface ServiceMapConfig { version: string; branches: ServiceBranch[]; recovery?: { defaultDelayMs?: number } }
export interface ServiceView {
  branchId: string;
  loadId: string;
  busId: string;
  service: string;
  label: string;
  status: ServiceStatus;
  fedBy: 'primary' | 'backup' | 'none';
  powerAvailable: boolean;
  running: boolean;
  pendingReason?: ServicePendingReason;
  canConfirm: boolean;
  canRestart: boolean;
  outageSince?: number;
  recoveryRemainingMs?: number;
}
export interface ServiceOperationResult {
  success: boolean;
  status: 'COMMITTED' | 'REJECTED' | 'NO_CHANGE';
  reasonCode?: 'UNKNOWN_SERVICE' | 'NO_POWER' | 'CONFIRMATION_REQUIRED';
  message: string;
}
export interface ServiceRuntimeSnapshot {
  branchId: string;
  status: ServiceStatus;
  outageSince?: number;
  recoveryRemainingMs?: number;
  fedByCache?: ServiceView['fedBy'];
  confirmed?: boolean;
  restarted?: boolean;
}
interface BranchRuntime {
  status: ServiceStatus;
  outageSince?: number;
  recoveryHandle?: { cancel(): void };
  recoveryDueAt?: number;
  fedByCache: ServiceView['fedBy'];
  confirmed: boolean;
  restarted: boolean;
  generation: number;
}

export class ServiceEngine {
  private readonly runtime = new Map<string, BranchRuntime>();
  private readonly defaultDelayMs: number;
  private lastState: GlobalState | null = null;
  constructor(private readonly config: ServiceMapConfig, private readonly clock: SimulationClock,
    private readonly getState?: () => GlobalState | null,
    private readonly onRecovered?: (branchId: string) => void) {
    this.defaultDelayMs = config.recovery?.defaultDelayMs ?? 2000;
    this.validateDelay(this.defaultDelayMs, 'recovery.defaultDelayMs');
    for (const branch of config.branches) {
      if (this.runtime.has(branch.id)) throw new Error(`服务标识重复: ${branch.id}`);
      const policy = branch.recovery ?? {};
      if (policy.delayMs !== undefined) this.validateDelay(policy.delayMs, `${branch.id}.recovery.delayMs`);
      for (const key of ['requiresConfirm', 'requiresRestart', 'initiallyRunning'] as const) if (policy[key] !== undefined && typeof policy[key] !== 'boolean') throw new Error(`${branch.id}.recovery.${key} 必须为布尔值`);
      const initiallyRunning = policy.initiallyRunning ?? true;
      this.runtime.set(branch.id, { status: 'SUPPLIED', fedByCache: 'none', confirmed: initiallyRunning, restarted: initiallyRunning, generation: 0 });
    }
  }
  private validateDelay(value: number, field: string): void { if (!Number.isFinite(value) || value < 0) throw new Error(`${field} 必须为有限非负数`); }
  private currentState(): GlobalState | null { return this.getState?.() ?? this.lastState; }
  private isFed(state: GlobalState, busId: string, switchId?: string | null): boolean {
    if (!state.nodes[busId]?.energized) return false;
    if (!switchId) return true;
    const device = state.switches[switchId] ?? state.breakers[switchId];
    return !!device && device.contact === 'CLOSED' && (!('pos' in device) || device.pos === 'CONNECTED');
  }
  private supply(branch: ServiceBranch, state: GlobalState): ServiceView['fedBy'] {
    if (this.isFed(state, branch.busId, branch.switchId)) return 'primary';
    return branch.backup && this.isFed(state, branch.backup.busId, branch.backup.switchId) ? 'backup' : 'none';
  }
  private cancel(rt: BranchRuntime): void { rt.generation += 1; rt.recoveryHandle?.cancel(); rt.recoveryHandle = undefined; rt.recoveryDueAt = undefined; }
  /** A declared model event can stop a supplied load without falsifying bus voltage. */
  requireRecovery(branchId:string):void {
    const rt=this.runtime.get(branchId); if(!rt || rt.status==='PENDING_RECOVERY' || rt.status==='INTERRUPTED')return;
    this.cancel(rt);rt.confirmed=false;rt.restarted=false;rt.status='PENDING_RECOVERY';rt.outageSince=this.clock.now();
  }
  private gatesMet(branch: ServiceBranch, rt: BranchRuntime): boolean {
    return (!branch.recovery?.requiresConfirm || rt.confirmed) && (!branch.recovery?.requiresRestart || rt.restarted);
  }
  private available(branch: ServiceBranch, rt: BranchRuntime): void {
    rt.status = 'AVAILABLE'; rt.restarted = true; rt.outageSince = undefined; rt.recoveryHandle = undefined; rt.recoveryDueAt = undefined;
    this.onRecovered?.(branch.id);
  }
  private beginRecovery(branch: ServiceBranch, rt: BranchRuntime, remainingMs?: number): void {
    if (rt.fedByCache === 'none' || !this.gatesMet(branch, rt) || rt.recoveryHandle) return;
    const delay = remainingMs ?? branch.recovery?.delayMs ?? this.defaultDelayMs;
    if (delay === 0) { this.available(branch, rt); return; }
    if (!branch.recovery?.requiresRestart) rt.restarted = true;
    const generation = rt.generation;
    rt.recoveryDueAt = this.clock.now() + delay;
    rt.recoveryHandle = this.clock.schedule(delay, () => {
      if (generation !== rt.generation || rt.status !== 'PENDING_RECOVERY' || !this.gatesMet(branch, rt)) return;
      const state = this.currentState();
      if (!state || this.supply(branch, state) === 'none') { if (state) this.refresh(state); return; }
      this.available(branch, rt);
    });
  }
  refresh(state: GlobalState): void {
    this.lastState = state;
    for (const branch of this.config.branches) {
      const rt = this.runtime.get(branch.id)!;
      const supplied = this.supply(branch, state), previous = rt.fedByCache;
      rt.fedByCache = supplied;
      if (supplied === 'none') {
        this.cancel(rt);
        if (rt.status !== 'INTERRUPTED') rt.outageSince = this.clock.now();
        rt.status = 'INTERRUPTED'; rt.confirmed = false; rt.restarted = false;
        continue;
      }
      if (rt.status === 'SUPPLIED' && rt.outageSince === undefined && (branch.recovery?.initiallyRunning ?? true)) {
        rt.status = 'AVAILABLE'; rt.confirmed = true; rt.restarted = true;
      } else if (rt.status === 'INTERRUPTED' || rt.status === 'SUPPLIED') {
        rt.status = 'PENDING_RECOVERY';
        this.beginRecovery(branch, rt);
      } else if (rt.status === 'PENDING_RECOVERY' && previous !== supplied) {
        // 连续供电的主备切换保留人工确认；稳定延时以新路径重新起算。
        this.cancel(rt); this.beginRecovery(branch, rt);
      }
    }
  }
  observe(state: GlobalState): void { this.lastState = state; }
  confirm(serviceId: string): ServiceOperationResult { return this.manualOperation(serviceId, 'confirm'); }
  restart(serviceId: string): ServiceOperationResult { return this.manualOperation(serviceId, 'restart'); }
  private manualOperation(serviceId: string, operation: 'confirm' | 'restart'): ServiceOperationResult {
    const branch = this.config.branches.find(b => b.id === serviceId), rt = this.runtime.get(serviceId);
    if (!branch || !rt) return { success: false, status: 'REJECTED', reasonCode: 'UNKNOWN_SERVICE', message: '服务不存在' };
    const current = this.currentState(); if (current) this.refresh(current);
    if (rt.fedByCache === 'none') return { success: false, status: 'REJECTED', reasonCode: 'NO_POWER', message: '支路尚未获得电源' };
    if (operation === 'restart' && branch.recovery?.requiresConfirm && !rt.confirmed) return { success: false, status: 'REJECTED', reasonCode: 'CONFIRMATION_REQUIRED', message: '请先完成恢复确认' };
    if (operation === 'confirm') {
      if (!branch.recovery?.requiresConfirm || rt.confirmed) return { success: true, status: 'NO_CHANGE', message: '无需重复确认' };
      rt.confirmed = true;
    } else {
      if (!branch.recovery?.requiresRestart || rt.restarted) return { success: true, status: 'NO_CHANGE', message: '无需重复启动' };
      rt.restarted = true;
    }
    if (rt.status !== 'AVAILABLE') { rt.status = 'PENDING_RECOVERY'; this.beginRecovery(branch, rt); }
    return { success: true, status: 'COMMITTED', message: operation === 'confirm' ? '恢复条件已确认' : '设备已启动，等待服务恢复' };
  }
  getViews(): ServiceView[] {
    const now = this.clock.now();
    return this.config.branches.map(branch => {
      const rt = this.runtime.get(branch.id)!;
      const powerAvailable = rt.fedByCache !== 'none';
      const requiresConfirm = !!branch.recovery?.requiresConfirm && !rt.confirmed;
      const requiresRestart = !!branch.recovery?.requiresRestart && !rt.restarted;
      const pendingReason: ServicePendingReason | undefined = !powerAvailable ? 'NO_POWER' : rt.status === 'AVAILABLE' ? undefined : requiresConfirm ? 'CONFIRMATION_REQUIRED' : requiresRestart ? 'RESTART_REQUIRED' : 'RECOVERING';
      return { branchId: branch.id, loadId: branch.loadId, busId: branch.busId, service: branch.service, label: branch.label, status: powerAvailable ? rt.status : 'INTERRUPTED', fedBy: rt.fedByCache,
        powerAvailable, running: powerAvailable && rt.restarted, pendingReason,
        canConfirm: powerAvailable && requiresConfirm, canRestart: powerAvailable && !requiresConfirm && requiresRestart,
        outageSince: rt.outageSince, recoveryRemainingMs: rt.recoveryDueAt === undefined ? undefined : Math.max(0, rt.recoveryDueAt - now) };
    });
  }
  dispose(): void { for (const rt of this.runtime.values()) this.cancel(rt); }
  exportState(): ServiceRuntimeSnapshot[] {
    const now = this.clock.now();
    return this.config.branches.map(branch => {
      const rt = this.runtime.get(branch.id)!;
      return { branchId: branch.id, status: rt.status, outageSince: rt.outageSince, fedByCache: rt.fedByCache, confirmed: rt.confirmed, restarted: rt.restarted,
        recoveryRemainingMs: rt.recoveryDueAt === undefined ? undefined : Math.max(0, rt.recoveryDueAt - now) };
    });
  }
  restoreState(list: ServiceRuntimeSnapshot[]): void {
    // 先完整检查再取消/替换，独立调用同样保持失败原子性。
    const ids = new Set<string>();
    for (const value of list) {
      if (!value || !this.runtime.has(value.branchId) || ids.has(value.branchId)) throw new Error('服务快照标识未知或重复');
      ids.add(value.branchId);
      if (!['SUPPLIED', 'PENDING_RECOVERY', 'AVAILABLE', 'INTERRUPTED'].includes(value.status)) throw new Error('服务快照状态非法');
      if (value.recoveryRemainingMs !== undefined) this.validateDelay(value.recoveryRemainingMs, 'recoveryRemainingMs');
      if (value.outageSince !== undefined) this.validateDelay(value.outageSince, 'outageSince');
      if (value.fedByCache !== undefined && !['primary', 'backup', 'none'].includes(value.fedByCache)) throw new Error('服务快照供电路径非法');
      for (const key of ['confirmed', 'restarted'] as const) if (value[key] !== undefined && typeof value[key] !== 'boolean') throw new Error(`服务快照 ${key} 必须为布尔值`);
    }
    this.dispose();
    for (const value of list) {
      const rt = this.runtime.get(value.branchId)!, branch = this.config.branches.find(b => b.id === value.branchId)!;
      rt.status = value.status; rt.outageSince = value.outageSince;
      rt.fedByCache = value.fedByCache ?? (this.currentState() ? this.supply(branch, this.currentState()!) : 'none');
      rt.confirmed = value.confirmed ?? value.status === 'AVAILABLE'; rt.restarted = value.restarted ?? value.status === 'AVAILABLE';
      if (rt.status === 'PENDING_RECOVERY') this.beginRecovery(branch, rt, value.recoveryRemainingMs);
    }
  }
}
export default ServiceEngine;
