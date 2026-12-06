/**
 * Core type definitions for LV Switchgear Simulation
 */
export * from './events';
export type * from './CourseStep';
export type * from './FivePrevention';

// ============ Source Types ============
/** Stable legacy names remain available; actual source identities come from topology.sources. */
export const SourceType = {
  T1: 'T1', T2: 'T2', T3: 'T3', T4: 'T4', GEN: 'GEN',
  ATS_NORMAL: 'ATS_NORMAL', ATS_EMERG: 'ATS_EMERG', NONE: 'NONE'
} as const;
export type SourceType = string;

// ============ Device State Types ============
export type ContactState = 'OPEN' | 'CLOSED';
export type PositionState = 'DISCONNECTED' | 'TEST' | 'CONNECTED';
export type LOTOState = 'ON' | 'OFF';
export type ATSMode = 'AUTO' | 'MANUAL';
export type ATSSelectedSource = 'NONE' | 'NORMAL' | 'EMERGENCY';
export type BypassHandle = 'AUTO' | 'BYPASS' | 'ISOLATE';

// ============ Node State ============
export interface NodeState {
  id: string;
  energized: boolean;
  source: SourceType;
  conflict: boolean;
  voltage?: number;
  activePath?: string[];
}

// ============ Breaker State ============
// 位置触点 (CE/CT/CD) - 抽出式断路器位置指示
export interface PositionContacts {
  CE: boolean;  // Connected
  CT: boolean;  // Test
  CD: boolean;  // Disconnected
}

// 接入状态 - 一次/二次回路
export interface EngagementState {
  primary_clusters: 'ENGAGED' | 'DISENGAGED';   // 一次主回路
  secondary_control: 'ENGAGED' | 'DISENGAGED';  // 二次控制回路
}

// 储能状态
export type SpringEnergy = 'CHARGED' | 'DISCHARGED';

// 脱扣状态
export type TripState = 'NOT_TRIPPED' | 'TRIPPED';

export interface BreakerState {
  control_mode?: 'LOCAL' | 'REMOTE';
  id: string;
  contact: ContactState;
  pos: PositionState;
  tag_LOTO?: LOTOState;
  keySlot?: string | null;
  charged?: boolean;  // 兼容别名：权威字段为 spring_energy，仅在加载边界转换（I2-01a）
  /** 保护指示（I2-02c）：与机械脱扣分离，RESET_PROTECTION 复位 */
  protection_indication?: 'NORMAL' | 'TRIPPED';

  // MT32 真实建模扩展
  position_contacts?: PositionContacts;
  engagement?: EngagementState;
  spring_energy?: SpringEnergy;
  trip_state?: TripState;
}

// ============ Fixed Rotary Switch State ============
export interface FixedRotaryState {
  id: string;
  contact: ContactState;
}

// ============ ATS State ============
export interface ATSContacts {
  NORMAL_CONTACT: ContactState;
  EMERG_CONTACT: ContactState;
  OUTPUT_ISOLATOR: ContactState;
}

export interface ATSState {
  transferPhase?: import('../models/ATS_ASCO_BYPASS').ATSTransferPhase;
  id: string;
  mode: ATSMode;
  selectedSource: ATSSelectedSource;
  bypassHandle: BypassHandle;
  contacts: ATSContacts;
}

// ============ Key State ============
export interface KeyState {
  keyId: string;
  location: string; // device ID or 'OPERATOR'
  linkedDevices: string[];
}

// ============ Circuit State ============
export type LoadTier = 'L0' | 'L1' | 'L2';

export interface CircuitState {
  loadId?: string; origin?: 'document' | 'teaching';
  panelId: string;
  circuitId: string;
  name: string;
  tier: LoadTier;
  energized: boolean;
  tags: string[];
  uncertain?: boolean;
}

// ============ Generator State ============
export type GeneratorPhase = 'STOPPED' | 'STARTING' | 'RUNNING_NOT_READY' | 'READY' | 'FAILED';
export interface GeneratorState {
  phase?: GeneratorPhase; failureReason?: string;
  running: boolean;
  ready: boolean;
}

