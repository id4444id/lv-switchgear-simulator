/**
 * FaultEngine（I5-01）——故障条件与处置。
 *
 * 故障作用于状态（控制电源、附件、设备、电源），而非只"让某个按钮失败"：
 * - 激活条件 / 持续条件 / 清除条件均为显式配置；
 * - 复位不能清除持续故障（V22）；清除故障后仍需满足正常设备操作条件；
 * - 教员注入命令与课程内排查命令分开；
 * - 学员可见投影（I5-02）只提供现象与检查结果，不暴露故障 ID。
 */

import type { SimulationClock as Clock } from './SimulationClock';

/** 故障作用面 */
export type FaultTarget = 'controlPower' | 'chargeMotor' | 'deviceState' | 'powerSource';

/** 故障定义（课程/教员配置） */
export interface FaultDefinition {
  id: string;
  title: string;
  /** 学员可见现象描述（不含根因） */
  symptom: string;
  target: FaultTarget;
  /** 受影响对象：设备 ID 或电源名（如 BUS1 / utilityA） */
  targetId: string;
  /** 可执行的最小检查项（I5-02b），结果由引擎根据激活状态给出 */
  checks: string[];
  /** 激活即持续，直到 clearFault（persist）或条件自动满足（auto） */
  mode: 'persist' | 'auto';
  /** auto 模式的自动清除延时（仿真毫秒） */
  autoClearMs?: number;
}

export interface FaultState {
  faultId: string;
  activatedAtSimMs: number;
  activatedVersion: number;
  clearedAtSimMs?: number;
  /** 检查记录：检查项 → 结果 */
  checks: Record<string, { result: string; atVersion: number }>;
}

export interface InjectFaultRequest {
  faultId: string;
  operator: 'INSTRUCTOR' | 'COURSE';
}

/** 学员可见投影（I5-02a）：不含故障 ID 与根因配置 */
export interface VisibleSymptom {
  title: string;
  symptom: string;
  checks: string[];
}

export class FaultEngine {
  private readonly definitions = new Map<string, FaultDefinition>();
  private readonly active = new Map<string, FaultState>();
  private autoClearTimers = new Map<string, { cancel(): void }>();

  constructor(private readonly clock: Clock) {}

  registerFault(def: FaultDefinition): void {
    this.definitions.set(def.id, def);
  }

  getRegisteredFaults(): FaultDefinition[] {
    return [...this.definitions.values()];
  }

  /** 教员/课程注入（I5-01c）：同一故障重复注入忽略 */
  inject(req: InjectFaultRequest, nowVersion: number): { ok: boolean; message: string } {
    const def = this.definitions.get(req.faultId);
    if (!def) return { ok: false, message: `未注册的故障: ${req.faultId}` };
    if (this.active.has(req.faultId)) return { ok: true, message: `故障已在激活状态: ${def.title}` };

    this.active.set(req.faultId, {
      faultId: req.faultId,
      activatedAtSimMs: this.clock.now(),
      activatedVersion: nowVersion,
      checks: {}
    });

    // auto 模式：按仿真时钟调度自动清除
    if (def.mode === 'auto' && def.autoClearMs) {
      const handle = this.clock.schedule(def.autoClearMs, () => {
        this.clearFault(req.faultId, 'AUTO');
      });
      this.autoClearTimers.set(req.faultId, handle);
    }
    return { ok: true, message: `故障已注入: ${def.title}` };
  }

  /** 清除故障（I5-01c）：AUTO/INSTRUCTOR；清除后设备操作条件回归正常规则 */
  clearFault(faultId: string, by: 'AUTO' | 'INSTRUCTOR' | 'COURSE'): boolean {
    const st = this.active.get(faultId);
    if (!st) return false;
    st.clearedAtSimMs = this.clock.now();
    this.active.delete(faultId);
    const timer = this.autoClearTimers.get(faultId);
    if (timer) {
      timer.cancel();
      this.autoClearTimers.delete(faultId);
    }
    void by;
    return true;
  }

  isActive(faultId: string): boolean {
    return this.active.has(faultId);
  }

  getActiveFaultIds(): string[] {
    return [...this.active.keys()];
  }

