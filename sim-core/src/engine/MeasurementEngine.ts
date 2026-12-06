import { assertHistoryCapacity, historyCapacity } from './HistoryCapacity';
import { cloneDiagnostic, validateObservationRequest } from '../types/Diagnostics';
import type { DiagnosticContext, MeasurementPointDefinition, ObservationRequest, ObservationResult, ObservationSample } from '../types/Diagnostics';
export class MeasurementEngine {
  private sequence = 0;
  private observations: ObservationResult[] = [];
  constructor(private readonly points: MeasurementPointDefinition[], private readonly read: (request: ObservationRequest, context: DiagnosticContext) => ObservationSample) {
    if (new Set(points.map(point => point.id)).size !== points.length) throw new Error('DUPLICATE_MEASUREMENT_POINT');
  }
  assertCanObserve(): void { assertHistoryCapacity('observations', this.observations.length); }
  getCapacity() { return historyCapacity('observations', this.observations.length); }
  observe(request: ObservationRequest, context: DiagnosticContext): ObservationResult {
    this.assertCanObserve();
    validateObservationRequest(request);
    if (!Number.isFinite(context.simTime) || context.simTime < 0) throw new Error('INVALID_SIM_TIME');
    const point = this.points.find(point => point.id === request.pointId && point.targetId === request.targetId);
    const supported = point && point.checkItems.includes(request.checkItem) && (point.toolIds?.length ? !!request.toolId && point.toolIds.includes(request.toolId) : request.toolId === undefined);
    const capability = supported ? point.capability : 'UNSUPPORTED';
    const sample: ObservationSample = capability === 'SUPPORTED' ? this.read(cloneDiagnostic(request), cloneDiagnostic(context)) : { value: null, unit: point?.unit ?? null, quality: 'UNKNOWN', sourceId: point?.sourceId ?? 'unconfigured', message: '该测点、检查或工具未受支持，不能判断正常。' };
    if (!sample || (sample.value !== null && !['string', 'boolean', 'number'].includes(typeof sample.value)) || typeof sample.sourceId !== 'string' || !sample.sourceId.trim() || typeof sample.message !== 'string') throw new Error('INVALID_OBSERVATION_SAMPLE');
    if (!['VALID', 'UNKNOWN', 'FAILED', 'STALE'].includes(sample.quality)) throw new Error('INVALID_OBSERVATION_QUALITY');
    if (typeof sample.value === 'number' && (!Number.isFinite(sample.value) || !sample.unit)) throw new Error('INVALID_MEASUREMENT_DIMENSION');
    if (sample.unit !== (point?.unit ?? null)) throw new Error('INVALID_MEASUREMENT_DIMENSION');
    if (sample.quality === 'VALID' && sample.value === null) throw new Error('VALID_OBSERVATION_REQUIRES_VALUE');
    if (sample.quality !== 'VALID' && sample.value !== null) throw new Error('UNKNOWN_VALUE_MUST_BE_NULL');
    const dependencies: Record<string, number> = {};
    for (const key of point?.dependencyKeys ?? []) {
      if (!Number.isFinite(context.dependencies[key])) throw new Error(`MISSING_DEPENDENCY:${key}`);
      dependencies[key] = context.dependencies[key];
    }
    const result: ObservationResult = { ...cloneDiagnostic(request), ...sample, id: `observation:${++this.sequence}`, capability, observedAt: context.simTime, sessionId: context.sessionId, epoch: context.epoch, configDigest: context.configDigest, dependencies };
    this.observations.push(cloneDiagnostic(result));
    return cloneDiagnostic(result);
  }
  countObservations(targetId: string): number { let count = 0; for (const observation of this.observations) if(observation.targetId === targetId) count++; return count; }
  getSequence(): number { return this.sequence; }
  getObservations(): ObservationResult[] { return cloneDiagnostic(this.observations); }
  exportState(): { nextObservationId: number; observations: ObservationResult[] } { return { nextObservationId: this.sequence, observations: this.getObservations() }; }
  restoreState(state: ReturnType<MeasurementEngine['exportState']>): void { assertHistoryCapacity('observations', state.observations.length, 0); this.sequence = state.nextObservationId; this.observations = cloneDiagnostic(state.observations); }
}
