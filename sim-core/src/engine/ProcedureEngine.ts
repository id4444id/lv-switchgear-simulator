/**
 * ProcedureEngine（I4-02）——作业阶段与检查证据。
 *
 * 初版支持一条完整倒闸课程（场景配置 procedure.steps），不建立通用流程编辑器。
 * - 提交检查证据：确认目标设备处于期望状态，记录设备、时间与当时状态版本；
 * - 证据失效：关键供电变化（带电状态变化）发生后，旧证据按配置失效，需重新确认；
 * - 重复提交不构成新的检查结果（幂等）。
 */

import { CheckEvidence, ProcedureStepConfig } from '../types';
import type { EvidenceDependency } from '../types/CourseStep';
import { courseField } from './CourseRunner';

export interface ProcedureDeps {
  /** 读目标设备当前字段（breakers/switches/ats 归一后的通用读取） */
  getDeviceFields(deviceId: string): Record<string, unknown> | undefined;
  getDependencyFields?(dependency: EvidenceDependency): Record<string, unknown> | undefined;
  getVersion(): number;
  /** 最近一次关键供电（带电状态）变化发生时的状态版本 */
  getLastPowerChangeVersion(): number;
}

export interface SubmitCheckResult {
  accepted: boolean;
  reasonCode?: 'STEP_ORDER' | 'EVIDENCE_MISMATCH' | 'UNKNOWN_STEP' | 'EVIDENCE_STALE_ACCEPTED_NOT_ALLOWED';
  message: string;
}

export class ProcedureEngine {
  private readonly steps: Array<ProcedureStepConfig & { evidenceDependencies?: EvidenceDependency[] }>;
  private readonly evidence = new Map<string, CheckEvidence & { dependencySnapshot?: Record<string, unknown>; invalidationReason?: string }>();

  constructor(steps: ProcedureStepConfig[], private readonly deps: ProcedureDeps) {
    this.steps = steps;
  }

  getSteps(): ProcedureStepConfig[] {
    return structuredClone(this.steps);
  }

  getEvidence(stepId: string): CheckEvidence | undefined {
    const value = this.evidence.get(stepId); return value ? structuredClone(value) : undefined;
  }

  /** Related dependency changes invalidate current checks; historical stage records remain. */
  getEvidenceStatus(stepId: string): { state: 'UNSUBMITTED' | 'VALID' | 'STALE'; reason?: string } {
    const step = this.steps.find(s => s.id === stepId);
    const evidence = this.evidence.get(stepId);
    if (!evidence?.accepted) return { state: 'UNSUBMITTED' };
    if (step?.evidencePolicy === 'history') return { state: 'VALID' };
    if (step?.evidenceDependencies?.length) {
      if (!evidence.dependencySnapshot) return { state: 'STALE', reason: '旧证据缺少相关状态摘要，请重新核对' };
      const current = this.dependencySnapshot(step.evidenceDependencies);
      const changed = Object.keys(current).filter(key => JSON.stringify(current[key]) !== JSON.stringify(evidence.dependencySnapshot?.[key]));
      return changed.length ? { state: 'STALE', reason: `相关状态已变化：${changed.join('、')}` } : { state: 'VALID' };
    }
    // Legacy courses without a dependency declaration keep their explicit version policy.
    return evidence.stateVersion >= this.deps.getLastPowerChangeVersion() ? { state: 'VALID' }
      : { state: 'STALE', reason: '关键供电状态已变化，请重新核对' };
  }
  isEvidenceValid(stepId: string): boolean { return this.getEvidenceStatus(stepId).state === 'VALID'; }

  private dependencySnapshot(dependencies: EvidenceDependency[]): Record<string, unknown> {
    const snapshot: Record<string, unknown> = {};
    for (const dependency of dependencies) {
      const fields = this.deps.getDependencyFields?.(dependency) ?? (dependency.id ? this.deps.getDeviceFields(dependency.id) : undefined);
      for (const field of dependency.fields) snapshot[`${dependency.target}:${dependency.id ?? ''}.${field}`] = courseField(fields, field) ?? null;
    }
    return JSON.parse(JSON.stringify(snapshot));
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
    const missing = (step.requiresStepIds ?? []).filter(id => !this.isEvidenceValid(id));
    if (missing.length) return { accepted: false, reasonCode: 'STEP_ORDER', message: '请先完成前置检查：' + missing.join('、') };
    if (!step.requiresEvidence || !step.deviceId || !step.expect) {
      // 非证据型步骤：提交即视为确认（无状态校验）
      this.evidence.set(stepId, {
        stepId, stateVersion: this.deps.getVersion(), timestamp: Date.now(), value: {}, accepted: true,
        dependencySnapshot: step.evidenceDependencies?.length ? this.dependencySnapshot(step.evidenceDependencies) : undefined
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
      accepted: true,
      dependencySnapshot: step.evidenceDependencies?.length ? this.dependencySnapshot(step.evidenceDependencies) : undefined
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
    return structuredClone([...this.evidence.values()]);
  }

  restoreEvidence(list: CheckEvidence[]): void {
    this.evidence.clear();
    for (const ev of list) this.evidence.set(ev.stepId, structuredClone(ev));
  }
}

export default ProcedureEngine;
