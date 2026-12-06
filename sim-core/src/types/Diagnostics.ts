/** Diagnostic engines own observations/evidence only; electrical, safety and fault truth stays with existing engines. */
export type DiagnosticCapability = 'SUPPORTED' | 'UNSUPPORTED' | 'NOT_APPLICABLE';
export type ObservationQuality = 'VALID' | 'UNKNOWN' | 'FAILED' | 'STALE';
export type DiagnosticValue = string | boolean | number | null;
export interface ObservationRequest { targetId: string; pointId: string; checkItem: string; toolId?: string }
export interface DiagnosticContext { sessionId: string; epoch: number; simTime: number; actorId: string; dependencies: Record<string, number>; configDigest: string }
export interface ObservationSample { value: DiagnosticValue; unit: string | null; quality: ObservationQuality; sourceId: string; message: string }
export interface ObservationResult extends ObservationRequest, ObservationSample { id: string; capability: DiagnosticCapability; observedAt: number; sessionId: string; epoch: number; configDigest: string; dependencies: Record<string, number> }
export type DiagnosticField = 'basic-state' | 'voltage-tool-condition' | 'voltage-test-status' | 'pos' | 'contact' | 'spring_energy' | 'trip_state' | 'control-power' | 'charge-motor' | 'protection' | 'service-status' | 'teaching-model';
export interface MeasurementPointDefinition { label?:string; evidenceKind?: 'CURRENT'|'HISTORICAL'; field?: DiagnosticField; safetyToolId?: string; safetyRegionId?: string; id: string; targetId: string; checkItems: string[]; toolIds?: string[]; unit: string | null; sourceId: string; capability: DiagnosticCapability; dependencyKeys: string[]; validityMs?: number }
export interface EvidenceRecord { id: string; observation: ObservationResult; kind: 'CURRENT' | 'HISTORICAL'; expiresAt: number | null }
export type DiagnosisConclusion = 'DEVICE_FAULT' | 'NORMAL_INTERLOCK' | 'TRANSIENT_CLEARED' | 'INSUFFICIENT_EVIDENCE' | 'HANDOFF';
export interface DiagnosisSubmission { targetId: string; causeCategory: string; conclusion: DiagnosisConclusion; evidenceIds: string[]; counterEvidenceIds: string[]; missingInformation: string[]; recommendation: string; scope: string }
export interface DiagnosisRule { label?:string; sourceIds?: string[]; id: string; targetId: string; causeCategory: string; conclusion: DiagnosisConclusion; alternatives: { pointId: string; value: DiagnosticValue }[][]; contradictions?: { pointId: string; value: DiagnosticValue }[] }
export interface DiagnosisResult { id: string; submission: DiagnosisSubmission; status: 'SUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT'; submittedAt: number; evidenceIds: string[] }
export interface MaintenanceRequest { actionId: string; targetId: string; componentId: string; diagnosisId: string; evidenceIds: string[] }
export interface MaintenanceDefinition { sourceIds?: string[]; id: string; targetId: string; componentId: string; kind: 'REPAIR' | 'RESTORE_CONDITION' | 'REPLACE_TOOL' | 'RESET' | 'HANDOFF' | 'STOP_AND_HANDOFF' | 'REPAIR_INDICATOR'; roles: string[]; requiredConditions: string[]; faultKinds: string[]; requiredPointIds: string[] }
export interface MaintenanceContext extends DiagnosticContext { role: string; conditions: Record<string, boolean>; activeFaults: { id: string; targetId: string; componentId: string; kind: string }[] }
export interface MaintenancePlan { ok: boolean; reason: string; request: MaintenanceRequest; clearFaultIds: string[]; simTime: number }
export interface VerificationResult { ok: boolean; reason: string; evidenceIds: string[]; verifiedAt: number; endpoint: 'DEVICE_READY' | 'SERVICE_RESTORED' | 'SAFE_HANDOFF' | 'SAFE_STOP' | 'NORMAL_OBSERVED' }
export interface DiagnosisRuntimeSnapshot { schemaVersion: 1; nextObservationId: number; nextEvidenceId: number; nextDiagnosisId: number; observations: ObservationResult[]; evidence: EvidenceRecord[]; diagnoses: DiagnosisResult[] }
export function validateObservationRequest(request: ObservationRequest): void {
  if (!request || ![request.targetId, request.pointId, request.checkItem].every(value => typeof value === 'string' && value.trim().length > 0) || (request.toolId !== undefined && (typeof request.toolId !== 'string' || !request.toolId.trim()))) throw new Error('INCOMPLETE_OBSERVATION_REQUEST');
  if ('faultId' in request) throw new Error('HIDDEN_FAULT_REFERENCE');
  if (Object.keys(request).some(key => !['targetId','pointId','checkItem','toolId'].includes(key))) throw new Error('UNEXPECTED_OBSERVATION_FIELD');
}
export function cloneDiagnostic<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