// ============ Sources State ============
export interface SourcesState {
  [field: string]: boolean | GeneratorState;
  utilityA_ok: boolean;
  utilityB_ok: boolean;
  gen: GeneratorState;
}

// ============ Global State ============
/** 作业挂牌记录（I4-03）：牌与作业/责任角色关联，解除需作业匹配 */
export interface LotoRecord {
  workId: string;
  ownerRole: string;
  reason?: string;
  createdAt: number;
}

export interface GlobalState {
  /** 缺省仅兼容旧课；启用五防时必须是完整enabled域。 */
  safety?: import('./FivePrevention').FivePreventionState;
  nodes: Record<string, NodeState>;
  breakers: Record<string, BreakerState>;
  switches: Record<string, FixedRotaryState>;
  ats: Record<string, ATSState>;
  keys: Record<string, KeyState>;
  sources: SourcesState;
  gen: GeneratorState;
  /** 挂牌归属：设备 ID → 作业记录（缺省无牌） */
  lotoRecords?: Record<string, LotoRecord>;
  cabinets?: Record<string, import('../models/CabinetMechanism').CabinetState>;
  timestamp: number;
}

// ============ Action Types ============
export type ActionType =
  | 'CABINET_CONTROL'
  | 'RESTORE_DISPLAY_SUPPLY'
  | 'SET_CONTROL_MODE'
  | 'BREAKER_OPEN'
  | 'BREAKER_CLOSE'
  | 'BREAKER_RACK_IN'
  | 'BREAKER_RACK_OUT'
  | 'BREAKER_CHARGE'
  | 'BREAKER_TRIP'     // 脱扣 (保护动作)
  | 'BREAKER_RESET'    // 复位
  | 'SWITCH_OPEN'
  | 'SWITCH_CLOSE'
  | 'LOTO_ATTACH'
  | 'LOTO_REMOVE'
  | 'ATS_SET_SOURCE'
  | 'ATS_CLOSE_OUTPUT'
  | 'ATS_OPEN_OUTPUT'
  | 'ATS_SET_MODE'
  | 'ATS_INTERNAL_COMMIT'
  | 'KEY_REMOVE'
  | 'KEY_INSERT'
  | 'SOURCE_CHANGE'
  | 'RACK_IN'  // Alias
  | 'RACK_OUT' // Alias
  | 'CLOSE'    // Alias
  | 'OPEN'     // Alias
  | 'RESET_TRIP' // Alias
  | 'CHARGE'     // Alias
  | 'RESET_PROTECTION'
  | import('./FivePrevention').SafetyAction['type'];

export interface BaseAction {
  type: ActionType;
  timestamp?: number;
  /** 命令 ID（I2-05c）：同一 ID 不重复生效 */
  commandId?: string;
  /** 动作来源（I2-04a）：缺省 MANUAL；保护动作必须显式声明 PROTECTION */
  source?: ActionSource;
}

export interface BreakerAction extends BaseAction {
  type: 'BREAKER_OPEN' | 'BREAKER_CLOSE' | 'BREAKER_RACK_IN' | 'BREAKER_RACK_OUT' | 'BREAKER_CHARGE' | 'BREAKER_TRIP' | 'BREAKER_RESET' | 'RACK_IN' | 'RACK_OUT' | 'CLOSE' | 'OPEN' | 'RESET_TRIP' | 'CHARGE' | 'RESET_PROTECTION';
  breakerId: string;
}

export interface SwitchAction extends BaseAction {
  type: 'SWITCH_OPEN' | 'SWITCH_CLOSE' | 'CLOSE' | 'OPEN';
  switchId: string;
}

export interface LOTOAction extends BaseAction {
  type: 'LOTO_ATTACH' | 'LOTO_REMOVE';
  breakerId: string;
  /** 挂牌归属（I4-03）：作业 ID / 责任角色 / 原因 */
  payload?: { workId?: string; role?: string; reason?: string };
}

