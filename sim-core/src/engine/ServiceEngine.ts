/**
 * ServiceEngine（I5-03/I5-04）——支路带电与物业服务状态。
 *
 * - 支路带电由上级母线供电和沿途开关共同决定（不从柜号字符串猜归属，V23）；
 * - 服务状态机：SUPPLIED（供电可用）→ PENDING_RECOVERY（设备待恢复，延时中）→
 *   AVAILABLE（服务可用）→ INTERRUPTED（故障中断）；
 * - 恢复延时走会话时钟；再次断电取消或重算恢复任务（V24）；状态纳入快照。
 */

import type { SimulationClock } from './SimulationClock';
import type { GlobalState } from '../types';

export type ServiceStatus = 'SUPPLIED' | 'PENDING_RECOVERY' | 'AVAILABLE' | 'INTERRUPTED';

export interface ServiceBranch {
  id: string;
  service: 'lighting' | 'elevator' | 'water' | 'it' | string;
  label: string;
  busId: string;
  /** 支路开关（回路级开关未建模的直连负荷为空） */
  switchId?: string | null;
  loadId: string;
  backup?: { busId: string; switchId?: string | null; note?: string };
}

export interface ServiceMapConfig {
  version: string;
  branches: ServiceBranch[];
  recovery?: { defaultDelayMs?: number };
}

export interface ServiceView {
  branchId: string;
  service: string;
  label: string;
  status: ServiceStatus;
  /** 当前供电路径：primary 或 backup */
  fedBy: 'primary' | 'backup' | 'none';
  /** 当前持续中断的起点（仿真 ms），AVAILABLE 时为空 */
  outageSince?: number;
  /** 恢复剩余毫秒（PENDING_RECOVERY 时有值） */
  recoveryRemainingMs?: number;
}

interface BranchRuntime {
  status: ServiceStatus;
  outageSince?: number;
  recoveryHandle?: { cancel(): void };
  recoveryDueAt?: number;
  /** 最近一次判定的供电路径（切换检测用） */
  fedByCache?: 'primary' | 'backup' | 'none';
}

export class ServiceEngine {
  private readonly runtime = new Map<string, BranchRuntime>();
  private readonly recoveryDelayMs: number;
  private lastState: GlobalState | null = null;

  constructor(
    private readonly config: ServiceMapConfig,
    private readonly clock: SimulationClock,
    /** 实时状态读取器：恢复回调用它复核当前供电（避免 stale lastState） */
    private readonly getState?: () => GlobalState | null
  ) {
    this.recoveryDelayMs = config.recovery?.defaultDelayMs ?? 2000;
    for (const b of config.branches) {
      this.runtime.set(b.id, { status: 'SUPPLIED' });
    }
  }

  /** 当前复核用状态：优先实时读取器 */
  private currentState(): GlobalState | null {
    return this.getState?.() ?? this.lastState;
  }

  /** 支路是否由某母线+开关路径供电（显式 busId + 沿途开关，不做柜号推断） */
  private isFed(state: GlobalState, busId: string, switchId?: string | null): boolean {
    const busEnergized = state.nodes[busId]?.energized ?? false;
    if (!switchId) return busEnergized; // 直连负荷：带电随母线
    const sw = state.switches[switchId] ?? state.breakers[switchId];
    const switchClosed = sw ? sw.contact === 'CLOSED' : true;
    return busEnergized && switchClosed;
  }

