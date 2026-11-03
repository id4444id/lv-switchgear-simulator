/**
 * Custom hooks for frontend
 */

export { useRackingAnimation } from './useRackingAnimation';
export type { RackingPhase, RackingState, UseRackingAnimationReturn } from './useRackingAnimation';

// Action validation hooks
export { useBreakerValidator, useATSValidator } from './useActionValidator';

// Action orchestration
export { useActionOrchestrator } from './useActionOrchestrator';
export type { ActionValidation, UseActionOrchestratorReturn } from './useActionOrchestrator';