export interface ATSAction extends BaseAction {
  type: 'ATS_SET_SOURCE' | 'ATS_CLOSE_OUTPUT' | 'ATS_OPEN_OUTPUT' | 'ATS_SET_MODE' | 'ATS_INTERNAL_COMMIT';
  atsId: string;
  requestedSource?: ATSSelectedSource;
  mode?: ATSMode;
}

export interface RestoreDisplaySupplyAction extends BaseAction {type:'RESTORE_DISPLAY_SUPPLY';deviceId:string}
export interface ControlModeAction extends BaseAction {type:'SET_CONTROL_MODE';deviceId:string;mode:'LOCAL'|'REMOTE'}

export interface KeyAction extends BaseAction {
  type: 'KEY_REMOVE' | 'KEY_INSERT';
  keyId: string;
  deviceId: string;
}

export interface SourceChangeAction extends BaseAction {
  type: 'SOURCE_CHANGE';
  payload: Partial<SourcesState>;
}

export type LegacyAction = import('../models/CabinetMechanism').CabinetControlAction | BreakerAction | SwitchAction | LOTOAction | ATSAction | KeyAction | SourceChangeAction | ControlModeAction | RestoreDisplaySupplyAction;
export type Action = LegacyAction | import('./FivePrevention').SafetyAction;

// ============ Rule Types ============
export type RuleSeverity = 'BLOCK' | 'WARNING';

export interface RuleAppliesTo {
  deviceIds: string[];
  actions: string[];
}

export interface Rule {
  id: string;
  severity: RuleSeverity;
  appliesTo: RuleAppliesTo;
  when: any; // JSON-Logic expression
  denyIf: any; // JSON-Logic expression
  denyMessage: string;
  /** 约束类别（I2-06a）：缺省 interlock；设备配置文件中登记的规程类规则可声明 procedure */
  category?: ConstraintCategory;
}

export interface RulesConfig {
  version: string;
  name: string;
  description: string;
  exprLanguage: string;
  rules: Rule[];
}

// ============ Topology Types ============
export type NodeType = 'BUS' | 'LINK' | 'SOURCE' | 'ATS_PORT' | 'LOAD';
export type DeviceType = 'ACB_DRAWOUT' | 'ACB_DRAWOUT_WITH_LOTO' | 'SWITCH_FIXED_ROTARY' | 'ATS_ASCO_BYPASS';
export type EdgeControlKind = 'breaker' | 'switch_fixed_rotary' | 'ats' | 'safety_isolation';

export interface TopologyNode {
  id: string;
  type: NodeType;
  label: string;
}

export interface TopologyDevice {
  id: string;
  type: DeviceType;
  label: string;
}

export interface EdgeControl {
  kind: EdgeControlKind;
  id: string;
  channel?: string; // For ATS: NORMAL_CONTACT, EMERG_CONTACT, OUTPUT_ISOLATOR
}

export interface TopologyEdge {
  id: string;
  from: string;
  to: string;
  control: EdgeControl;
}

export interface TopologyDefaults {
  breaker_state: Partial<BreakerState>;
  switch_fixed_rotary_state: Partial<FixedRotaryState>;
  ats_state: Partial<ATSState>;
}

export interface TopologyKeyConfig {
  keyId: string;
  defaultLocation: string;
  linkedDevices: string[];
  description?: string;
  /** 联锁强度：'block'（无钥匙拒绝合闸）| 'warn'（仅告警）。缺省 warn。 */
  enforcement?: 'block' | 'warn';
}

export interface SourceDefinition {
  id: string;
  nodeId: string;
  label?: string;
  availability: { kind: 'utility'; field: string } | { kind: 'generator' } | { kind: 'always' };
}

export interface EdgePowerView {
  edgeId: string;
  conductive: boolean;
  energized: boolean;
  source: SourceType;
  sources: SourceType[];
  conflict: boolean;
  /** Teaching traversal direction, not a numerical power-flow measurement. */
  direction: 'FORWARD' | 'REVERSE' | 'NONE' | 'CONFLICT';
  fromEnergized: boolean;
  toEnergized: boolean;
  activePath: string[];
}

