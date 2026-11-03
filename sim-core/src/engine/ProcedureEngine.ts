/**
 * ProcedureEngine（I4-02）——作业阶段与检查证据。
 *
 * 初版支持一条完整倒闸课程（场景配置 procedure.steps），不建立通用流程编辑器。
 * - 提交检查证据：确认目标设备处于期望状态，记录设备、时间与当时状态版本；
 * - 证据失效：关键供电变化（带电状态变化）发生后，旧证据按配置失效，需重新确认；
 * - 重复提交不构成新的检查结果（幂等）。
 */

import { CheckEvidence, ProcedureStepConfig } from '../types';

export interface ProcedureDeps {
  /** 读目标设备当前字段（breakers/switches/ats 归一后的通用读取） */
  getDeviceFields(deviceId: string): Record<string, unknown> | undefined;
  getVersion(): number;
  /** 最近一次关键供电（带电状态）变化发生时的状态版本 */
  getLastPowerChangeVersion(): number;
}

export interface SubmitCheckResult {
  accepted: boolean;
  reasonCode?: 'EVIDENCE_MISMATCH' | 'UNKNOWN_STEP' | 'EVIDENCE_STALE_ACCEPTED_NOT_ALLOWED';
  message: string;
}

export class ProcedureEngine {
  private readonly steps: ProcedureStepConfig[];
  private readonly evidence = new Map<string, CheckEvidence>();

  constructor(steps: ProcedureStepConfig[], private readonly deps: ProcedureDeps) {
    this.steps = steps;
  }

  getSteps(): ProcedureStepConfig[] {
    return [...this.steps];
  }

  getEvidence(stepId: string): CheckEvidence | undefined {
    return this.evidence.get(stepId);
  }

  /** 证据是否仍有效：未提交无效；提交后若期间发生关键供电变化则失效（V19） */
  isEvidenceValid(stepId: string): boolean {
    const ev = this.evidence.get(stepId);
    if (!ev || !ev.accepted) return false;
    return ev.stateVersion >= this.deps.getLastPowerChangeVersion();
  }

  /**
   * 提交检查证据：按当前状态校验期望值。
   * - 匹配 → 接受并记录状态版本（幂等：重复提交不产生新结果）；
   * - 不匹配 → 拒绝（EVIDENCE_MISMATCH），不记录。
   */
  submitCheck(stepId: string): SubmitCheckResult {
    const step = this.steps.find(s => s.id === stepId);
    if (!step) {
      return { accepted: false, reasonCode: 'UNKNOWN_STEP', message: `未知作业步骤: ${stepId}` };
    }
    if (!step.requiresEvidence || !step.deviceId || !step.expect) {
      // 非证据型步骤：提交即视为确认（无状态校验）
      this.evidence.set(stepId, {
        stepId, stateVersion: this.deps.getVersion(), timestamp: Date.now(), value: {}, accepted: true
      });
      return { accepted: true, message: `步骤 ${step.title} 已确认` };
    }

    const device = this.deps.getDeviceFields(step.deviceId);
    const mismatches = Object.entries(step.expect).filter(
      ([k, v]) => (device as any)?.[k] !== v
    );
    if (!device || mismatches.length > 0) {
      const detail = mismatches.map(([k, v]) => `${k} 期望 ${JSON.stringify(v)}`).join(', ');
      return {
        accepted: false,
        reasonCode: 'EVIDENCE_MISMATCH',
        message: `检查不通过：${step.deviceId} ${detail || '设备不存在'}`
      };
    }

    const existing = this.evidence.get(stepId);
    if (existing?.accepted && existing.stateVersion === this.deps.getVersion()) {
      // 幂等：同版本重复提交不产生新证据
      return { accepted: true, message: `步骤 ${step.title} 已确认（重复提交不构成新检查）` };
    }

    this.evidence.set(stepId, {
      stepId,
      deviceId: step.deviceId,
      stateVersion: this.deps.getVersion(),
      timestamp: Date.now(),
      value: { ...step.expect },
      accepted: true
    });
    return { accepted: true, message: `检查通过：${step.title}` };
  }

  /** 全部需要证据的步骤都持有有效证据 */
  isComplete(): boolean {
    return this.steps
      .filter(s => s.requiresEvidence)
      .every(s => this.isEvidenceValid(s.id));
  }

  /** 序列化（I4-04）：证据随会话保存 */
  exportEvidence(): CheckEvidence[] {
    return [...this.evidence.values()];
  }

  restoreEvidence(list: CheckEvidence[]): void {
    this.evidence.clear();
    for (const ev of list) this.evidence.set(ev.stepId, ev);
  }
}

export default ProcedureEngine;
