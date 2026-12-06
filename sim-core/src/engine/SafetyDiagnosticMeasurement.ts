import type { MeasurementPointDefinition, ObservationRequest, ObservationSample } from '../types/Diagnostics';
/** Trusted facts projected by Runner from existing safety engines. Never creates certificates. */
export interface SafetyDiagnosticProjection {
  toolId: string; regionId?: string; actorId: string; scopeValid: boolean;
  toolCondition?: 'SERVICEABLE' | 'FAULTED';
  status?: string; indication?: string; validVoltageEvidence?: boolean;
}
export function projectSafetyDiagnosticMeasurement(point: MeasurementPointDefinition, request: ObservationRequest, facts?: SafetyDiagnosticProjection): ObservationSample {
  const result = (quality: ObservationSample['quality'], value: ObservationSample['value'] = null): ObservationSample => ({ quality, value, unit: point.unit, sourceId: point.sourceId, message: value === 'SERVICEABLE' ? '工具可用不代表区域无电；仍须完成前检、规定检测与后检。' : value === 'FAULTED' ? '工具已记录故障，应停止本次检测并转交。' : value === 'DEAD_VERIFIED' ? '已有本区域、本操作者的完整有效验电记录；操作时仍须重新校验。' : value === 'LIVE' ? '检测发现带电，不能作为无电证据。' : quality === 'FAILED' ? '工具或本次检测失败，不能证明无电；恢复后须重新完成检查。' : quality === 'STALE' ? '原验电证据已失效，请重新完成规定检测。' : '尚无完整有效验电结论；普通指示不代替验电。' });
  if (!facts || !facts.actorId || !facts.scopeValid || request.pointId !== point.id || request.targetId !== point.targetId || !point.checkItems.includes(request.checkItem) || !point.safetyToolId || facts.toolId !== point.safetyToolId || (request.toolId !== undefined && request.toolId !== facts.toolId) || (point.safetyRegionId !== undefined && point.safetyRegionId !== facts.regionId)) return result('UNKNOWN');
  if (point.field === 'voltage-tool-condition') return facts.toolCondition ? result('VALID', facts.toolCondition) : result('UNKNOWN');
  if (point.field !== 'voltage-test-status' || !point.safetyRegionId || !facts.regionId) return result('UNKNOWN');
  if (facts.toolCondition === 'FAULTED' || facts.status === 'FAILED') return result('FAILED');
  if (facts.toolCondition !== 'SERVICEABLE') return result('UNKNOWN');
  if (facts.status === 'STALE') return result('STALE');
  if (facts.validVoltageEvidence === true) return result('VALID', 'DEAD_VERIFIED');
  if (facts.status === 'LIVE' && facts.indication === 'LIVE') return result('VALID', 'LIVE');
  return result('UNKNOWN');
}