export interface TopologyConfig {
  sources?: SourceDefinition[];
  conflictRules?: Array<{ sources: string[]; ruleId: string }>;
  version: string;
  name: string;
  description: string;
  nodes: TopologyNode[];
  devices: TopologyDevice[];
  edges: TopologyEdge[];
  defaults: TopologyDefaults;
  keys?: TopologyKeyConfig[];
}

// ============ Scenario Types ============
export interface ScenarioEvent {
  id: string;
  type: 'SOURCE_CHANGE' | 'GEN_READY' | 'EXTERNAL_TRIGGER' | 'GEN_STOP';
  at?: string;
  afterParam?: string;
  triggerName?: string;
  /**
   * 延时起点：'scenario'（默认，从 start() 起算）或某个 EXTERNAL_TRIGGER 的 triggerName
   * （如 GEN_STOP 在 GRID_RESTORED 后开始计时）
   */
  startOnTrigger?: string;
  payload?: any;
  note?: string;
}

export interface ScriptHint {
  courseStepId?: string;
  step: number;
  text: string;
}

export interface Objective {
  courseStepId?: string;
  id: string;
  type: 'NODE_ENERGIZED' | 'NO_RULE_VIOLATION' | 'DEVICE_STATE';
  nodeId?: string;
  mustBe?: boolean;
  /** NODE_ENERGIZED 可选：要求带电来源（如转供后 BUS1 必须来自 T2） */
  source?: SourceType | string;
  ruleIds?: string[];
  /** DEVICE_STATE：目标设备 ID（断路器/旋转开关/ATS） */
  deviceId?: string;
  /** DEVICE_STATE：期望的字段键值（规范字段；历史配置中的 state 字段按别名兼容读取） */
  expect?: Record<string, unknown>;
  note?: string;
  /** 只有前置目标达成后才评估本目标，防止回切目标在初态提前锁存 */
  requiresObjectiveIds?: string[];
  /**
   * 终态目标（I3-01b）：不锁存、按当前状态持续评估；
   * 区别于"过程证据"类目标（转供曾发生即可锁存）。
   */
  finalState?: boolean;
}

export interface ScoringConfig {
  criticalRuleIds?: string[];
  categoryPenaltyCaps?: Partial<Record<ConstraintCategory, number>>;
  passScore?: number;
  requiredCheckIds?: string[];
  requiredObjectiveIds?: string[];
  startScore: number;
  violations: any[];
}

export interface Scenario {
  teachingMeasurements?: {enabled:boolean;serviceBindings?:Array<{modelId:string;serviceId:string}>;controls?:Array<{modelId:string;settingIds:string[];targetId:string;kind:'OPERATING'|'MAINTENANCE'}>};
  diagnosticCase?: {materialsId:string;seed:number;completion:'structured-conclusion';requiredPhysicalEndpoint?:{targetId:string;endpoint:'SAFE_STOP'|'SAFE_HANDOFF'}};
  diagnostics?: { enabled: boolean; templateId: string; virtualServiceOverrides?:Array<{serviceId:string;switchId:string}>; serviceBindings?:Array<{targetId:string;serviceId:string}>; virtualTeaching?: boolean; virtualDeviceOverrides?: Array<{deviceId:string;attachments:DeviceAttachment[];capabilities?:{electricRecharge:true};parameters?:{electricRechargeMs:number}}>; initialFaults?: Array<{deviceId:string;kind:'controlPower'|'chargeMotor'|'protection'}>; requiredVerifications?:Array<{targetId:string;endpoint:import('./Diagnostics').VerificationResult['endpoint']}> };
  fivePrevention?: import('./FivePrevention').ScenarioFivePrevention;
  generatorPolicy?: { startDelayMs?: number; readyDelayMs?: number; failStartAttempts?: number; failReadyAttempts?: number; failureReason?: string; note?: string };
  course?: import('./CourseStep').CourseDefinition;
  version: string;
  id: string;
  name: string;
  modeOptions: {
    demo: boolean;
    practice: boolean;
    exam: boolean;
  };
  parameters: Record<string, number>;
  initState: {
    breakers?: Record<string, Partial<BreakerState>>;
    switches?: Record<string, Partial<FixedRotaryState>>;
    ats?: Record<string, Partial<ATSState>>;
    sources?: Partial<SourcesState>;
    keys?: Record<string,{location:string}>;
  };
  events: ScenarioEvent[];
  scriptHints: ScriptHint[];
  objectives: Objective[];
  scoring: ScoringConfig;
  /** 作业阶段与检查证据（I4-02）：初版支持一条完整倒闸课程 */
  procedure?: ProcedureConfig;
}

