import { cloneDiagnostic } from '../types/Diagnostics';
import type { MaintenanceContext, MaintenanceDefinition, MaintenancePlan, MaintenanceRequest } from '../types/Diagnostics';
import { DiagnosticEngine } from './DiagnosticEngine';
/** A pure planner: the runtime must obtain fresh facts and apply this plan atomically in the same synchronous command. */
export class MaintenanceEngine {
  constructor(private readonly definitions: MaintenanceDefinition[], private readonly diagnostic: DiagnosticEngine) {}
  plan(request: MaintenanceRequest, context: MaintenanceContext): MaintenancePlan {
    const reject = (reason: string): MaintenancePlan => ({ ok: false, reason, request: cloneDiagnostic(request), clearFaultIds: [], simTime: context.simTime });
    const definition = this.definitions.find(item => item.id === request.actionId && item.targetId === request.targetId && item.componentId === request.componentId);
    if (!definition) return reject('UNKNOWN_MAINTENANCE_ACTION');
    if (!definition.roles.includes(context.role)) return reject('MAINTENANCE_ROLE_DENIED');
    if (!definition.requiredConditions.every(key => context.conditions[key] === true)) return reject('MAINTENANCE_CONDITION_REQUIRED');
    const diagnosis = this.diagnostic.getDiagnosis(request.diagnosisId);
    if (!diagnosis || diagnosis.status !== 'SUPPORTED' || diagnosis.submission.targetId !== request.targetId) return reject('SUPPORTED_DIAGNOSIS_REQUIRED');
    const records = this.diagnostic.resolveEvidence(request.evidenceIds, context);
    if (!records || !definition.requiredPointIds.every(pointId => records.some(record => record.observation.targetId === request.targetId && record.observation.pointId === pointId))) return reject('CURRENT_TARGET_EVIDENCE_REQUIRED');
    if (!this.diagnostic.resolveEvidence(diagnosis.evidenceIds, context, false)) return reject('DIAGNOSIS_EVIDENCE_STALE');
    const clearFaultIds = ['RESET', 'HANDOFF', 'STOP_AND_HANDOFF', 'REPAIR_INDICATOR'].includes(definition.kind) ? [] : context.activeFaults.filter(fault => fault.targetId === request.targetId && fault.componentId === request.componentId && definition.faultKinds.includes(fault.kind)).map(fault => fault.id);
    return { ok: true, reason: definition.kind === 'HANDOFF' ? 'SAFE_HANDOFF_PLANNED' : 'MAINTENANCE_PLANNED', request: cloneDiagnostic(request), clearFaultIds, simTime: context.simTime };
  }
}
