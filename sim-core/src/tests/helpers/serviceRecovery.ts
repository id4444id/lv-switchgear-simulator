import { ScenarioRunner } from '../../engine/ScenarioRunner';

/** Perform the same explicit business recovery inputs as the course, on simulation time. */
export function recoverServices(runner: ScenarioRunner): void {
  const services = runner.services;
  if (!services) throw new Error('Acceptance flow requires the real service map');
  expect(services.getViews()).toHaveLength(4);
  for (const service of services.getViews()) {
    if (service.canConfirm) expect(runner.dispatchInput({ kind: 'SERVICE_CONFIRM', serviceId: service.branchId }).success).toBe(true);
    if (services.getViews().find(view => view.branchId === service.branchId)?.canRestart) {
      expect(runner.dispatchInput({ kind: 'SERVICE_RESTART', serviceId: service.branchId }).success).toBe(true);
    }
  }
  // Includes IT automatic delay, pump restart delay and elevator confirmation/restart delay.
  expect(runner.dispatchInput({ kind: 'ADVANCE_TIME', durationMs: 2000 }).success).toBe(true);
  expect(services.getViews().every(service => service.status === 'AVAILABLE')).toBe(true);
}