export interface ProcedureStepConfig {
  evidenceDependencies?: import('./CourseStep').EvidenceDependency[];
  requiresStepIds?: string[];
  onAcceptedTrigger?: string;
  /** history保留阶段检查；current随关键供电变化失效（默认）。 */
  evidencePolicy?: 'history' | 'current';
  id: string;
  title: string;
  /** 是否需要提交检查证据（确认设备处于期望状态） */
  requiresEvidence: boolean;
  deviceId?: string;
  expect?: Record<string, unknown>;
}

export interface ProcedureConfig {
  steps: ProcedureStepConfig[];
}

/** 检查证据（I4-02b）：记录检查的设备、时间、当时状态版本 */
export interface CheckEvidence {
  dependencySnapshot?: Record<string, unknown>;
  invalidationReason?: string;
  stepId: string;
  deviceId?: string;
  /** 提交证据时的状态版本：关键供电变化后旧证据按配置失效 */
  stateVersion: number;
  timestamp: number;
  value: Record<string, unknown>;
  /** 供电变化导致失效、需要重新确认 */
  invalidated?: boolean;
  /** 该证据是否通过检查（I4-02c） */
  accepted: boolean;
}

// ============ Load Types ============
export interface CircuitConfig {
  loadId?: string; busId?: string; nodeId?: string; switchIds?: string[]; origin?: 'document' | 'teaching'; evidence?: string;
  panelId: string;
  circuitId: string;
  name: string;
  tier: LoadTier;
  uncertain?: boolean;
  rating?: string;
  tags?: string[];
  note?: string;
}

export interface PanelConfig {
  label: string;
  /** 该馈线屏所属母线（显式声明，禁止用编号首字符推断） */
  busId?: string;
  circuits: CircuitConfig[];
}

export interface LoadsConfig {
  version: string;
  name: string;
  description: string;
  updatedAt: string;
  panels: Record<string, PanelConfig>;
  notes: string[];
}

// ============ Redundancy Types ============
export interface RedundancyPair {
  system: string;
  main: { panelId: string; circuitId: string; loadId?: string };
  backup: { panelId: string; circuitId: string; loadId?: string };
  uncertain?: boolean;
  notes?: string;
}

export interface RedundancyConfig {
  version: string;
  name: string;
  pairs: RedundancyPair[];
}

// ============ Load Shedding Types ============
export interface SheddingStrategy {
  tier: LoadTier;
  action: 'KEEP' | 'SUGGEST_OPEN';
  note?: string;
}

export interface SheddingProfile {
  id: string;
  label: string;
  strategy: SheddingStrategy[];
}

export interface LoadSheddingConfig {
  version: string;
  name: string;
  profiles: SheddingProfile[];
}

// ============ Output Types ============
export type OperatorType = 'TRAINEE' | 'SCRIPT' | 'SYSTEM';

/** 兼容旧展示日志的教学记录；不属于可执行设备 Action。 */
export type TeachingLogAction =
  | { type: 'FAULT_INJECT'; deviceId: string; faultKind: 'protection' | 'controlPower' | 'chargeMotor' }
  | { type: 'FAULT_CHECK'; deviceId: string; checkId: string }
  | { type: 'FAULT_CLEAR'; deviceId: string };

