/**
 * AssessmentEngine（I6-01）——事件证据评分。
 *
 * - 统一评价入口：有效操作、违规、检查证据与最终结果都成为评分事件；
 * - 同一事件只计一次（事件 ID 去重，重复送达不重复扣分，V25）；
 * - 扣分上限（0 下限 + 单类上限）与关键错误判定（关键错误直接不通过）；
 * - 百分制分数与通过条件分离：必要条件不满足时不能仅凭高分通过；
 * - 恢复会话不得二次扣分（证据记录带版本）。
 */

import type { ResultStatus } from '../types/events';
import { ConstraintCategory, RuleViolation, CheckEvidence } from '../types';

export type AssessmentEventType = 'VALID_OPERATION' | 'VIOLATION' | 'CHECK_EVIDENCE' | 'FINAL_RESULT' | 'NO_CHANGE';

export interface AssessmentEvent {
  /** 事件唯一 ID（去重键）：同一物理事件重复送达只计一次 */
  eventId: string;
  outcome?: ResultStatus;
  type: AssessmentEventType;
  category?: ConstraintCategory;
  /** 关联规则/步骤引用 */
  refId?: string;
  penalty?: number;
  timestamp: number;
  detail?: string;
}

export interface AssessmentPolicy {
  startScore: number;
  requiredCheckIds?: string[];
  requiredObjectiveIds?: string[];
  /** 各类别单类扣分上限（0 表示不设上限） */
  categoryPenaltyCaps?: Partial<Record<ConstraintCategory, number>>;
  /** 无变化操作是否计入（默认否） */
  countNoChange?: boolean;
  /** 关键错误规则 ID：任一出现即不通过（与分数无关） */
  criticalRuleIds?: string[];
  /** 通过所需的最低分数（默认 60） */
  passScore?: number;
}

export interface AssessmentEntry {
  event: AssessmentEvent;
  appliedPenalty: number;
  /** 重复事件（去重）不产生新条目时不记录 */
}

export interface AssessmentResult {
  score: number;
  passed: boolean;
  missingCheckIds: string[];
  missingObjectiveIds: string[];
  /** 不通过的具体原因（关键错误/分数不足/必要条件未满足） */
  failureReasons: string[];
  entries: AssessmentEntry[];
  /** 每次扣分可定位到事件（I6-02b 复盘用） */
  penaltyTrail: Array<{ eventId: string; refId?: string; penalty: number; reason: string }>;
}

const DEFAULT_POLICY: AssessmentPolicy = {
  startScore: 100,
  passScore: 60
};

export class AssessmentEngine {
  private readonly policy: AssessmentPolicy;
  private readonly seenEventIds = new Set<string>();
  private readonly entries: AssessmentEntry[] = [];
  private readonly penaltyTrail: AssessmentResult['penaltyTrail'] = [];
  private score: number;
  private categoryPenalty: Map<string, number> = new Map();
  private criticalHits: string[] = [];

  constructor(policy?: Partial<AssessmentPolicy>) {
    this.policy = { ...DEFAULT_POLICY, ...policy };
    for (const value of [this.policy.startScore, this.policy.passScore ?? 60, ...Object.values(this.policy.categoryPenaltyCaps ?? {})]) {
      if (!Number.isFinite(value) || value < 0) throw new Error('评分策略数值必须为有限非负数');
    }
    this.score = this.policy.startScore;
  }

  /**
   * 送达评分事件。同一 eventId 只计一次（幂等）；返回是否为新事件。
   */
  submit(event: AssessmentEvent): boolean {
    if (this.seenEventIds.has(event.eventId)) return false;
    if (event.penalty !== undefined && (!Number.isFinite(event.penalty) || event.penalty < 0)) {
      throw new Error('事件扣分必须为有限非负数');
    }
    this.seenEventIds.add(event.eventId);

    let applied = 0;
    let reason = '';

    if (event.type === 'NO_CHANGE' && !this.policy.countNoChange) {
      // 无变化操作不产生条目也不扣分（记录已见）
      return true;
    }

    if (event.type === 'VIOLATION' && event.category !== 'system' && event.outcome !== 'ERROR' && event.outcome !== 'CANCELLED') {
      // 关键错误：记录命中（不通过），同时按 penalty 扣分
      if (event.refId && this.policy.criticalRuleIds?.includes(event.refId)) {
        if (!this.criticalHits.includes(event.refId)) this.criticalHits.push(event.refId);
      }
      applied = Math.min(event.penalty ?? 10, this.remainingCap(event.category ?? 'interlock'));
      if (applied > 0) {
        this.score = Math.max(0, this.score - applied);
        reason = `违规 ${event.refId ?? ''}`;
        const category = event.category ?? 'interlock';
        this.categoryPenalty.set(category, (this.categoryPenalty.get(category) ?? 0) + applied);
        this.penaltyTrail.push({ eventId: event.eventId, refId: event.refId, penalty: applied, reason });
      }
    }

    this.entries.push({ event, appliedPenalty: applied });
    return true;
  }

