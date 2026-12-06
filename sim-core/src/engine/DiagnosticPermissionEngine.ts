import type { FivePreventionConfig, GlobalState, SafetyEvaluationContext, ScenarioFivePrevention, TopologyConfig } from '../types';
import { SafetyTopology } from './SafetyTopology';
import { validVoltageEvidence } from './VoltageTestEngine';

export interface DiagnosticPermissionQuery {
  state: GlobalState;
  definition?: FivePreventionConfig;
  topology: TopologyConfig;
  scope?: ScenarioFivePrevention;
  context: SafetyEvaluationContext;
  targetId: string;
  componentId?: string;
}
export interface DiagnosticPermissionResult {
  role: string;
  permit: boolean;
  isolated: boolean;
  safeStop: boolean;
  access: boolean;
  handoffRecorded: boolean;
  serviceRestored: boolean;
  permitId?: string;
}
/** Derives maintenance gates from authoritative five-prevention facts only. Missing facts deny. */
export function queryDiagnosticPermission(query: DiagnosticPermissionQuery): DiagnosticPermissionResult {
  const { state, definition, topology, scope, context, targetId, componentId } = query;
  const result: DiagnosticPermissionResult = { role: (context.operator === 'TRAINEE' || (context.operator === 'SCRIPT' && context.mode === 'demo')) ? 'LEARNER' : 'UNAUTHORIZED', permit: false, isolated: false, safeStop: false, access: false, handoffRecorded: false, serviceRestored: false };
  const safety = state.safety;
  if (!definition || !scope?.enabled || !safety?.enabled || safety.configDigest !== context.configDigest || safety.definitionVersion !== definition.version || !Number.isFinite(context.simNow)) return result;
  const device = definition.devices.find(item => item.id === targetId || item.mainSwitchId === targetId);
  if (!device || !scope.deviceIds.includes(device.id) || !device.regionIds.length || !device.regionIds.every(id => scope.regionIds.includes(id) && !!safety.regions[id])) return result;
  const compartments = definition.compartments.filter(item => device.compartmentIds.includes(item.id) && item.deviceId === device.id);
  const workRegionIds = [...new Set(compartments.flatMap(item => item.accessibleRegionIds))];
  if (!workRegionIds.length || !workRegionIds.every(id => device.regionIds.includes(id) && scope.regionIds.includes(id))) return result;
  const regions = new SafetyTopology(topology, definition).project(state).regions;
  const main = device.mainSwitchKind === 'breaker' ? state.breakers[device.mainSwitchId] : state.switches[device.mainSwitchId];
  const isolationIds = [...new Set([...device.isolationDeviceIds, ...workRegionIds.flatMap(id => definition.regions.find(region => region.id === id)?.isolationDeviceIds ?? [])])];
  result.isolated = main?.contact === 'OPEN' && isolationIds.length > 0 && isolationIds.every(id => {
    const fact = safety.isolationDevices[id];
    return definition.isolationDevices.some(item => item.id === id && item.deviceId === device.id) && fact?.position === 'OPEN' && fact.auxiliaryPosition === 'OPEN' && !fact.jammed;
  }) && workRegionIds.every(id => regions[id]?.voltage === 'DEAD' && regions[id].uncertainBoundaries.length === 0 && validVoltageEvidence(definition, safety, id, context));
  result.access = result.isolated && compartments.length > 0 && compartments.every(item => {
    const fact = safety.compartments[item.id];
    return fact?.door === 'OPEN' && fact.locked === false && fact.occupantIds.includes(context.actorId)
      && (!item.shutterRequired || fact.shutter === 'CLOSED')
      && item.requiresIsolationDeviceIds.every(id => safety.isolationDevices[id]?.position === 'OPEN' && safety.isolationDevices[id]?.auxiliaryPosition === 'OPEN')
      && item.accessibleRegionIds.length > 0 && item.accessibleRegionIds.every(id => device.regionIds.includes(id) && regions[id]?.voltage === 'DEAD' && (!item.requiresEarthing || (regions[id].groundedBy.length > 0 && regions[id].unknownGroundingIds.length === 0)));
  });
  // A safe stop explicitly does not assert dead/isolated/grounded work conditions.
  // It keeps the enclosure inaccessible while a specialist accepts the unresolved case.
  const earthIds = definition.earthingDevices.filter(item=>item.regionIds.some(id=>workRegionIds.includes(id))).map(item=>item.id);
  result.safeStop = main?.contact === 'OPEN' && compartments.length > 0
    && compartments.every(item=>{const fact=safety.compartments[item.id];return fact?.door==='CLOSED' && fact.locked===true && fact.occupantIds.length===0;})
    && earthIds.every(id=>{const fact=safety.earthingDevices[id];return fact?.position==='OPEN' && fact.auxiliaryPosition==='OPEN' && fact.handle==='STOWED' && !fact.handleOwnerId && !fact.motion;})
    && Object.values(safety.portableEarths).every(item=>item.groundEnd==='DISCONNECTED' && Object.values(item.conductors).every(connection=>connection?.state==='DISCONNECTED') && !item.ownerId && !item.workId)
    && Object.values(safety.voltageTools).every(item=>!item.ownerId && !item.regionId)
    && safety.pendingTasks.length===0;
  const verified = Object.values(safety.verifications).some(item => item.actorId === context.actorId && item.deviceId === device.id && item.configDigest === context.configDigest && item.invalidatedAt === undefined && item.verifiedAt <= context.simNow);
  const ticket = scope.permitMode === 'FREE' ? undefined : definition.tickets.find(item => item.id === scope.ticketId);
  const permit = verified && ticket ? Object.values(safety.permits).find(item => {
    const step = ticket.steps.find(step => step.id === item.stepId);
    return item.ticketId === ticket.id && item.ticketVersion === ticket.version && step?.deviceId === device.id
      && step.allowedActions.includes('MAINTENANCE_ACTION') && step.allowedOperators.includes(context.operator)
      && workRegionIds.every(id => step.regionIds.includes(id) && id in item.dependencyRevisions)
      && item.actorId === context.actorId && item.operator === context.operator && item.deviceId === device.id
      && item.allowedActions.includes('MAINTENANCE_ACTION') && item.configDigest === context.configDigest
      && item.issuedAt <= context.simNow && item.expiresAt > context.simNow && !item.consumedByCommandId && !item.invalidatedReason
      && (!step.targetObjectId || step.targetObjectId === targetId || step.targetObjectId === componentId)
      && item.targetObjectId === step.targetObjectId
      && Object.entries(item.dependencyRevisions).every(([id, revision]) => safety.regions[id]?.revision === revision);
  }) : undefined;
  if (permit) { result.permit = true; result.permitId = permit.id; }
  // Handoff and restored service need their own authoritative workflow records; isolation is neither.
  return result;
}