export interface OperationLogEntry {
  safety?: import('./FivePrevention').FivePreventionEvaluation;
  status?: 'COMMITTED' | 'REJECTED' | 'DUPLICATE' | 'NO_CHANGE' | 'CANCELLED' | 'ERROR';
  reasonCode?: string;
  timestamp: number;
  simTimeMs?: number;
  changes?: Array<{ field: string; before: unknown; after: unknown }>;
  action: Action | TeachingLogAction;
  result: 'ALLOWED' | 'BLOCKED';
  /** 该命令没有造成任何状态变化（重复/无效操作）：不算一次真实动作 */
  noChange?: boolean;
  denyReason?: string;
  operator: OperatorType;
  stateSnapshot?: string;
  /** 回放元数据：该操作发生时的配置版本 */
  configVersion?: string;
}

export interface EnergizedChange {
  nodeId: string;
  from: { energized: boolean; source: SourceType };
  to: { energized: boolean; source: SourceType };
}

export interface EnergizedDiff {
  timestamp: number;
  changes: EnergizedChange[];
}

export interface RuleViolation {
  timestamp: number;
  ruleId: string;
  severity: RuleSeverity;
  message: string;
  attemptedAction: Action;
  attemptBlocked?: boolean; // true if the violation was blocked, false if it was a WARNING that was allowed through
  /** 约束类别（I2-06c）：决定是否进入违规日志与评分 */
  category?: ConstraintCategory;
}

export interface ActivePath {
  nodeId: string;
  source: SourceType;
  edgeIds: string[];
  direction: 'FORWARD' | 'REVERSE';
}

// ============ Power Flow Result ============
export interface ConflictInfo {
  nodeId: string;
  sources: SourceType[];
}

export interface PowerFlowResult {
  edges: Map<string, EdgePowerView>;
  nodes: Map<string, NodeState>;
  paths: Map<string, string[]>;
  conflicts: ConflictInfo[];
}

// ============ Rule Evaluation Result ============
export interface RuleEvalResult {
  allowed: boolean;
  ruleId?: string;
  severity?: RuleSeverity;
  denyMessage?: string;
  /** true 表示规则求值失败/配置损坏（系统故障），而非安全违规；此时操作必须被拒绝 */
  configError?: boolean;
  /** 约束类别（I2-06a）：规则层默认 interlock，配置错误为 system */
  category?: ConstraintCategory;
}

// ============ Action Result ============
export interface ActionResult {
  safety?: import('./FivePrevention').FivePreventionEvaluation;
  status?: 'COMMITTED' | 'REJECTED' | 'DUPLICATE' | 'NO_CHANGE' | 'CANCELLED' | 'ERROR';
  success: boolean;
  allowed: boolean;
  error?: string;
  ruleViolation?: RuleViolation;
  energizedDiff?: EnergizedDiff;
  newState?: GlobalState;
  /** true 表示动作被识别但状态无变化（如重复合闸）；不是错误，但不应记为有效操作 */
  noChange?: boolean;
  /** 稳定原因码（I2-04c）：机械/联锁/附件/控制电源等拒绝原因 */
  reasonCode?: string;
  /** 约束类别（I2-06a） */
  category?: ConstraintCategory;
  /** 提交后的状态版本（I2-05c） */
  stateVersion?: number;
}

// ============ Objective Result ============
export interface ObjectiveResult {
  id: string;
  passed: boolean;
  message?: string;
}

// ============ 约束类别与动作来源（I2-04 / I2-06） ============

/**
 * 约束类别（I2-06a）：原因结构的一部分。
 * mechanical=设备机械/机构限制；interlock=联锁（钥匙/挂牌/防并列）；
 * procedure=规程约束；teaching=教学提示；system=系统故障。
 */
export type ConstraintCategory = 'mechanical' | 'interlock' | 'procedure' | 'teaching' | 'system';

/** 动作来源（I2-04a）：手动 / 远方 / 保护。旧动作经兼容层映射为 MANUAL。 */
export type ActionSource = 'MANUAL' | 'REMOTE' | 'PROTECTION';

