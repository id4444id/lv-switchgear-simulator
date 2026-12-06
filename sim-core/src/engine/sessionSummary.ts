/** 原会话/重放共用的纯摘要，不含墙钟、会话 ID 和恢复时重映射的状态版本。 */
import type { GlobalState, LotoRecord, Scenario, SessionSnapshot } from '../types';
import { canonicalJson } from '../config/ConfigProvider';

export interface SessionStableSummary {
  diagnostic?: unknown;
  teachingMeasurements?: SessionSnapshot['teachingMeasurements'];
  diagnosticCase?: SessionSnapshot['diagnosticCase'];
  state: Omit<GlobalState, 'timestamp' | 'lotoRecords'> & { lotoRecords?: Record<string, Omit<LotoRecord, 'createdAt'>> };
  course?: SessionSnapshot['course'];
  score: number;
  mode: string;
  running: boolean;
  clock: { speed: number; paused: boolean };
  faults: Array<{ faultId: string; checks: Record<string, string>; autoClearRemainingMs?: number }>;
  faultDefinitions: NonNullable<SessionSnapshot['faultDefinitions']>;
  evidence: Array<{ stepId: string; deviceId?: string; accepted: boolean; valid: boolean; value: Record<string, unknown> }>;
  services: NonNullable<SessionSnapshot['services']>;
  assessment: { entries: Array<{ type: string; refId?: string; category?: string; penalty?: number; appliedPenalty: number }>; criticalHits: string[] };
  triggeredEventIds: string[];
  objectiveAchieved: string[];
  pendingEvents: SessionSnapshot['pendingEvents'];
  generatorRemainingMs?: number;
  generatorRuntime?: SessionSnapshot['generatorRuntime'];
  recharges: NonNullable<SessionSnapshot['recharges']>;
  seenCommandIds: string[];
}

export function buildSessionSummary(snapshot: SessionSnapshot, scenario: Scenario, evidenceValidity?: Readonly<Record<string, boolean>>): SessionStableSummary {
  const { timestamp: _timestamp, lotoRecords, ...state } = snapshot.state;
  const summary: SessionStableSummary = {
    state: { ...state, ...(lotoRecords ? { lotoRecords: Object.fromEntries(Object.entries(lotoRecords).map(([id, { createdAt: _createdAt, ...record }]) => [id, record])) } : {}) },
    ...(snapshot.diagnostic ? { diagnostic: JSON.parse(JSON.stringify(snapshot.diagnostic, (key, value) => key === 'sessionId' ? undefined : value)) } : {}),
    ...(snapshot.teachingMeasurements ? {teachingMeasurements:snapshot.teachingMeasurements} : {}),
    ...(snapshot.diagnosticCase ? {diagnosticCase:snapshot.diagnosticCase} : {}),
    course: snapshot.course,
    score: snapshot.score, mode: snapshot.mode ?? 'practice', running: snapshot.running ?? false, clock: snapshot.clock ?? { speed: 1, paused: false },
    faults: (snapshot.faults ?? []).map(f => ({ faultId: f.faultId, checks: Object.fromEntries(Object.entries(f.checks).map(([id, check]) => [id, check.result])), autoClearRemainingMs: f.autoClearRemainingMs })),
    faultDefinitions: snapshot.faultDefinitions ?? [],
    evidence: (snapshot.evidence ?? []).map(e => ({ stepId: e.stepId, deviceId: e.deviceId, accepted: e.accepted, value: e.value,
      valid: evidenceValidity?.[e.stepId] ?? (e.accepted && (scenario.procedure?.steps.find(s => s.id === e.stepId)?.evidencePolicy === 'history' || e.stateVersion >= (snapshot.lastPowerChangeVersion ?? 0))) })),
    services: (snapshot.services ?? []).map(({ outageSince: _outage, ...service }) => service),
    assessment: { entries: (snapshot.assessment?.entries ?? []).map(e => ({ type: e.event.type, refId: e.event.refId, category: e.event.category, penalty: e.event.penalty, appliedPenalty: e.appliedPenalty })), criticalHits: snapshot.assessment?.criticalHits ?? [] },
    triggeredEventIds: [...snapshot.triggeredEventIds].sort(), objectiveAchieved: [...snapshot.objectiveAchieved].sort(),
    pendingEvents: snapshot.pendingEvents, generatorRuntime: snapshot.generatorRuntime, generatorRemainingMs: snapshot.generatorRemainingMs,
    recharges: snapshot.recharges ?? [], seenCommandIds: snapshot.seenCommandIds ?? []
  };
  return JSON.parse(canonicalJson(summary)) as SessionStableSummary;
}

export function firstSummaryDifference(expected: unknown, actual: unknown, path = '$'): string | undefined {
  if (Object.is(expected, actual)) return undefined;
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object' || Array.isArray(expected) !== Array.isArray(actual)) return path;
  const a = expected as Record<string, unknown>, b = actual as Record<string, unknown>;
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (!(key in a) || !(key in b)) return `${path}.${key}`;
    const difference = firstSummaryDifference(a[key], b[key], `${path}.${key}`);
    if (difference) return difference;
  }
  return undefined;
}
