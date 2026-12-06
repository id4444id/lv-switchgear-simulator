import type { SessionInput } from './events';

/** Stable course ids and declarative state conditions, independent of UI array positions. */
export interface EvidenceDependency {
  target: 'device' | 'node' | 'sources' | 'generator';
  id?: string;
  fields: string[];
}
export interface DiagnosticCourseExpectation {
  observationCount?: number;
  diagnosisCount?: number;
  maintenanceDiagnosisId?: string;
  supportedDiagnosis?: boolean;
  maintenanceCompleted?: boolean;
  verified?: boolean;
  validEvidenceCount?: number;
  endpoint?: 'DEVICE_READY' | 'SERVICE_RESTORED' | 'SAFE_HANDOFF' | 'SAFE_STOP' | 'NORMAL_OBSERVED';
}
export type CourseCondition =
  | {target:'case';id:string;expect:Record<string,unknown>}
  | {target:'teaching';id:string;expect:Record<string,unknown>}
  | { target: 'diagnostic'; id: string; expect: DiagnosticCourseExpectation }
  | { target: 'safety'; kind: SafetyConditionKind; id: string; expect: Record<string, unknown> }
  | { target: 'device' | 'node' | 'key' | 'service' | 'cabinet'; id: string; expect: Record<string, unknown> }
  | { target: 'sources' | 'generator'; expect: Record<string, unknown> }
  | { target: 'check'; id: string };
export type SafetyConditionKind = 'isolation' | 'earthing' | 'portableEarth' | 'compartment' | 'key' | 'tool' | 'voltageTest' | 'verification' | 'permit' | 'region';
export interface CourseInstruction {
  id: string;
  input?: SessionInput;
  /** An input is submitted once; an asynchronous condition is then awaited on simulation time. */
  until: CourseCondition[];
}
export interface CourseStep {
  id: string;
  title: string;
  hint: string;
  deviceId?: string;
  actionHint?: string;
  requiresStepIds: string[];
  instructions: CourseInstruction[];
  /** Explicit safe-state alternative paths, e.g. equivalent cabinet and direct controls. */
  equivalentCompletion?: CourseCondition[][];
  source: { kind: 'teaching' | 'document'; reference: string; note: string };
}
export interface CourseDefinition { version: 1; id: string; steps: CourseStep[] }
export interface CourseRunnerState {
  version: 1;
  courseId: string;
  stepId: string | null;
  instructionIndex: number;
  submitted: boolean;
  completedStepIds: string[];
  playing: boolean;
  delayMs: number;
  remainingDelayMs: number;
  stopAfterStepId?: string;
  failure?: string;
}
export interface CourseView {
  stepId: string | null;
  stepIndex: number;
  totalSteps: number;
  completedStepIds: string[];
  executableStepIds: string[];
  complete: boolean;
  playing: boolean;
  waitingReason?: string;
  failure?: string;
  hint?: string;
  deviceId?: string;
  actionHint?: string;
  /** Hint-only current sub-instruction; omitted from examination views. */
  instructionId?: string;
  instructionKind?: SessionInput['kind'];
  awaitingCondition?: boolean;
  policy: { automatic: boolean; hints: boolean; undo: boolean; teachingInjection: boolean };
}