  /** 执行检查动作（I5-02b）：只反馈现象级结果，不含根因 */
  runCheck(faultId: string, checkItem: string, version: number): { result: string } {
    const st = this.active.get(faultId);
    const def = this.definitions.get(faultId);
    if (!st || !def) return { result: '没有该故障的有效检查结果，不能据此判定设备正常' };
    if (!def.checks.includes(checkItem)) return { result: '该检查项不适用于当前现象' };

    let result: string;
    switch (checkItem) {
      case 'observe-indicator':
        result = def.target === 'controlPower' ? '控制电源指示灯不亮' : '指示与正常运行不一致';
        break;
      case 'check-control-power':
        result = def.target === 'controlPower' ? '控制电源无输出' : '控制电源输出正常';
        break;
      case 'read-protection':
        result = def.target === 'deviceState' ? '保护面板有告警记录' : '保护面板无异常记录';
        break;
      case 'confirm-position':
        result = def.target === 'deviceState' ? '已核对机构位置；保护脱扣不代表抽架位置改变' : '设备位置正常';
        break;
      default:
        return { result: '该检查尚未建模，无法判断；未生成有效证据' };
    }
    st.checks[checkItem] = { result, atVersion: version };
    return { result };
  }

  /** 该设备是否做过至少一项现场检查（“不能凭空清故障”的依据） */
  hasDiagnosticCheck(deviceId: string): boolean {
    for (const st of this.active.values()) {
      const def = this.definitions.get(st.faultId)!;
      if (def.targetId === deviceId && Object.keys(st.checks).length > 0) return true;
    }
    return false;
  }

  /** 学员可见投影：只暴露激活故障的现象与检查项（不暴露 ID） */
  getVisibleSymptoms(): VisibleSymptom[] {
    return [...this.active.values()].map(st => {
      const def = this.definitions.get(st.faultId)!;
      return { title: def.title.replace(/\(.*\)$/, ''), symptom: def.symptom, checks: def.checks };
    });
  }

  /** 设备命令按持续故障作用面检查；机械复位不会清除故障。 */
  checkCommand(deviceId: string, type: string, source?: string): string | undefined {
    for (const st of this.active.values()) {
      const def = this.definitions.get(st.faultId)!;
      if (def.targetId !== deviceId) continue;
      if (def.target === 'deviceState' && ['BREAKER_CLOSE', 'CLOSE'].includes(type)) return def.symptom;
      if (def.target === 'controlPower' && source === 'REMOTE') return def.symptom;
    }
    return undefined;
  }

  dispose(): void {
    for (const timer of this.autoClearTimers.values()) timer.cancel();
    this.autoClearTimers.clear();
  }

  /** 某设备是否存在指定类型的持续故障（F-03：电动储能与手动储能分开判定） */
  hasActiveTarget(deviceId: string, target: FaultDefinition['target']): boolean {
    for (const st of this.active.values()) {
      const def = this.definitions.get(st.faultId)!;
      if (def.target === target && def.targetId === deviceId) return true;
    }
    return false;
  }

  /** 故障对控制电源可用性的影响（DeviceModelManager.hasControlPower 叠加此判断） */
  isControlPowerAvailable(deviceId: string): boolean {
    for (const st of this.active.values()) {
      const def = this.definitions.get(st.faultId)!;
      if (def.target === 'controlPower' && def.targetId === deviceId) return false;
    }
    return true;
  }

  /** 序列化（I5-01c）：故障状态与待触发事件加入会话快照 */
  exportState(): { faultId: string; activatedAtSimMs: number; activatedVersion: number; checks: Record<string, { result: string; atVersion: number }>; autoClearRemainingMs?: number }[] {
    return [...this.active.values()].map(st => ({
      faultId: st.faultId,
      activatedAtSimMs: st.activatedAtSimMs,
      activatedVersion: st.activatedVersion,
      checks: JSON.parse(JSON.stringify(st.checks)),
      autoClearRemainingMs: this.definitions.get(st.faultId)?.mode === 'auto' ? Math.max(0, (this.definitions.get(st.faultId)?.autoClearMs ?? 0) - (this.clock.now() - st.activatedAtSimMs)) : undefined
    }));
  }

  restoreState(list: ReturnType<FaultEngine['exportState']>): void {
    this.active.clear();
    for (const timer of this.autoClearTimers.values()) timer.cancel();
    this.autoClearTimers.clear();
    for (const st of list) {
      this.active.set(st.faultId, { ...st });
      const def = this.definitions.get(st.faultId);
      if (def?.mode === 'auto' && def.autoClearMs) {
        const elapsed = this.clock.now() - st.activatedAtSimMs;
        const remaining = st.autoClearRemainingMs ?? Math.max(0, def.autoClearMs - elapsed);
        const handle = this.clock.schedule(remaining, () => this.clearFault(st.faultId, 'AUTO'));
        this.autoClearTimers.set(st.faultId, handle);
      }
    }
  }
}

export default FaultEngine;
