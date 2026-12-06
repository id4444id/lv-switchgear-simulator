import { assertHistoryCapacity, historyCapacity } from './HistoryCapacity';
import { cloneDiagnostic } from '../types/Diagnostics';
import type { DiagnosticContext, DiagnosisResult, DiagnosisRule, DiagnosisSubmission, EvidenceRecord, ObservationResult, VerificationResult } from '../types/Diagnostics';
export class DiagnosticEngine {
  private evidence: EvidenceRecord[] = [];
  private diagnoses: DiagnosisResult[] = [];
  private evidenceSequence = 0;
  private diagnosisSequence = 0;
  constructor(private readonly rules: DiagnosisRule[] = []) {}
  assertCanObserve(): void { assertHistoryCapacity('evidence', this.evidence.length); }
  assertCanSubmit(): void { assertHistoryCapacity('diagnoses', this.diagnoses.length); }
  getCapacity() { return { evidence: historyCapacity('evidence', this.evidence.length), diagnoses: historyCapacity('diagnoses', this.diagnoses.length) }; }
  /** Accept only observations obtained from the runtime's MeasurementEngine, never a client supplied reading. */
  recordObservation(observation: ObservationResult, kind: EvidenceRecord['kind'] = 'CURRENT', validityMs?: number): EvidenceRecord {
    this.assertCanObserve();
    if (validityMs !== undefined && (!Number.isFinite(validityMs) || validityMs < 0)) throw new Error('INVALID_EVIDENCE_VALIDITY');
    const evidence: EvidenceRecord = { id: `evidence:${++this.evidenceSequence}`, observation: cloneDiagnostic(observation), kind, expiresAt: kind === 'HISTORICAL' || validityMs === undefined ? null : observation.observedAt + validityMs };
    this.evidence.push(evidence); return cloneDiagnostic(evidence);
  }
  isUsable(record: EvidenceRecord, context: DiagnosticContext, currentOnly = true): boolean {
    const o = record.observation;
    return o.sessionId === context.sessionId && o.epoch === context.epoch && o.configDigest === context.configDigest && o.observedAt <= context.simTime && o.capability === 'SUPPORTED' && o.quality === 'VALID'
      && (!currentOnly || record.kind === 'CURRENT') && (record.expiresAt === null || record.expiresAt > context.simTime)
      && (record.kind === 'HISTORICAL' || Object.entries(o.dependencies).every(([key, value]) => context.dependencies[key] === value));
  }
  resolveEvidence(ids: string[], context: DiagnosticContext, currentOnly = true): EvidenceRecord[] | null {
    if (!ids.length || new Set(ids).size !== ids.length) return null;
    const records = ids.map(id => this.evidence.find(record => record.id === id));
    return records.every((record): record is EvidenceRecord => !!record && this.isUsable(record, context, currentOnly)) ? cloneDiagnostic(records as EvidenceRecord[]) : null;
  }
  submit(submission: DiagnosisSubmission, context: DiagnosticContext): DiagnosisResult {
    this.assertCanSubmit();
    if (Object.keys(submission).some(key => !['targetId','causeCategory','conclusion','evidenceIds','counterEvidenceIds','missingInformation','recommendation','scope'].includes(key))) throw new Error('UNEXPECTED_DIAGNOSIS_FIELD');
    if (!submission || !['targetId', 'causeCategory', 'scope'].every(key => typeof submission[key as keyof DiagnosisSubmission] === 'string' && String(submission[key as keyof DiagnosisSubmission]).trim()) || typeof submission.recommendation !== 'string' || !['DEVICE_FAULT', 'NORMAL_INTERLOCK', 'TRANSIENT_CLEARED', 'INSUFFICIENT_EVIDENCE', 'HANDOFF'].includes(submission.conclusion) || ![submission.evidenceIds, submission.counterEvidenceIds, submission.missingInformation].every(items => Array.isArray(items) && items.every(item => typeof item === 'string' && item.trim()))) throw new Error('INVALID_DIAGNOSIS_SUBMISSION');
    for (const ids of [submission.evidenceIds, submission.counterEvidenceIds]) if (new Set(ids).size !== ids.length || ids.some(id => !this.evidence.some(record => record.id === id))) throw new Error('INVALID_DIAGNOSIS_EVIDENCE_REFERENCE');
    const records = this.resolveEvidence(submission.evidenceIds, context, false);
    const counters = submission.counterEvidenceIds.length ? this.resolveEvidence(submission.counterEvidenceIds, context, false) : [];
    const rule = this.rules.find(item => item.targetId === submission.targetId && item.causeCategory === submission.causeCategory && item.conclusion === submission.conclusion);
    const matchesRecords = (items: EvidenceRecord[] | null, condition: { pointId: string; value: unknown }) => items?.some(record => record.observation.targetId === submission.targetId && record.observation.pointId === condition.pointId && record.observation.value === condition.value);
    const matches = (condition: { pointId: string; value: unknown }) => matchesRecords(records, condition);
    const contradicts = (condition: { pointId: string; value: unknown }) => matchesRecords(records, condition) || matchesRecords(counters, condition);
    const status = !records || !counters || !rule || !submission.scope.trim() ? 'INSUFFICIENT' : rule.contradictions?.some(contradicts) ? 'CONTRADICTED' : rule.alternatives.some(path => path.length > 0 && path.every(matches)) ? 'SUPPORTED' : 'INSUFFICIENT';
    const result: DiagnosisResult = { id: `diagnosis:${++this.diagnosisSequence}`, submission: cloneDiagnostic(submission), status, submittedAt: context.simTime, evidenceIds: [...submission.evidenceIds] };
    this.diagnoses.push(result); return cloneDiagnostic(result);
  }
  getDiagnoses(): DiagnosisResult[] { return cloneDiagnostic(this.diagnoses); }
  countUsableEvidence(targetId: string, context: DiagnosticContext): number { let count = 0; for (const record of this.evidence) if(record.observation.targetId === targetId && this.isUsable(record, context)) count++; return count; }
  getDiagnosis(id: string): DiagnosisResult | undefined { const result = this.diagnoses.find(item => item.id === id); return result && cloneDiagnostic(result); }
  getEvidence(): EvidenceRecord[] { return cloneDiagnostic(this.evidence); }
  verify(evidenceIds: string[], afterSimTime: number, context: DiagnosticContext, endpoint: VerificationResult['endpoint'], endpointSatisfied: boolean): VerificationResult {
    const records = this.resolveEvidence(evidenceIds, context);
    const ok = !!records && records.every(record => record.observation.observedAt > afterSimTime) && endpointSatisfied;
    return { ok, reason: ok ? 'VERIFIED' : 'FRESH_EVIDENCE_AND_ENDPOINT_REQUIRED', evidenceIds: [...evidenceIds], verifiedAt: context.simTime, endpoint };
  }
  exportState(): { nextEvidenceId: number; nextDiagnosisId: number; evidence: EvidenceRecord[]; diagnoses: DiagnosisResult[] } { return cloneDiagnostic({ nextEvidenceId: this.evidenceSequence, nextDiagnosisId: this.diagnosisSequence, evidence: this.evidence, diagnoses: this.diagnoses }); }
  restoreState(state: ReturnType<DiagnosticEngine['exportState']>): void { assertHistoryCapacity('evidence', state.evidence.length, 0); assertHistoryCapacity('diagnoses', state.diagnoses.length, 0); this.evidenceSequence = state.nextEvidenceId; this.diagnosisSequence = state.nextDiagnosisId; this.evidence = cloneDiagnostic(state.evidence); this.diagnoses = cloneDiagnostic(state.diagnoses); }
}
