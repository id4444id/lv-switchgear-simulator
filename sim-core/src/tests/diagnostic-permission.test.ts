import { safetyFixture } from './fixtures/fivePrevention';
import { queryDiagnosticPermission } from '../engine/DiagnosticPermissionEngine';
function fixture() {
  const f = safetyFixture(), device = f.definition.devices[0];
  f.scope.permitMode = 'STRICT'; f.scope.ticketId = 'maintenance-ticket';
  f.definition.tickets.push({ id: 'maintenance-ticket', version: '1', validForMs: 1000, basis: f.definition.regions[0].basis, steps: [{ id: 'repair', deviceId: device.id, allowedActions: ['MAINTENANCE_ACTION'], allowedOperators: ['TRAINEE'], regionIds: device.regionIds }] });
  f.safety.verifications.v = { id: 'v', actorId: f.context.actorId, deviceId: device.id, configDigest: f.context.configDigest, verifiedAt: 0 };
  f.safety.permits.p = { id: 'p', ticketId: 'maintenance-ticket', ticketVersion: '1', stepId: 'repair', actorId: f.context.actorId, operator: 'TRAINEE', deviceId: device.id, allowedActions: ['MAINTENANCE_ACTION'], issuedAt: 0, expiresAt: 1000, dependencyRevisions: Object.fromEntries(device.regionIds.map(id => [id, 0])), configDigest: f.context.configDigest };
  const query = () => queryDiagnosticPermission({ ...f, targetId: device.mainSwitchId });
  return { ...f, device, query };
}
test('explicit scoped maintenance permit accepted without mutating facts', () => {
  const f = fixture(), before = JSON.stringify(f.state);
  expect(f.query()).toMatchObject({ role: 'LEARNER', permit: true, permitId: 'p', handoffRecorded: false, serviceRestored: false });
  expect(JSON.stringify(f.state)).toBe(before);
});
test.each(['revoked', 'expired', 'consumed', 'actor', 'config', 'device', 'dependency', 'future', 'breaker-only', 'ticket-action'])('%s cannot authorize maintenance', reason => {
  const f = fixture(), p = f.safety.permits.p;
  if (reason === 'revoked') p.invalidatedReason = 'REVOKED';
  if (reason === 'expired') p.expiresAt = f.context.simNow;
  if (reason === 'consumed') p.consumedByCommandId = 'old';
  if (reason === 'actor') p.actorId = 'other';
  if (reason === 'config') p.configDigest = 'other';
  if (reason === 'device') p.deviceId = 'other';
  if (reason === 'dependency') f.safety.regions[f.device.regionIds[0]].revision++;
  if (reason === 'future') p.issuedAt = f.context.simNow + 1;
  if (reason === 'breaker-only') p.allowedActions = ['BREAKER_OPEN'];
  if (reason === 'ticket-action') f.definition.tickets.find(t => t.id === 'maintenance-ticket')!.steps[0].allowedActions = ['BREAKER_OPEN'];
  expect(f.query().permit).toBe(false);
});
test('unknown device and missing evidence deny isolation/access', () => {
  const f = fixture();
  expect(queryDiagnosticPermission({ ...f, targetId: 'unmapped-lv-breaker' })).toMatchObject({ permit: false, isolated: false, access: false });
  expect(f.query()).toMatchObject({ isolated: false, access: false });
  Object.values(f.safety.isolationDevices).forEach(fact => { fact.position = 'CLOSED'; fact.auxiliaryPosition = 'CLOSED'; });
  expect(f.query()).toMatchObject({ isolated: false, access: false });
});
test('isolated grounded virtual work compartment allows maintenance access; incoming supply stays outside work boundary', () => {
  const f = fixture(), compartment = f.definition.compartments.find(c => c.deviceId === f.device.id)!;
  f.state.breakers[f.device.mainSwitchId].contact = 'OPEN';
  const fact = f.safety.compartments[compartment.id]; fact.door = 'OPEN'; fact.locked = false; fact.occupantIds = [f.context.actorId];
  for (const id of f.device.earthingDeviceIds) { f.safety.earthingDevices[id].position = 'CLOSED'; f.safety.earthingDevices[id].auxiliaryPosition = 'CLOSED'; }
  for (const regionId of compartment.accessibleRegionIds) {
    const points = f.definition.voltageTestPoints.filter(p => p.regionId === regionId), tool = f.definition.voltageTools[0];
    f.safety.voltageTests[regionId] = { id: regionId, toolId: tool.id, actorId: f.context.actorId, regionId, phaseResults: {L1:'DEAD',L2:'DEAD',L3:'DEAD'}, pointResults: Object.fromEntries(points.map(p => [p.id, Object.fromEntries(p.phases.map(phase => [phase,'DEAD']))])), pointIds: points.map(p => p.id), startedAt: 0, completedAt: 1, expiresAt: 1000, configDigest: f.context.configDigest, regionRevision: 0, toolRevision: 0, inspectionSequence: 1, preCheck: 'PASSED', postCheck: 'PASSED', status: 'VALID' };
  }
  expect(f.query()).toMatchObject({permit:true,isolated:true,access:true});
  const evidence = Object.values(f.safety.voltageTests)[0];
  evidence.expiresAt = f.context.simNow;
  expect(f.query()).toMatchObject({isolated:false,access:false});
  evidence.expiresAt = 1000;
  evidence.actorId = 'someone-else';
  expect(f.query()).toMatchObject({isolated:false,access:false});
  evidence.actorId = f.context.actorId;
  f.state.breakers[f.device.mainSwitchId].contact = 'CLOSED';
  f.safety.isolationDevices[f.device.isolationDeviceIds[0]].position = 'CLOSED';
  f.safety.isolationDevices[f.device.isolationDeviceIds[0]].auxiliaryPosition = 'CLOSED';
  expect(f.query()).toMatchObject({isolated:false,access:false});
});