  /**
   * 重算全部支路状态。每次供电/开关变化后由运行器调用。
   * 恢复中的支路再次失电 → 取消恢复任务并回到中断（V24）。
   */
  refresh(state: GlobalState): void {
    const now = this.clock.now();
    for (const branch of this.config.branches) {
      const rt = this.runtime.get(branch.id)!;
      const primaryOk = this.isFed(state, branch.busId, branch.switchId);
      const backupOk = branch.backup ? this.isFed(state, branch.backup.busId, branch.backup.switchId) : false;
      const fedBy: ServiceView['fedBy'] = primaryOk ? 'primary' : backupOk ? 'backup' : 'none';

      if (fedBy !== 'none') {
        // 有电：初次见电（从未中断）直接可用；中断后恢复需延时
        if (rt.status === 'INTERRUPTED' || rt.status === 'SUPPLIED') {
          if (rt.status === 'SUPPLIED' && rt.outageSince === undefined) {
            // 初次见电：服务可用（未经历过中断，无需恢复确认）
            rt.status = 'AVAILABLE';
          } else if (rt.status === 'INTERRUPTED') {
            rt.status = 'PENDING_RECOVERY';
            rt.recoveryDueAt = now + this.recoveryDelayMs;
            rt.recoveryHandle = this.clock.schedule(this.recoveryDelayMs, () => {
              // 恢复时刻复核仍有电（实时读取，不用缓存状态）
              const s2 = this.currentState();
              if (s2 && this.isFed(s2, branch.busId, branch.switchId)) {
                rt.status = 'AVAILABLE';
                rt.recoveryDueAt = undefined;
                rt.outageSince = undefined;
              }
            });
          } else if (rt.status === 'SUPPLIED') {
            rt.status = 'AVAILABLE';
          }
        } else if (rt.status === 'PENDING_RECOVERY' && fedBy !== rt.fedByCache) {
          // 供电路径切换：重算恢复任务
          if (rt.recoveryHandle) rt.recoveryHandle.cancel();
          rt.recoveryDueAt = now + this.recoveryDelayMs;
          rt.recoveryHandle = this.clock.schedule(this.recoveryDelayMs, () => {
            const s2 = this.currentState();
            if (s2 && this.isFed(s2, branch.busId, branch.switchId)) {
              rt.status = 'AVAILABLE';
              rt.recoveryDueAt = undefined;
            }
          });
        }
        rt.fedByCache = fedBy;
      } else {
        // 无电：任何恢复任务取消，进入/保持中断
        if (rt.recoveryHandle) {
          rt.recoveryHandle.cancel();
          rt.recoveryHandle = undefined;
          rt.recoveryDueAt = undefined;
        }
        if (rt.status !== 'INTERRUPTED') {
          rt.status = 'INTERRUPTED';
          rt.outageSince = now;
        }
        rt.fedByCache = 'none';
      }
    }
  }

  /** 运行器在求解后调用：缓存最新状态（回调优先用实时读取器） */
  observe(state: GlobalState): void {
    this.lastState = state;
  }

  /** 学员/界面视图（I5-04c） */
  getViews(): ServiceView[] {
    const now = this.clock.now();
    return this.config.branches.map(b => {
      const rt = this.runtime.get(b.id)!;
      const fedBy = (rt.fedByCache ?? 'none') as ServiceView['fedBy'];
      return {
        branchId: b.id,
        service: b.service,
        label: b.label,
        status: fedBy === 'none' && rt.status !== 'INTERRUPTED' ? 'INTERRUPTED' : rt.status,
        fedBy,
        outageSince: rt.outageSince,
        recoveryRemainingMs: rt.status === 'PENDING_RECOVERY' && rt.recoveryDueAt
          ? Math.max(0, rt.recoveryDueAt - now)
          : undefined
      };
    });
  }

  /** 序列化（I4-04：状态纳入快照） */
  exportState(): { branchId: string; status: ServiceStatus; outageSince?: number }[] {
    return this.config.branches.map(b => {
      const rt = this.runtime.get(b.id)!;
      return { branchId: b.id, status: rt.status, outageSince: rt.outageSince };
    });
  }

  restoreState(list: ReturnType<ServiceEngine['exportState']>): void {
    for (const st of list) {
      const rt = this.runtime.get(st.branchId);
      if (!rt) continue;
      if (rt.recoveryHandle) rt.recoveryHandle.cancel();
      rt.status = st.status;
      rt.outageSince = st.outageSince;
      rt.recoveryHandle = undefined;
      rt.recoveryDueAt = undefined;
    }
  }
}

export default ServiceEngine;