// ============ 设备行为配置与依据结构（I1-03 / I1-04） ============

/** 依据来源：资料原文 / 现场证据 / 教学设定 */
export type EvidenceSourceKind = 'document' | 'site' | 'teaching';

/**
 * 字段级依据。资料引用支持原文字符范围或文档页码；
 * site/teaching 只允许摘要文字，禁止为摘要编造页码或范围。
 */
export interface FieldEvidence {
  documentId?: string;
  documentNumber?: string;
  revision?: string;
  conditions?: string[];
  confirmation?: 'reference' | 'pending' | 'confirmed';
  source: EvidenceSourceKind;
  /** 引用文字：document 为原文摘句，site 为现场记录，teaching 为教学说明 */
  quote?: string;
  /** 仅 document：文档页码（确有出处时才允许填写） */
  page?: number;
  /** 仅 document：原文字符范围 [start, end) */
  range?: [number, number];
  /** 人工核验状态：true 表示已对照来源确认 */
  verified: boolean;
}

/** 教学设备能力集（批次 A 只定义与映射；行为语义在批次 B 接入） */
export interface DeviceCapabilities {
  /** 可摇入/摇出（旋转开关恒为 false） */
  rackIn: boolean;
  rackOut: boolean;
  /** 手动储能 */
  manualCharge: boolean;
  /** 电动再储能（必须安装 chargeMotor 附件） */
  electricRecharge: boolean;
  /** 试验位允许本体合闸（一次回路不送电） */
  closeAtTest: boolean;
  /** 支持挂牌（LOTO） */
  loto: boolean;
  /** 需要钥匙联锁 */
  keyInterlock: boolean;
}

/** 可选附件：存在性与参数，未安装的附件不参与行为判断 */
export interface DeviceAttachment {
  id: string;
  installed: boolean;
  parameters?: Record<string, number | string | boolean>;
  evidence?: FieldEvidence;
}

/** 一类设备的行为配置（教学抽出式断路器 / 教学旋转开关 / 教学 ATS 等） */
export interface DeviceMechanismConfig { chargeStrokes: number; rackStageDegrees: number; engageThreshold: number }
export interface DeviceMotionConfig {
  keyTurnRadians: number; chargeAngleRadians: number; chargeDragPixels: number; rackPullPixels: number;
  rotationDegreesPerPixel: number; bodyDepth: { CONNECTED: number; TEST: number; DISCONNECTED: number };
}
export interface DeviceBehaviorProfile {
  mechanism?: DeviceMechanismConfig;
  visual?: DeviceVisualConfig;
  id: string;
  kind: 'ACB_DRAWOUT' | 'SWITCH_FIXED_ROTARY' | 'ATS_ASCO_BYPASS';
  version: string;
  /** 对学员可见的配置名称，如"教学抽出式断路器（LOTO 型）" */
  title: string;
  /** true 表示教学虚拟配置；入口与设备详情据此展示教学身份 */
  teaching: boolean;
  capabilities: DeviceCapabilities;
  attachments: DeviceAttachment[];
  parameters: Record<string, number | string | boolean>;
  /** 字段级依据登记 */
  evidence?: Record<string, FieldEvidence>;
}

export interface DeviceVisualConfig {
  motion?: DeviceMotionConfig;
  helpVariant: 'mt32' | 'rotary' | 'ats';
  /** 操作族前缀（如 mt32），资料索引需含 operationId 以此前缀加点开头的操作。 */
  operationEvidenceId?: string;
  assetId?: string;
}

/** 设备实例：现场柜号 → 行为配置引用 + 实例级依据 */
export interface DeviceInstanceConfig {
  overrides?: {
    mechanism?: Partial<DeviceMechanismConfig>;
    parameters?: Record<string, number | string | boolean>;
    capabilities?: Partial<DeviceCapabilities>;
    attachments?: DeviceAttachment[];
    visual?: DeviceVisualConfig;
  };
  id: string;
  profileId: string;
  evidence?: Record<string, FieldEvidence>;
}