  private remainingCap(category: ConstraintCategory): number {
    const cap = this.policy.categoryPenaltyCaps?.[category] ?? 0;
    if (!cap) return event_limit(category);
    const used = this.categoryPenalty.get(category) ?? 0;
    return Math.max(0, cap - used);

    function event_limit(_c: ConstraintCategory): number {
      return 100; // 无上限时单事件默认不超过满分
    }
  }

  /** 批量送达（会话导出的违规记录映射） */
  submitViolations(violations: RuleViolation[], penaltyOf: (ruleId: string) => number, idOf: (v: RuleViolation, i: number) => string): void {
    violations.forEach((v, i) => {
      this.submit({
        eventId: idOf(v, i),
        type: 'VIOLATION',
        category: v.category,
        refId: v.ruleId,
        penalty: penaltyOf(v.ruleId),
        timestamp: v.timestamp,
        detail: v.message
      });
    });
  }

  /** 检查证据事件（I4-02）：证据提交作为过程分事件 */
  submitEvidence(evidence: CheckEvidence[]): void {
    for (const ev of evidence) {
      this.submit({
        eventId: `evidence_${ev.stepId}_${ev.stateVersion}`,
        type: 'CHECK_EVIDENCE',
        refId: ev.stepId,
        timestamp: ev.timestamp,
        detail: ev.accepted ? '检查通过' : '检查未通过'
      });
    }
  }

  /**
   * 汇总结果：分数 + 通过判定。
   * necessaryConditionsMet=false 时（终态目标未全达成等）即使满分也不通过。
   */
  result(necessaryConditionsMet: boolean, conditions: { validCheckIds?: string[]; passedObjectiveIds?: string[] } = {}): AssessmentResult {
    const failureReasons: string[] = [];
    const missingCheckIds = (this.policy.requiredCheckIds ?? []).filter(id => !conditions.validCheckIds?.includes(id));
    const missingObjectiveIds = (this.policy.requiredObjectiveIds ?? []).filter(id => !conditions.passedObjectiveIds?.includes(id));
    if (missingCheckIds.length) failureReasons.push(`必要检查未满足: ${missingCheckIds.join('、')}`);
    if (missingObjectiveIds.length) failureReasons.push(`必要目标未满足: ${missingObjectiveIds.join('、')}`);
    if (this.criticalHits.length > 0) {
      failureReasons.push(`关键错误: ${this.criticalHits.join(', ')}`);
    }
    const passScore = this.policy.passScore ?? 60;
    if (this.score < passScore) {
      failureReasons.push(`分数不足（${this.score} < ${passScore}）`);
    }
    if (!necessaryConditionsMet) {
      failureReasons.push('必要条件未全部满足（终态目标未达成）');
    }
    return {
      score: this.score,
      missingCheckIds, missingObjectiveIds,
      passed: failureReasons.length === 0,
      failureReasons,
      entries: [...this.entries],
      penaltyTrail: [...this.penaltyTrail]
    };
  }

  /** 序列化（I4-04/I6-01c）：恢复会话后评分延续且不二次扣分 */
  exportState(): { score: number; seenEventIds: string[]; entries: AssessmentEntry[]; criticalHits: string[] } {
    return {
      score: this.score,
      seenEventIds: [...this.seenEventIds],
      entries: [...this.entries],
      criticalHits: [...this.criticalHits]
    };
  }

  restoreState(state: ReturnType<AssessmentEngine['exportState']>): void {
    this.score = state.score;
    this.penaltyTrail.length = 0;
    this.seenEventIds.clear();
    for (const id of state.seenEventIds) this.seenEventIds.add(id);
    this.entries.length = 0;
    this.entries.push(...state.entries);
    this.criticalHits = [...state.criticalHits];
    // 重算类别累计（从条目）
    this.categoryPenalty.clear();
    for (const e of state.entries) {
      if (e.appliedPenalty > 0) {
        const category = e.event.category ?? 'interlock';
        this.categoryPenalty.set(category, (this.categoryPenalty.get(category) ?? 0) + e.appliedPenalty);
        this.penaltyTrail.push({ eventId: e.event.eventId, refId: e.event.refId, penalty: e.appliedPenalty, reason: `违规 ${e.event.refId ?? ''}` });
      }
    }
  }
}

export default AssessmentEngine;
