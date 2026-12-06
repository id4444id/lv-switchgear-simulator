/** 五防领域契约。新增高压设备只用于明确标识的虚拟教学，不推定MT32具有接地/隔室能力。 */
import type { ActionSource, OperatorType } from './index';
export type FivePreventionId = 'FP1' | 'FP2' | 'FP3' | 'FP4' | 'FP5';
export type SafetyConclusion = 'ALLOW' | 'BLOCK' | 'UNKNOWN' | 'NOT_APPLICABLE';
export type VoltageCondition = 'LIVE' | 'DEAD' | 'UNKNOWN';
export type ElectricalPhase = 'L1' | 'L2' | 'L3' | 'N';
export type IsolationPosition = 'OPEN' | 'CLOSED' | 'INTERMEDIATE' | 'MOVING' | 'UNKNOWN';
export type EarthingPosition = 'OPEN' | 'CLOSED' | 'MOVING' | 'UNKNOWN';
export type SafetyPermitMode = 'FREE' | 'TICKET_PRACTICE' | 'STRICT';
export interface SafetyBasis {
  source: 'document' | 'photo' | 'teaching' | 'unknown';
  referenceId: string;
  documentId?: string;
  evidenceRuleId?: string;
  statement: string;
  page?: string;
  applicability?: string;
  verified: boolean;
}
export interface VoltageDomainDefinition { id: string; label: string; kind: 'LV' | 'HV' | 'VIRTUAL'; nominalKv?: number; basis: SafetyBasis }
export interface SafetyTerminalDefinition {
  id: string;
  regionId: string;
  voltageDomainId: string;
  phase: ElectricalPhase;
  /** 缺映射意味着未知边界，绝不解释为无电。 */
  nodeId?: string;
}
export interface SafetyRegionDefinition {
  id: string;
  label: string;
  voltageDomainId: string;
  terminalIds: string[];
  isolationDeviceIds: string[];
  /** 必须计入证据失效的其他开关/联络标识。 */
  dependencyDeviceIds?: string[];
  basis: SafetyBasis;
}
export interface SafetyBoundaryControl {
  kind: 'breaker' | 'switch_fixed_rotary' | 'ats' | 'safety_isolation';
  id: string;
  channel?: 'NORMAL_CONTACT' | 'EMERG_CONTACT' | 'OUTPUT_ISOLATOR';
}
export interface SafetyVirtualNodeDefinition { id: string; label: string; voltageDomainId: string; basis: SafetyBasis }
export interface SafetyCouplingEdge {
  id: string;
  fromTerminalId: string;
  toTerminalId: string;
  kind: 'CABLE' | 'BUS' | 'TRANSFORMER' | 'UNKNOWN';
  direction: 'BIDIRECTIONAL' | 'FORWARD';
  control?: SafetyBoundaryControl;
  basis: SafetyBasis;
}
export interface SafetyDeviceProfile {
  id: string;
  kind: 'VIRTUAL_TRUCK' | 'VIRTUAL_FIXED' | 'VIRTUAL_RING';
  label: string;
  virtual: true;
  capabilities: {
    rackable: boolean;
    mainCanBreakLoad: boolean;
    isolationCanBreakLoad: boolean;
    earthingSwitch: boolean;
    portableEarth: boolean;
    compartmentAccess: boolean;
    keyExchange: boolean;
    closeAtTest: boolean;
    secondaryRequiredAtTest: boolean;
    shutter?: boolean;
  };
  basis: SafetyBasis;
}
export interface SafetyDeviceDefinition {
  id: string;
  label: string;
  profileId: string;
  /** 复用旧电气图的主开关事实；隔离/接地事实独立存于safety域。 */
  mainSwitchId: string;
  mainSwitchKind: 'breaker' | 'switch_fixed_rotary';
  /** 明确归属的母联/旁路/ATS等控制，严格票据不得靠未识别目标自动豁免。 */
  relatedControlIds?: string[];
  regionIds: string[];
  isolationDeviceIds: string[];
  earthingDeviceIds: string[];
  compartmentIds: string[];
}
export interface IsolationDeviceDefinition {
  id: string;
  deviceId: string;
  kind: 'DISCONNECTOR' | 'LOAD_BREAK_SWITCH' | 'TRUCK_CONTACT';
  regionIds: string[];
  associatedMainSwitchId: string;
  /** 基础拓扑edge.control使用kind=safety_isolation并引用此id。 */
  canBreakLoad: boolean;
  requiredKeyIds?: string[];
  basis: SafetyBasis;
}
export interface EarthingDeviceDefinition {
  id: string;
  deviceId: string;
  regionIds: string[];
  earthingPointIds: string[];
  requiredIsolationDeviceIds: string[];
  requiresVoltageTest: boolean;
  motionMs: number;
  handleRequired?: boolean;
  basis: SafetyBasis;
}
export interface EarthingPointDefinition { id: string; regionId: string; voltageDomainId: string; phases: ElectricalPhase[]; basis: SafetyBasis }
export interface VoltageTestPointDefinition {
  id: string;
  regionId: string;
  voltageDomainId: string;
  terminalIds: string[];
  phases: ElectricalPhase[];
  defaultObservation: 'UNKNOWN';
  basis: SafetyBasis;
}
export interface VoltageToolDefinition {
  id: string;
  label: string;
  voltageDomainIds: string[];
  requiredPhases: ElectricalPhase[];
  requiresPreCheck: boolean;
  requiresPostCheck: boolean;
  testDurationMs: number;
  evidenceValidityMs: number;
  basis: SafetyBasis;
}
export interface PortableEarthDefinition {
  id: string;
  label: string;
  voltageDomainIds: string[];
  phases: ElectricalPhase[];
  earthingPointIds: string[];
  groundFirst: boolean;
  conductorsFirstOnRemoval: boolean;
  requiresVoltageTest: boolean;
  basis: SafetyBasis;
}
export interface CompartmentDefinition {
  id: string;
  deviceId: string;
  label: string;
  accessibleRegionIds: string[];
  doorId: string;
  requiresIsolationDeviceIds: string[];
  requiresEarthing: boolean;
  requiresVoltageTest: boolean;
  requiredKeyIds?: string[];
  shutterRequired?: boolean;
  motionMs: number;
  basis: SafetyBasis;
}
export interface SafetyDoorDefinition { id: string; compartmentId: string; basis: SafetyBasis }
export interface SafetyKeyDefinition {
  id: string;
  initialLocation: string;
  lockIds: string[];
  releaseDependencies: Array<{ targetId: string; field: string; equals: string | boolean }>;
  basis: SafetyBasis;
}
export interface KeyExchangeDefinition { id: string; keyIds: string[]; requiredKeyIds: string[]; releasedKeyIds: string[]; basis: SafetyBasis }
export interface SafetyRuleDefinition {
  id: string;
  prevention: FivePreventionId;
  deviceIds: string[];
  regionIds: string[];
  requiresRuleIds: string[];
  conditions: Array<{ targetId: string; field: string; equals: string | boolean }>;
  basis: SafetyBasis;
}
export interface OperationTicketDefinition {
  id: string;
  version: string;
  validForMs: number;
  steps: Array<{ id: string; label?: string; deviceId: string; targetObjectId?: string; allowedActions: string[]; allowedOperators: OperatorType[]; regionIds: string[] }>;
  basis: SafetyBasis;
}
export interface IsolationDeviceState { id: string; position: IsolationPosition; auxiliaryPosition: IsolationPosition; jammed: boolean; revision: number }
export interface EarthingDeviceState { id: string; position: EarthingPosition; auxiliaryPosition: EarthingPosition; jammed?: boolean; motion?: 'OPENING' | 'CLOSING'; handle?: 'STOWED' | 'INSERTED' | 'TURNING' | 'UNKNOWN'; handleOwnerId?: string | null; revision: number }
export type ConductorConnection = { state: 'DISCONNECTED' } | { state: 'UNKNOWN' } | { state: 'CONNECTED'; earthingPointId: string; regionId: string };
export interface PortableEarthState {
  id: string;
  groundEnd: 'CONNECTED' | 'DISCONNECTED' | 'UNKNOWN';
  groundPointId?: string;
  conductors: Partial<Record<ElectricalPhase, ConductorConnection>>;
  ownerId: string | null;
  workId: string | null;
  revision: number;
}
export interface CompartmentState { id: string; door: 'OPEN' | 'CLOSED' | 'MOVING' | 'UNKNOWN'; doorObservation?: 'OPEN' | 'CLOSED' | 'MOVING' | 'UNKNOWN'; locked: boolean | 'UNKNOWN'; occupantIds: string[]; shutter?: 'OPEN' | 'CLOSED' | 'MOVING' | 'UNKNOWN'; revision: number }
export interface SafetyKeyState { id: string; location: string; position: 'LOCKED' | 'RELEASED' | 'UNKNOWN'; lost: boolean; revision: number }
export interface VoltageToolState {
  /** Read-only runtime view projection; never an authorization or persisted certificate. */
  presentationStatus?: 'UNSELECTED' | 'SELECTED' | 'TESTING' | 'CANCELLED' | 'FAULTED' | 'COMPLETE';
  retiredAt?: number;
  replacedByToolId?: string;
  id: string;
  condition: 'SERVICEABLE' | 'FAULTED' | 'UNKNOWN';
  ownerId: string | null;
  regionId: string | null;
  preCheck: 'PASSED' | 'FAILED' | 'NOT_DONE';
  postCheck: 'PASSED' | 'FAILED' | 'NOT_DONE';
  revision: number;
  /** 工具物理健康版本与检测会话序号分开，跨区域使用不会抹去旧合格证据。 */
  conditionRevision?: number;
  inspectionSequence?: number;
}
export interface VoltageObservation {
  id: string; pointId: string; regionId: string; phase: ElectricalPhase;
  indication: VoltageCondition; observedAt: number; sensorId: string; sensorRevision: number;
}
export interface VoltageTestRecord {
  id: string; toolId: string; actorId: string; regionId: string;
  phaseResults: Partial<Record<ElectricalPhase, VoltageCondition>>;
  pointResults: Record<string, Partial<Record<ElectricalPhase, VoltageCondition>>>;
  pointIds: string[];
  startedAt: number; completedAt?: number; expiresAt?: number; cancelledAt?: number;
  configDigest: string; regionRevision: number; toolRevision: number;
  inspectionSequence: number;
  preCheck: 'PASSED' | 'FAILED' | 'NOT_DONE'; postCheck: 'PASSED' | 'FAILED' | 'NOT_DONE';
  status: 'IN_PROGRESS' | 'VALID' | 'LIVE' | 'UNKNOWN' | 'FAILED' | 'STALE';
  inputEventId?: string;
}
export interface DeviceVerification { id: string; actorId: string; deviceId: string; verifiedAt: number; configDigest: string; invalidatedAt?: number }
export interface OperationPermit {
  id: string; ticketId: string; ticketVersion: string; stepId: string; actorId: string; operator: OperatorType;
  deviceId: string; allowedActions: string[]; issuedAt: number; expiresAt: number;
  targetObjectId?: string;
  dependencyRevisions: Record<string, number>; configDigest: string;
  consumedByCommandId?: string; invalidatedReason?: string;
  inputEventId?: string;
}
export type SafetyFaultKind = 'POSITION_MISMATCH' | 'INDICATOR_FAILURE' | 'VOLTAGE_TOOL_FAILURE' | 'LOCK_JAM';
export interface SafetyFaultState {
  id: string; targetId: string; kind: SafetyFaultKind;
  active: boolean; revision: number;
}
export interface SafetySourcePath { sourceId: string; sourceNodeId: string; certainty: 'CONFIRMED' | 'POSSIBLE'; nodeIds: string[]; edgeIds: string[] }
export interface SafetyRegionView {
  regionId: string;
  voltage: VoltageCondition;
  terminalVoltages: Record<string, VoltageCondition>;
  reachableSources: SafetySourcePath[];
  uncertainBoundaries: string[];
  dependencyDeviceIds: string[];
  groundedBy: string[];
  unknownGroundingIds: string[];
  dependencySourceIds?: string[];
  dangerousOverlap: boolean;
}
export interface SafetyTopologyView { regions: Record<string, SafetyRegionView>; configVersion: string; model: 'TEACHING_REACHABILITY'; limitations: string[] }
export interface SafetyIncident {
  id: string; kind: 'LIVE_GROUND' | 'LIVE_ACCESS' | 'UNKNOWN_BOUNDARY' | 'SOURCE_PARALLEL';
  inputEventId: string; regionId: string; sourcePaths: SafetySourcePath[]; relatedIds: string[];
  attribution: 'USER_ACTION' | 'EXTERNAL_SUPPLY' | 'DEVICE_FAULT';
  detectedAt: number; status: 'ACTIVE' | 'RESOLVED'; resolvedAt?: number;
}
export interface SafetyPendingTask {
  id: string; kind: 'VOLTAGE_TEST' | 'EARTHING_MOTION' | 'DOOR_MOTION'; targetId: string; remainingMs: number; causeId: string;
  action: Extract<SafetyAction, { type: 'VOLTAGE_TEST' }> | Extract<SafetyAction, { earthingDeviceId: string }> | Extract<SafetyAction, { compartmentId: string }>;
  actorId: string; operator: OperatorType;
  dependencyRevisions: Record<string, number>;
  toolRevision?: number;
  inspectionSequence?: number;
}
/** 初态仅描述明确的机构/工具事实；观察、验电、授权不会由缺字段自动合格。 */
export interface SafetyInitialState {
  isolationDevices: Record<string, IsolationDeviceState>;
  earthingDevices: Record<string, EarthingDeviceState>;
  portableEarths: Record<string, PortableEarthState>;
  compartments: Record<string, CompartmentState>;
  keys: Record<string, SafetyKeyState>;
  voltageTools: Record<string, VoltageToolState>;
}
export interface EnabledSafetyState extends SafetyInitialState {
  enabled: true; definitionVersion: string; configDigest: string;
  regions: Record<string, { revision: number }>;
  observations: Record<string, VoltageObservation>;
  voltageTests: Record<string, VoltageTestRecord>;
  verifications: Record<string, DeviceVerification>;
  permits: Record<string, OperationPermit>;
  faults: Record<string, SafetyFaultState>;
  incidents: SafetyIncident[];
  pendingTasks: SafetyPendingTask[];
}
export type FivePreventionState = { enabled: false } | EnabledSafetyState;
export type ScenarioFivePrevention = { enabled: false } | {
  enabled: true; deviceIds: string[]; regionIds: string[]; permitMode: SafetyPermitMode; ticketId?: string;
  initialState: SafetyInitialState;
  initialFaults?: Array<{id:string;targetId:string;kind:SafetyFaultKind}>;
};
export interface FivePreventionConfig {
  version: string;
  voltageDomains: VoltageDomainDefinition[];
  virtualNodes?: SafetyVirtualNodeDefinition[];
  terminals: SafetyTerminalDefinition[];
  regions: SafetyRegionDefinition[];
  profiles: SafetyDeviceProfile[];
  devices: SafetyDeviceDefinition[];
  isolationDevices: IsolationDeviceDefinition[];
  earthingDevices: EarthingDeviceDefinition[];
  earthingPoints: EarthingPointDefinition[];
  voltageTestPoints: VoltageTestPointDefinition[];
  voltageTools: VoltageToolDefinition[];
  portableEarths: PortableEarthDefinition[];
  compartments: CompartmentDefinition[];
  doors: SafetyDoorDefinition[];
  keys: SafetyKeyDefinition[];
  keyExchanges: KeyExchangeDefinition[];
  rules: SafetyRuleDefinition[];
  tickets: OperationTicketDefinition[];
  couplingEdges: SafetyCouplingEdge[];
  /** 仅启用五防包的教学能力策略；不改变旧课程电源规则。 */
  parallelPolicy?: { default: 'DENY'; allowedSourceCombinations?: string[][]; basis?: SafetyBasis };
  sourceConflictRules?: Array<{ id: string; sources: string[]; basis: SafetyBasis }>;
}
export interface SafetyDiagnostic {
  ruleId: string; prevention: FivePreventionId; conclusion: SafetyConclusion; reasonCode: string; message: string;
  deviceIds: string[]; regionIds: string[];
  evidenceStatus?: 'VALID' | 'MISSING' | 'STALE' | 'UNKNOWN';
  paths?: SafetySourcePath[];
  basis: SafetyBasis;
}
export interface FivePreventionEvaluation { conclusion: SafetyConclusion; primary?: SafetyDiagnostic; diagnostics: SafetyDiagnostic[]; physicalHazards?: SafetyDiagnostic[] }
export interface SafetyEvaluationContext {
  simNow: number; operator: OperatorType; actorId: string; mode: 'demo' | 'practice' | 'exam';
  configDigest: string; inputKind: 'CONTROLLABLE_COMMAND' | 'EXTERNAL_FACT' | 'PROTECTION' | 'DEVICE_FAULT';
  inputEventId?: string;
}
export interface SafetyActionEnvelope { timestamp?: number; commandId?: string; source?: ActionSource }
export interface SafetyRuntimeView {
  enabled: boolean;
  deviceIds: string[];
  regionIds: string[];
  state: FivePreventionState;
  topology?: SafetyTopologyView;
}
export interface SafetyActionOption { id: string; label: string; action: SafetyAction; available: boolean; result: import('./index').ActionResult }
export interface SafetyActionPreview { result: import('./index').ActionResult; actual?: SafetyTopologyView; candidate?: SafetyTopologyView; unavailableReason?: string }
export type SafetyAction = SafetyActionEnvelope & (
  | { type: 'SAFETY_FAULT_INJECT'; faultId: string; targetId: string; faultKind: SafetyFaultKind }
  | { type: 'SAFETY_FAULT_CLEAR'; faultId: string }
  | { type: 'ISOLATION_OPEN' | 'ISOLATION_CLOSE'; isolationDeviceId: string }
  | { type: 'EARTHING_OPEN' | 'EARTHING_CLOSE'; earthingDeviceId: string }
  | { type: 'EARTHING_HANDLE_INSERT' | 'EARTHING_HANDLE_REMOVE' | 'EARTHING_ABORT'; earthingDeviceId: string }
  | { type: 'PORTABLE_EARTH_GROUND_CONNECT'; kitId: string; earthingPointId: string; workId: string }
  | { type: 'PORTABLE_EARTH_GROUND_DISCONNECT'; kitId: string }
  | { type: 'PORTABLE_EARTH_PHASE_CONNECT'; kitId: string; earthingPointId: string; phase: ElectricalPhase; workId: string }
  | { type: 'PORTABLE_EARTH_PHASE_DISCONNECT'; kitId: string; phase: ElectricalPhase }
  | { type: 'VOLTAGE_TOOL_PRECHECK' | 'VOLTAGE_TOOL_POSTCHECK'; toolId: string; regionId: string }
  | { type: 'VOLTAGE_TEST'; toolId: string; pointId: string; phase: ElectricalPhase }
  | { type: 'VOLTAGE_TOOL_CANCEL'; toolId: string }
  | { type: 'VOLTAGE_TOOL_REPLACE'; toolId: string; replacementToolId: string; regionId: string }
  | { type: 'VERIFY_DEVICE'; deviceId: string }
  | { type: 'AUTHORIZE_OPERATION'; permitId: string; ticketId: string; stepId: string; deviceId: string }
  | { type: 'COMPARTMENT_UNLOCK' | 'COMPARTMENT_OPEN' | 'COMPARTMENT_CLOSE' | 'COMPARTMENT_LOCK' | 'COMPARTMENT_ENTER' | 'COMPARTMENT_EXIT'; compartmentId: string }
  | { type: 'SAFETY_KEY_INSERT' | 'SAFETY_KEY_REMOVE'; keyId: string; lockId: string }
  | { type: 'SAFETY_KEY_TURN'; keyId: string; lockId: string; target: 'LOCKED' | 'RELEASED' }
  | { type: 'KEY_EXCHANGE'; exchangeId: string }
);