/** device-profiles.json 顶层结构 */
export interface DeviceProfilesConfig {
  version: string;
  behaviors: DeviceBehaviorProfile[];
  instances: DeviceInstanceConfig[];
  /** 旧配置（topology.devices[].type）→ 行为配置 id 的显式迁移映射 */
  legacyTypeMapping: Record<string, string>;
}

/** 会话快照（I4-04a）：版本固定于 sessionSchema.SESSION_SCHEMA_VERSION */
export interface SessionStateSnapshot {
  teachingMeasurements?: import('./TeachingMeasurements').TeachingMeasurementSnapshot;
  diagnosticCase?: import('./DiagnosticCases').CaseDiagnosticState;
  diagnostic?: import('../engine/DeviceDiagnosticRuntime').DeviceDiagnosticSnapshot;
  generatorRuntime?: { attempt: number; phase: GeneratorPhase; pending?: { kind: 'RUN' | 'READY'; remainingMs: number; readyDelayMs?: number } };
  course?: import('./CourseStep').CourseRunnerState;
  taskCauses?: SessionTaskCauses;
  mode?: 'demo' | 'practice' | 'exam';
  running?: boolean;
  stateVersion?: number;
  lastPowerChangeVersion?: number;
  assessment?: ReturnType<import('../engine/AssessmentEngine').AssessmentEngine['exportState']>;
  faults?: ReturnType<import('../engine/FaultEngine').FaultEngine['exportState']>;
  faultDefinitions?: import('../engine/FaultEngine').FaultDefinition[];
  evidence?: CheckEvidence[];
  recharges?: Array<{ breakerId: string; remainingMs: number }>;
  generatorRemainingMs?: number;
  seenCommandIds?: string[];
  operationEpoch?: number;
  clock?: { speed: number; paused: boolean };
  elapsedMs?: number;
  schemaVersion: number;
  configVersion: string;
  /** 保存时的仿真时间（时钟为 SessionClock 时用于校准） */
  simNow: number;
  state: GlobalState;
  score: number;
  violations: RuleViolation[];
  /** 目标锁存记录（I4-02 过程证据） */
  objectiveAchieved: string[];
  /** 已触发事件 ID */
  triggeredEventIds: string[];
  /** 待执行事件：保存类型与剩余时间，而非函数 */
  pendingEvents: Array<{ eventId: string; remainingMs: number }>;
  /** 支路服务状态（I5-04：状态纳入快照） */
  services?: ReturnType<import('../engine/ServiceEngine').ServiceEngine['exportState']>;
}

/** 无事件/日志/录制种子的设备与运行时状态，可作为单份重放初态。 */
export interface SessionTaskCauses {
  scenario: Record<string, string>;
  recharge: Record<string, string>;
  services: Record<string, string>;
  generator?: string;
  course?: string;
}
export interface SessionSnapshot extends SessionStateSnapshot {
  branchEpoch?: number;
  checkpointCounter?: number;
  checkpointPolicy?: { checkpointLimit: number; checkpointBytesLimit: number };
  rollbackAudit?: Array<{ checkpointId: string; simTimeMs: number; operationEpoch: number; operator: OperatorType; allowed: boolean; reason?: string; discardedOperationLog?: OperationLogEntry[] }>;
  operationLog?: OperationLogEntry[];
  events?: import('./events').SessionEvent[];
  eventSequence?: number;
  eventSessionId?: string;
  recordingSeed?: SessionStateSnapshot;
  recordedCheckpoints?: Array<{ afterSequence: number; summary: import('../engine/sessionSummary').SessionStableSummary }>;
  recordedSummary?: import('../engine/sessionSummary').SessionStableSummary;
  recordingStatus?: 'COMPLETE' | 'LEGACY_LOG_INCOMPLETE';
  sessionDigest?: string;
}

export * from './Diagnostics';

export * from './TeachingMeasurements';
export * from './DiagnosticCases';
