import {planExternalIndicatorRepair} from './ExternalIndicatorRepair';
import {deriveDiagnosticAssessment} from './DiagnosticAssessment';
import {basicDiagnosticObservation,basicDiagnosticFingerprint} from './BasicDiagnosticProjection';
import {TeachingMeasurementRuntime} from './TeachingMeasurementRuntime';
import {CaseDiagnosticEngine} from './CaseDiagnosticEngine';
import type {TeachingMeasurementConfig} from '../types/TeachingMeasurements';
import type {CaseMaterials} from '../types/DiagnosticCases';
import { queryDiagnosticPermission } from './DiagnosticPermissionEngine';
import { validateDiagnosticConfig } from '../config/diagnosticValidation';
import { DeviceDiagnosticRuntime } from './DeviceDiagnosticRuntime';
import type { DiagnosticContext, MeasurementPointDefinition } from '../types/Diagnostics';
import { projectSafetyDiagnosticMeasurement, type SafetyDiagnosticProjection } from './SafetyDiagnosticMeasurement';
import { validVoltageEvidence, voltageEvidenceStatus } from './VoltageTestEngine';
/**
 * ScenarioRunner - Executes scenarios with event timing and objective checking
 */

import {
  Scenario, SourceType, PowerFlowResult,
  ScenarioEvent,
  Objective,
  ObjectiveResult,
  GlobalState,
  Action,
  ActionResult,
  RuleViolation,
  OperationLogEntry,
  EnergizedDiff,
  OperatorType,
  TopologyConfig,
  RulesConfig,
  DeviceProfilesConfig,
  SessionSnapshot, SessionStateSnapshot, SessionTaskCauses, TeachingLogAction, FivePreventionConfig
} from '../types';
import { StateStore } from '../state/StateStore';
import { reduce, isKnownActionType } from '../state/reducers';
import { RuleEngine } from './RuleEngine';
import { ActionExecutor, electricalFingerprint, scheduleElectricRecharge } from './ActionExecutor';
import { RealClock, SimulationClock, ClockHandle, SessionClock, ManualClock } from './SimulationClock';
import { PowerFlowSolver } from './PowerFlowSolver';
import { DeviceModelManager } from '../models';
import { validateScenario } from '../config/validate';
import { SubmitCheckResult, ProcedureEngine } from './ProcedureEngine';
import { ServiceEngine } from './ServiceEngine';
import { FaultEngine } from './FaultEngine';
import { GeneratorProcess, generatorPhaseState } from './GeneratorProcess';
import { CourseRunner } from './CourseRunner';
import { AssessmentEngine } from './AssessmentEngine';
import { planCabinet, getCabinetMechanismSpec } from '../models/CabinetMechanism';
import { SESSION_SCHEMA_VERSION } from './sessionSchema';
import { validateSessionSnapshot } from './sessionCodec';
import { SessionInput, SessionEvent, DerivedEvent, EventResult, EVENT_PROTOCOL_VERSION, validateEventEnvelope } from '../types/events';
import { configDigest, profilesForScenario } from '../config/ConfigProvider';
import { buildSessionSummary, SessionStableSummary } from './sessionSummary';
import { SafetyRuntime } from './SafetyRuntime';
import type { SafetyRuntimeView, SafetyActionOption, SafetyEvaluationContext, SafetyActionPreview } from '../types';
import { validateFivePreventionConfig } from '../config/fivePreventionValidation';
import type { SafetyConditionKind } from '../types/CourseStep';

export interface TeachingResult { data?: unknown; success: boolean; message: string; status?: EventResult['status']; reasonCode?: string }

/** 状态指纹（忽略 timestamp）：用于无变化检测 */
function stateFingerprint(s: GlobalState): string {
    const c = JSON.parse(JSON.stringify(s)) as GlobalState;
    c.timestamp = 0;
    return JSON.stringify(c);
}

function isTeachingInjection(action: Action): boolean {
  return action.type === 'SOURCE_CHANGE' || action.source === 'PROTECTION' ||
    (action.type === 'CABINET_CONTROL' && ['METER_POWER','METER_BATTERY'].includes(action.payload?.operation ?? ''));
}

export interface ScenarioRunnerConfig {
  teachingMeasurements?: TeachingMeasurementConfig;
  caseMaterials?: CaseMaterials;
  diagnostics?: import('../config/ConfigProvider').ConfigBundle['diagnostics'];
  topology: TopologyConfig;
  rules: RulesConfig;
  scenario: Scenario;
  onStateChange?: (state: GlobalState) => void;
  /** 注入时钟（I2-05b）：测试用 ManualClock，生产用 RealClock */
  clock?: SimulationClock;
  /** 课程模式（I3-05，内核侧先实现考核权限的最小校验） */
  mode?: 'demo' | 'practice' | 'exam';
  /** 设备行为配置（I1-04）：电动再储能等行为按配置驱动 */
  deviceProfiles?: DeviceProfilesConfig;
  /** 支路物业服务映射（I5-03）：提供后启用服务状态机 */
  serviceMap?: any;
  fivePrevention?: FivePreventionConfig;
  /** 故障引擎（I5-01）：外部创建以共享时钟，或仅注入 faultClock */
  faultEngine?: FaultEngine;
  faultClock?: any;
  /** 完整会话检查点 FIFO 上限；操作日志单独保留，不随淘汰丢失。 */
  checkpointLimit?: number;
  checkpointBytesLimit?: number;
  /** 课程可禁止练习撤销；考核学员始终不可撤销。 */
  allowUndo?: boolean;
  sessionId?: string;
}

export class ScenarioRunner {
  private teachingRuntime?: TeachingMeasurementRuntime;
  private caseRuntime?: CaseDiagnosticEngine;
  private readonly teachingDefinitions?: TeachingMeasurementConfig;
  private readonly caseMaterials?: CaseMaterials;
  private readonly diagnosticTopology: TopologyConfig;
  private readonly diagnosticDefinitions?: import('../config/ConfigProvider').ConfigBundle['diagnostics'];
  private readonly diagnosticSafetyDefinition?: FivePreventionConfig;
  private diagnosticOperator: OperatorType = 'TRAINEE';
  private diagnosticComponent?: string;
  private diagnosticRuntime?: DeviceDiagnosticRuntime;
  private diagnosticRuntimeFaults?: FaultEngine;
  private readonly seenCommandIds = new Set<string>();
  private eventSessionId: string;
  private eventSequence = 0;
  private branchEpoch = 0;
  private skipRestoreBoundaryEffect = false;
  private dispatchClockDepth = 0;
  private sessionEvents: SessionEvent[] = [];
  private recordedCheckpoints: NonNullable<SessionSnapshot['recordedCheckpoints']> = [];
  private recordingSeed!: SessionStateSnapshot;
  private recordingStatus: 'COMPLETE' | 'LEGACY_LOG_INCOMPLETE' = 'COMPLETE';
  private currentCauseId?: string;
  private inputStartIndex?: number;
  private rootInputKind?: SessionInput['kind'];
  private taskCauses: SessionTaskCauses = { scenario: {}, recharge: {}, services: {} };
  private readonly configurationDigest: string;
  private readonly allowedSources: string[];
  private readonly allowedSourceFields: string[];
  readonly course: CourseRunner | null;
  private controlPaused = false;
  private controlSpeed = 1;
  private captureNow?: number;
  private operationEpoch = 0;
  private simTimeOffset = 0;
  private rollbackAudit: NonNullable<SessionSnapshot['rollbackAudit']> = [];
  private checkpoints: Array<{ id: string; snapshot: SessionSnapshot; logCount: number; eventCount: number; bytes: number }> = [];
  private checkpointCounter = 0;
  private checkpointLimit: number;
  private checkpointBytesLimit: number;
  private readonly allowUndo: boolean;
  private readonly initialState: GlobalState;
  private readonly faultClock: SimulationClock;
  private readonly onStateChange?: (state: GlobalState) => void;
  private readonly clock: SimulationClock;
  private readonly mode: 'demo' | 'practice' | 'exam';
  private readonly executor: ActionExecutor;
  private readonly safetyRuntime?: SafetyRuntime;
  private readonly topologyEdges: TopologyConfig['edges'];
  /** 作业过程引擎（I4-02）：场景配置 procedure 时创建 */
  readonly procedure: ProcedureEngine | null = null;
  /** 最近一次关键供电（带电状态）变化时的状态版本（I4-02b 证据失效依据） */
  private lastPowerChangeVersion: number = 0;
  /** 支路物业服务引擎（I5-03/04）：场景配置提供 serviceMap 时创建 */
  services: ServiceEngine | null = null;
  /** 故障引擎（I5-01）：教员注入与课程排查 */
  faults: FaultEngine | null = null;
  private scenario: Scenario;
  private stateStore: StateStore;
  private ruleEngine: RuleEngine;
  private powerFlowSolver: PowerFlowSolver;
  private deviceModelManager: DeviceModelManager;

  /** 活动日志与撤销分支审计按会话完整保留；仅检查点 FIFO 淘汰，不静默删除考核记录。
   * 调用方可显式导出后销毁会话释放历史；检查点不嵌套历史。
   */
  private operationLog: OperationLogEntry[] = [];
  private violations: RuleViolation[] = [];
  private eventQueue: ScenarioEvent[] = [];
  private triggeredEvents: Set<string> = new Set();
  private startTime: number = 0;
  readonly assessment: AssessmentEngine;
  private score: number = 100;
  private isRunning: boolean = false;
  private eventTimers: Map<string, ClockHandle> = new Map();
  private eventDueAt = new Map<string, number>();
  private readonly generatorProcess: GeneratorProcess;
  /** 再储能任务：fingerprint 是调度时的电气事实，用于判断保存/恢复时该任务是否仍然有效 */
  private rechargeTasks = new Map<string, { handle: ClockHandle; at: number; fingerprint: string }>();
  private safetyTasks = new Map<string, { handle: ClockHandle; at: number }>();
  private safetyExpiry?: { handle: ClockHandle; at: number };
  /** "曾经达成"类目标（NODE_ENERGIZED/DEVICE_STATE）的锁存记录；NO_RULE_VIOLATION 不锁存、必须持续满足 */
  private objectiveAchieved: Set<string> = new Set();
  /** 回放元数据：本次演练对应的拓扑/场景配置版本 */
  private readonly configVersion: string;

  constructor(config: ScenarioRunnerConfig) {
    config={...config,deviceProfiles:profilesForScenario(config.scenario,config.deviceProfiles)};
    this.teachingDefinitions=config.teachingMeasurements?structuredClone(config.teachingMeasurements):undefined;this.caseMaterials=config.caseMaterials?structuredClone(config.caseMaterials):undefined;
    this.diagnosticTopology = config.topology; this.diagnosticDefinitions = config.diagnostics?structuredClone(config.diagnostics):undefined; this.diagnosticSafetyDefinition = config.fivePrevention;
    if (config.scenario.diagnostics?.enabled) {
      const errors = validateDiagnosticConfig(config.diagnostics, config.topology, [config.scenario], config.fivePrevention);
      if (errors.length) throw new Error(errors.join('; '));
    }
    // 装配期校验：目标类型、引用存在性、事件参数（fail-fast）
    validateScenario(config.scenario, config.topology, config.rules, config.fivePrevention);
    if (config.scenario.fivePrevention?.enabled && config.fivePrevention) {
      const errors = validateFivePreventionConfig(config.fivePrevention, config.topology, { scenarios: [config.scenario] });
      if (errors.length) throw new Error(errors.join('\n'));
    }

    this.checkpointLimit = config.checkpointLimit ?? 32;
    this.checkpointBytesLimit = config.checkpointBytesLimit ?? 8 * 1024 * 1024;
    if (![this.checkpointLimit, this.checkpointBytesLimit].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('检查点数量及容量上限必须为非负整数');
    this.allowUndo = config.allowUndo ?? true;
    this.allowedSources = config.topology.sources?.map(source => source.id) ?? Object.values(SourceType);
    this.allowedSourceFields = [...new Set(['utilityA_ok', 'utilityB_ok', 'gen', ...(config.topology.sources ?? []).flatMap(source => source.availability.kind === 'utility' ? [source.availability.field] : [])])];
    this.eventSessionId = config.sessionId ?? `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    if (config.scenario.fivePrevention?.enabled && !config.fivePrevention) throw new Error('启用五防的课程缺少正式安全配置');
    this.configurationDigest = configDigest({ topology: config.topology, rules: config.rules, scenario: config.scenario, deviceProfiles: config.deviceProfiles, serviceMap: config.serviceMap,
      ...(config.scenario.diagnostics?.enabled ? { diagnostics: config.diagnostics } : {}),
      ...(config.scenario.teachingMeasurements?.enabled ? {teachingMeasurements:config.teachingMeasurements} : {}),
      ...(config.scenario.diagnosticCase ? {caseMaterials:config.caseMaterials} : {}),
      ...(config.scenario.fivePrevention?.enabled ? { fivePrevention: config.fivePrevention } : {}) });
    this.onStateChange = config.onStateChange;
    this.clock = config.clock ?? new RealClock();
    this.mode = config.mode ?? 'practice';
    this.diagnosticOperator=this.mode==='demo'?'SCRIPT':'TRAINEE';
    this.controlPaused = this.clock instanceof SessionClock ? this.clock.isPaused() : false;
    this.controlSpeed = this.clock instanceof SessionClock ? this.clock.getSpeed() : 1;
    this.scenario = config.scenario;
    const content = JSON.stringify([config.topology, config.rules, config.scenario, config.deviceProfiles, config.serviceMap]);
    let digest = 2166136261;
    for (let i = 0; i < content.length; i++) digest = Math.imul(digest ^ content.charCodeAt(i), 16777619);
    this.configVersion = `topology@${config.topology.version}/scenario@${config.scenario.id}:${config.scenario.version ?? 'unknown'}/${(digest >>> 0).toString(16)}`;
    this.stateStore = new StateStore();
    this.ruleEngine = new RuleEngine(config.rules, { topology: config.topology });
    this.powerFlowSolver = new PowerFlowSolver(config.topology);
    this.deviceModelManager = new DeviceModelManager();
    if(config.scenario.fivePrevention?.enabled&&config.fivePrevention) this.safetyRuntime=new SafetyRuntime(config.topology,config.fivePrevention,config.scenario.fivePrevention,this.deviceModelManager);
    if (config.deviceProfiles) {
      this.deviceModelManager.initFromProfiles(config.deviceProfiles, config.topology);
    }
    this.executor = new ActionExecutor({
      seenCommandIds: this.seenCommandIds,
      dedupeCapacity:24000,
      deviceModelManager: this.deviceModelManager,
      ruleEngine: this.ruleEngine,
      powerFlowSolver: this.powerFlowSolver
      , safetyRuntime: this.safetyRuntime
    });
    this.topologyEdges = config.topology.edges;
    this.procedure = config.scenario.procedure
      ? new ProcedureEngine(config.scenario.procedure.steps, {
          getDeviceFields: (id) => {
            const st = this.stateStore.getState();
            return (st.breakers[id] ?? st.switches[id] ?? st.ats[id] ?? st.nodes[id]) as unknown as Record<string, unknown> | undefined;
          },
          getDependencyFields: dependency => {
            const state = this.stateStore.getState();
            const value = dependency.target === 'sources' ? state.sources : dependency.target === 'generator' ? state.gen
              : dependency.target === 'node' ? state.nodes[dependency.id ?? '']
              : state.breakers[dependency.id ?? ''] ?? state.switches[dependency.id ?? ''] ?? state.ats[dependency.id ?? ''];
            return value ? { ...value } : undefined;
          },
          getVersion: () => this.stateStore.getVersion(),
          getLastPowerChangeVersion: () => this.lastPowerChangeVersion
        })
      : null;
    this.lastPowerChangeVersion = this.stateStore.getVersion();
    this.faultClock = config.faultClock ?? { now: () => this.simNow(), schedule: (delay, task) => this.scheduleTask(delay, task) };
    this.faults = config.faultEngine ?? new FaultEngine(this.faultClock);

    // Initialize device models from topology
    this.deviceModelManager.initFromTopology(config.topology);
    // 接线钥匙联锁配置（与 BrowserSimulation 保持一致）
    if (config.topology.keys?.length) {
      this.deviceModelManager.initKeyInterlocks(config.topology.keys);
    }

    // Initialize state from topology
    this.stateStore.initFromTopology(config.topology);

    // Apply scenario initial state
    if (this.scenario.initState) {
      this.stateStore.applyScenarioState(this.scenario.initState);
    }
    // 初态确定后再建立柜内机构状态（B-01）：机构位置必须与断路器位置一致
    this.stateStore.initCabinets();
    if (this.safetyRuntime) {
      const state = this.stateStore.getState(); state.safety = this.safetyRuntime.initialState(this.configurationDigest); this.stateStore.setState(state);
    }

    // Calculate initial power flow
    this.recalculatePowerFlow();

    // I5-03/04：服务引擎在初态潮流之后建立（首次见电语义正确）
    if (config.serviceMap) {
      this.services = new ServiceEngine(config.serviceMap, { now: () => this.simNow(), schedule: (delay, task) => this.scheduleTask(delay, task) }, () => this.stateStore.getState(), branchId => this.withDerived({ kind: 'SERVICE_RECOVERED', serviceId: branchId }, () => {}, this.taskCauses.services[branchId]));
      this.services.observe(this.stateStore.getState());
      this.refreshServices(this.stateStore.getState());
    }

    this.initialState = this.stateStore.getState();

    // Initialize event queue
    this.eventQueue = [...this.scenario.events];
    this.score = this.scenario.scoring.startScore;
    this.assessment = new AssessmentEngine({ ...this.scenario.scoring });
    this.generatorProcess = new GeneratorProcess({
      clock: { now: () => this.simNow(), schedule: (delay, task) => this.scheduleTask(delay, task) },
      getState: () => this.stateStore.getGeneratorState(),
      commit: (state, origin) => {
        const commit = () => { this.executeActionInternal({ type: 'SOURCE_CHANGE', payload: { gen: state } }, 'SYSTEM'); };
        if (origin === 'TIMER') this.withDerived(state.phase === 'READY' ? { kind: 'GENERATOR_READY' }
          : { kind: 'GENERATOR_PHASE_CHANGED', phase: state.phase, ...(state.failureReason ? { failureReason: state.failureReason } : {}) }, commit, this.taskCauses.generator);
        else commit();
      }
    }, { readyDelayMs: this.scenario.parameters.gen_start_delay_ms ?? 10000, ...this.scenario.generatorPolicy });
    this.course = this.scenario.course ? new CourseRunner(this.scenario.course, this.mode,
      { now: () => this.simNow(), schedule: (delay, task) => this.scheduleTask(delay, task) }, {
        getState: () => this.getState(), isPaused: () => this.controlPaused,
        getCaseFields: id => this.scenario.diagnosticCase?.materialsId===id ? {...this.caseRuntime?.getState()} : undefined,
        getTeachingFields: id => this.teachingRuntime?.getModelFields(id),
        getDiagnosticFields: id => this.getDiagnosticRuntime()?.getProgress(id),
        getServiceFields: id => { const value = this.services?.getViews().find(service => service.branchId === id); return value ? { ...value } : undefined; },
        getSafetyFields: (kind, id) => this.getSafetyFields(kind, id, this.mode === 'demo' ? 'SCRIPT' : 'TRAINEE'),
        isCheckValid: id => this.procedure?.isEvidenceValid(id) ?? false,
        dispatchInput: input => this.executeCourseInput(input), isComplete: () => this.completionRequirementsMet(),
        onChange: () => { this.recordSummaryCheckpoint(); this.onStateChange?.(this.getState()); }
      }) : null;
    for (const initial of this.scenario.diagnostics?.initialFaults ?? []) {
      if(!this.scenario.diagnostics?.enabled || !['controlPower','chargeMotor','protection'].includes(initial.kind) || !this.getState().breakers[initial.deviceId]) throw new Error('diagnostics.initialFaults: 未知设备或故障类型');
      const id=`initial:${initial.deviceId}:${initial.kind}`;
      this.faults.registerFault({id,title:'教学设备异常',symptom:'设备出现异常现象，请检查并判断',target:initial.kind==='protection'?'deviceState':initial.kind,targetId:initial.deviceId,checks:['observe-indicator','check-control-power','read-protection','confirm-position'],mode:'persist'});
      this.faults.inject({faultId:id,operator:'COURSE'},this.stateStore.getVersion());
    }
    if(this.scenario.teachingMeasurements?.enabled) {
      if(!this.teachingDefinitions?.scenes.some(s=>s.sceneId===this.scenario.id))throw new Error('teachingMeasurements: 缺少课程模型');
      this.teachingRuntime=new TeachingMeasurementRuntime(this.teachingDefinitions,this.scenario.id,{getState:()=>this.getState(),getSimTime:()=>this.simNow()});
    }
    if(this.scenario.diagnosticCase) {
      if(!this.caseMaterials || this.caseMaterials.id!==this.scenario.diagnosticCase.materialsId) throw new Error('caseMaterials: 材料缺失或ID不匹配');
      this.caseRuntime=new CaseDiagnosticEngine(this.caseMaterials,this.scenario.diagnosticCase.seed,this.scenario.diagnosticCase.requiredPhysicalEndpoint?{...this.scenario.diagnosticCase.requiredPhysicalEndpoint,getEndpoint:()=>{const requirement=this.scenario.diagnosticCase!.requiredPhysicalEndpoint!;const progress=this.getDiagnosticRuntime()?.getProgress(requirement.targetId);return {targetId:requirement.targetId,endpoint:progress?.endpoint,verified:progress?.verified===true};}}:undefined);
    }
    this.recordingSeed = this.captureSession(false);
  }

  /**
   * Start the scenario
   */
  dispatchInput(input: Extract<SessionInput, { kind: 'COMMAND' | 'START_GENERATOR' | 'PROTECTION_SIGNAL' | 'SESSION_CONTROL' | 'COURSE_CONTROL' | 'ADVANCE_TIME' | 'TAKE_CHECKPOINT' | 'ROLLBACK_SESSION' | 'RESTORE_BOUNDARY' }>, operator?: OperatorType): ActionResult;
  dispatchInput(input: Extract<SessionInput, { kind: 'SUBMIT_CHECK' }>, operator?: OperatorType): SubmitCheckResult;
  dispatchInput(input: Extract<SessionInput, { kind: 'FAULT_INJECT' | 'FAULT_CHECK' | 'FAULT_CLEAR' | 'NOTIFY' | 'SERVICE_CONFIRM' | 'SERVICE_RESTART' | 'DIAGNOSTIC' | 'CASE_DIAGNOSTIC' | 'TEACHING_OBSERVE' | 'TEACHING_SETTING' }>, operator?: OperatorType): TeachingResult;
  dispatchInput(input: SessionInput, operator?: OperatorType): ActionResult | SubmitCheckResult | TeachingResult;
  dispatchInput(input: SessionInput, operator: OperatorType = 'TRAINEE'): ActionResult | SubmitCheckResult | TeachingResult {
    if(this.sessionEvents.length>=24000) {
      this.recordingStatus='LEGACY_LOG_INCOMPLETE';this.controlPaused=true;if(this.clock instanceof SessionClock)this.clock.pause();
      return {success:false,allowed:false,status:'REJECTED',reasonCode:'SESSION_HISTORY_CAPACITY',message:'会话审计已达24000条上限，已暂停。请导出存档并新建会话；拒绝后的输入不计入完整重放。'};
    }
    const sessionClock = this.clock instanceof SessionClock ? this.clock : undefined;
    const clockTransaction = !!sessionClock && this.dispatchClockDepth === 0;
    if (clockTransaction) {
      const wasPaused = sessionClock!.isPaused();
      sessionClock!.pause(); // 先结算输入之前的自然时间与到期任务，再冻结本次迁移。
      this.controlPaused = wasPaused;
      this.controlSpeed = sessionClock!.getSpeed();
      this.dispatchClockDepth += 1;
    }
    try {
    const envelope: SessionEvent = {
      protocolVersion: EVENT_PROTOCOL_VERSION, sessionId: this.eventSessionId,
      eventId: `${this.eventSessionId}:${this.eventSequence + 1}`, sequence: this.eventSequence + 1, branchEpoch: this.branchEpoch,
      simTimeMs: this.simNow(), configVersion: this.configVersion, configDigest: this.configurationDigest,
      operator, origin: 'EXTERNAL', event: JSON.parse(JSON.stringify(input)) as SessionInput,
      ...(input.kind === 'COMMAND' && input.action.commandId ? { commandId: input.action.commandId } : (input.kind === 'PROTECTION_SIGNAL' || input.kind === 'DIAGNOSTIC' || input.kind === 'CASE_DIAGNOSTIC' || input.kind === 'TEACHING_OBSERVE' || input.kind === 'TEACHING_SETTING') && input.commandId ? { commandId: input.commandId } : {})
    };
    try { validateEventEnvelope(envelope, { operator, sessionId: this.eventSessionId, configDigest: this.configurationDigest }); }
    catch (error) {
      this.recordingStatus = 'LEGACY_LOG_INCOMPLETE';
      const message = error instanceof Error ? error.message : String(error);
      if (input.kind === 'SUBMIT_CHECK') return { accepted: false, reasonCode: 'UNKNOWN_STEP', message };
      return { success: false, allowed: false, status: 'REJECTED', reasonCode: 'INVALID_SESSION_INPUT', error: message, message };
    }
    const previousIndex = this.inputStartIndex, previousKind = this.rootInputKind;
    this.inputStartIndex = this.sessionEvents.length; this.rootInputKind = input.kind;
    this.sessionEvents.push(envelope); this.eventSequence += 1;
    const previous = this.currentCauseId; this.currentCauseId = envelope.eventId;
    this.teachingRuntime?.sync();
    const beforeScore = this.score, beforeVersion = this.stateStore.getVersion();
    try {
      const result = this.routeInput(input, operator);
      this.teachingRuntime?.sync();
      if(this.scenario.teachingMeasurements?.serviceBindings?.length)this.refreshServices(this.getState());
      this.diagnosticRuntime?.refreshFacts();
      envelope.result = this.eventResult(result);
      if(envelope.result.status==='COMMITTED')this.course?.acknowledgeCommittedInput(input);
      this.course?.observe();
      this.onStateChange?.(this.getState());
      const stored = this.sessionEvents.find(event => event.eventId === envelope.eventId);
      if (stored) stored.result = envelope.result;
      if (envelope.result.status === 'COMMITTED' || envelope.result.status === 'CANCELLED' || beforeScore !== this.score || beforeVersion !== this.stateStore.getVersion()) this.recordSummaryCheckpoint();
      return result;
    } catch (error) {
      envelope.result = { status: 'ERROR', reasonCode: 'INPUT_EXECUTION_ERROR' };
      this.recordSummaryCheckpoint();
      throw error;
    } finally { this.currentCauseId = previous; this.inputStartIndex = previousIndex; this.rootInputKind = previousKind; }
    } finally {
      if (clockTransaction) {
        this.dispatchClockDepth -= 1;
        if (!this.controlPaused) sessionClock!.resume();
      }
    }
  }

  private routeInput(input: SessionInput, operator: OperatorType): ActionResult | SubmitCheckResult | TeachingResult {
    if(this.sessionEvents.length>=22000 && (input.kind==='TEACHING_OBSERVE' || input.kind==='DIAGNOSTIC' && (input.operation==='OBSERVE' || input.operation==='SUBMIT')))return {success:false,status:'REJECTED',reasonCode:'OBSERVATION_HISTORY_CAPACITY',message:'已达到新增检查的会话容量，保留既有证据与后续处置空间，请完成安全交接后导出。'};
    switch (input.kind) {
      case 'TEACHING_SETTING': {
        if(!this.teachingRuntime || this.controlPaused || !(operator==='TRAINEE' || operator==='SCRIPT' && this.mode==='demo'))return {success:false,message:'当前身份、模式或会话状态不允许教学操作',reasonCode:'TEACHING_OPERATION_DENIED'};
        if(input.commandId && this.seenCommandIds.has(input.commandId))return {success:true,status:'DUPLICATE',message:'重复操作未再次提交'};
        const control=this.scenario.teachingMeasurements?.controls?.find(item=>item.modelId===input.modelId && item.settingIds.includes(input.settingId));
        if(!control)return {success:false,message:'本课程未声明此教学档位',reasonCode:'TEACHING_SETTING_UNDECLARED'};
        const previous=this.diagnosticOperator; this.diagnosticOperator=operator;
        try {
          const permission=control.kind==='MAINTENANCE'?this.getDiagnosticPermission(control.targetId):undefined;
          if(permission && (!permission.permit || !permission.isolated || !permission.access))return {success:false,message:'教学维修需有效操作票、隔离验电及授权访问',reasonCode:'TEACHING_MAINTENANCE_REQUIRED'};
          const commitDisposition=this.getDiagnosticRuntime()?.prepareTeachingDisposition(control.targetId,input.modelId,input.settingId);
          try {this.teachingRuntime.applyVirtualSetting(input.modelId,input.settingId);}catch(error){return {success:false,message:error instanceof Error?error.message:String(error),reasonCode:'INVALID_TEACHING_SETTING'};}
          if(permission?.permitId) {const state=this.getState();if(state.safety?.enabled){state.safety.permits[permission.permitId].consumedByCommandId=input.commandId??this.currentCauseId;this.stateStore.setState(state);}}
          commitDisposition?.();
          if(input.commandId)this.seenCommandIds.add(input.commandId);
          return {success:true,status:'COMMITTED',message:'已提交声明的教学操作；仍需新观测与终态复核'};
        } finally {this.diagnosticOperator=previous;}
      }
      case 'TEACHING_OBSERVE': {
        if(!this.teachingRuntime || this.controlPaused)return {success:false,message:'模型未启用或会话暂停'};
        if(input.commandId && this.seenCommandIds.has(input.commandId))return {success:true,status:'DUPLICATE',message:'重复观测未再次记录'};
        const data=this.teachingRuntime.read(input.pointId);if(!data)return {success:false,message:'测点不存在'};
        if(input.commandId)this.seenCommandIds.add(input.commandId);return {success:true,message:data.quality==='VALID'?'教学观测已记录':'已记录未知观测，不能用于证明正常',data};
      }
      case 'CASE_DIAGNOSTIC': {
        if(!this.caseRuntime || this.controlPaused)return {success:false,message:'案例未加载或会话暂停'};
        if(input.commandId && this.seenCommandIds.has(input.commandId)) return {success:true,status:'DUPLICATE',message:'重复请求未再次执行'};
        if(input.commandId)this.seenCommandIds.add(input.commandId);
        if(input.operation==='READ'){const data=this.caseRuntime.read(input.reportId);return {success:true,message:'材料已阅读',data};}
        const data=this.caseRuntime.submit(input.conclusion);return {success:data.reportAccepted??data.passed,status:'COMMITTED',message:data.passed?'案例判断与安全交接通过':data.reportAccepted?'报告已接受，实体安全终点未完成':data.feedback.join('；'),data};
      }
      case 'DIAGNOSTIC': return this.runDiagnostic(input, operator);
      case 'COMMAND': return this.executeActionInternal(input.action, operator);
      case 'PROTECTION_SIGNAL': return this.executeActionInternal({ type: 'BREAKER_TRIP', breakerId: input.deviceId, source: 'PROTECTION', ...(input.commandId ? { commandId: input.commandId } : {}) }, 'SYSTEM');
      case 'SUBMIT_CHECK': return this.submitCheckInternal(input.checkId);
      case 'FAULT_INJECT': return this.injectDeviceFaultInternal(input.deviceId, input.faultKind, operator);
      case 'FAULT_CHECK': return this.checkDeviceFaultInternal(input.deviceId, input.checkId);
      case 'FAULT_CLEAR': return this.clearDeviceFaultInternal(input.deviceId, operator);
      case 'NOTIFY': return this.triggerInternal(input.notificationId, operator);
      case 'START_GENERATOR': {const declared=this.scenario.generatorPolicy?.readyDelayMs??this.scenario.parameters.gen_start_delay_ms??10000;if(this.mode==='exam'&&operator==='TRAINEE'&&input.delayMs!==undefined&&input.delayMs!==declared)return {success:false,allowed:false,status:'REJECTED',reasonCode:'TIMING_OVERRIDE_FORBIDDEN',error:'考核启动按本课既定时序，不能改写启动延时'};return this.startGeneratorInternal(input.delayMs);}
      case 'SERVICE_CONFIRM': case 'SERVICE_RESTART': {
        if (!this.services) return { success: false, status: 'REJECTED', reasonCode: 'NO_SERVICE_RUNTIME', message: '未配置物业服务运行时' };
        const previousCause = this.taskCauses.services[input.serviceId];
        if (this.currentCauseId) this.taskCauses.services[input.serviceId] = this.currentCauseId;
        const serviceAction=input.kind==='SERVICE_CONFIRM'?'CONFIRM' as const:'RESTART' as const;
        const prepared=(this.scenario.diagnostics?.enabled?this.scenario.diagnostics.serviceBindings??[]:[]).filter(b=>b.serviceId===input.serviceId).map(b=>this.getDiagnosticRuntime()?.prepareServiceAction(b.targetId,serviceAction));
        const restartBindings=(this.scenario.teachingMeasurements?.serviceBindings??[]).filter(binding=>binding.serviceId===input.serviceId);
        if(input.kind==='SERVICE_RESTART' && restartBindings.some(binding=>{const model=this.teachingDefinitions?.scenes.find(scene=>scene.sceneId===this.scenario.id)?.models.find(model=>model.id===binding.modelId);const sample=model?this.teachingRuntime?.peek(model.pointId,model.targetId):undefined;return !this.teachingRuntime?.canManualRestart(binding.modelId) || !model || model.kind!=='TRACE' || !model.loadResponse || sample?.quality!=='VALID' || typeof sample.value!=='number' || sample.value/model.profile.referenceV<model.loadResponse.minimumPu;}))return {success:false,status:'REJECTED',message:'当前教学电压或负荷响应未知，不能重启'};
        const result = input.kind === 'SERVICE_CONFIRM' ? this.services.confirm(input.serviceId) : this.services.restart(input.serviceId);
        if(result.status==='COMMITTED') {
          if(input.kind==='SERVICE_RESTART') for(const binding of restartBindings) if(this.teachingRuntime?.peekLoadResponse(binding.modelId)?.profile.restart==='MANUAL')this.teachingRuntime.applyVirtualSetting(binding.modelId,'manual-restart');
          for(const commit of prepared)commit?.();
        }
        if (result.status !== 'COMMITTED') {
          if (previousCause) this.taskCauses.services[input.serviceId] = previousCause;
          else delete this.taskCauses.services[input.serviceId];
        }
        this.onStateChange?.(this.getState()); return result;
      }
      case 'COURSE_CONTROL': {
        if (!this.course) return { success: false, allowed: false, status: 'REJECTED', reasonCode: 'NO_COURSE', error: '当前场景没有课程定义' };
        if (input.control === 'PLAY' && this.mode !== 'demo') return { success: false, allowed: false, status: 'REJECTED', reasonCode: 'MODE_FORBIDDEN', error: '当前模式不允许自动演示' };
        if (this.currentCauseId && input.control !== 'PAUSE') this.taskCauses.course = this.currentCauseId;
        if (input.control === 'PLAY') this.course.play();
        if (input.control === 'PAUSE') this.course.pause();
        if (input.control === 'ADVANCE') this.course.advance();
        if (input.control === 'SET_DELAY') this.course.setDelay(input.delayMs);
        return { success: true, allowed: true, status: 'COMMITTED' };
      }
      case 'TAKE_CHECKPOINT': this.createCheckpoint(); return { success: true, allowed: true, status: 'COMMITTED' };
      case 'ROLLBACK_SESSION': {
        const id = input.checkpointId ?? this.checkpoints[this.checkpoints.length - 1]?.id ?? '';
        const success = this.restoreCheckpointInternal(id, operator);
        return { success, allowed: success, status: success ? 'COMMITTED' : 'REJECTED', ...(success ? {} : { reasonCode: 'ROLLBACK_DENIED' }) };
      }
      case 'RESTORE_BOUNDARY': {
        this.controlPaused = input.paused; this.controlSpeed = input.speed;
        if (this.skipRestoreBoundaryEffect) this.skipRestoreBoundaryEffect = false;
        else this.restoreSession({ ...this.captureSession(true), clock: { paused: input.paused, speed: input.speed } }, { recordBoundary: false });
        return { success: true, allowed: true, status: 'COMMITTED' };
      }
      case 'ADVANCE_TIME': {
        if (!(this.clock instanceof ManualClock) && !(this.clock instanceof SessionClock && this.scenario.teachingMeasurements?.enabled && this.scenario.course?.steps.some(step=>step.instructions.some(instruction=>instruction.input?.kind==='ADVANCE_TIME'&&instruction.input.durationMs===input.durationMs)))) return { success: false, allowed: false, status: 'REJECTED', reasonCode: 'CLOCK_NOT_MANUAL', error: '当前时钟不支持手动推进' };
        if (this.controlPaused) return { success: true, allowed: true, status: 'NO_CHANGE', noChange: true };
        (this.clock as ManualClock|SessionClock).advance(input.durationMs);
        return { success: true, allowed: true, status: 'COMMITTED' };
      }
      case 'SESSION_CONTROL': {
        switch (input.control) {
          case 'START': this.startInternal(); this.course?.start(); this.controlPaused = false; if (this.clock instanceof SessionClock && !this.dispatchClockDepth) this.clock.start(); break;
          case 'PAUSE': if (this.clock instanceof SessionClock) this.clock.pause(); this.controlPaused = true; break;
          case 'RESUME': if (this.clock instanceof SessionClock && !this.dispatchClockDepth) this.clock.resume(); this.controlPaused = false; break;
          case 'STOP': this.stopInternal(); break;
          case 'SET_SPEED': this.controlSpeed = Math.max(0.1, input.speed); if (this.clock instanceof SessionClock) this.clock.setSpeed(input.speed); break;
        }
        return { success: true, allowed: true, status: 'COMMITTED' };
      }
    }
  }

  private eventResult(result: ActionResult | SubmitCheckResult | TeachingResult): EventResult {
    if ('accepted' in result) return { status: result.accepted ? 'COMMITTED' : 'REJECTED', ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}) };
    return { status: result.status ?? (result.success ? 'COMMITTED' : 'REJECTED'), ...('reasonCode' in result && result.reasonCode ? { reasonCode: result.reasonCode } : {}) };
  }

  private withDerived(event: DerivedEvent, effect: () => void | ActionResult | SubmitCheckResult | TeachingResult, causeId = this.currentCauseId): void {
    if(this.sessionEvents.length>=24000){this.recordingStatus='LEGACY_LOG_INCOMPLETE';this.controlPaused=true;if(this.clock instanceof SessionClock)this.clock.pause();return;}
    if (!causeId || !this.sessionEvents.some(e => e.eventId === causeId)) {
      this.recordingStatus = 'LEGACY_LOG_INCOMPLETE'; effect(); return;
    }
    const sequence = ++this.eventSequence;
    const envelope: SessionEvent = { protocolVersion: EVENT_PROTOCOL_VERSION, sessionId: this.eventSessionId,
      eventId: `${this.eventSessionId}:${sequence}`, sequence, branchEpoch: this.branchEpoch, simTimeMs: this.simNow(),
      configVersion: this.configVersion, configDigest: this.configurationDigest,
      operator: 'SYSTEM', origin: 'DERIVED', causeId, event, result: { status: 'COMMITTED' } };
    this.sessionEvents.push(envelope);
    const previous = this.currentCauseId; this.currentCauseId = envelope.eventId;
    try { this.teachingRuntime?.sync();const result = effect();this.teachingRuntime?.sync();if(this.scenario.teachingMeasurements?.serviceBindings?.length)this.refreshServices(this.getState());this.diagnosticRuntime?.refreshFacts(); if (result) envelope.result = this.eventResult(result); this.course?.observe(); this.recordSummaryCheckpoint(); this.onStateChange?.(this.getState()); } finally { this.currentCauseId = previous; }
  }

  private executeCourseInput(input: SessionInput): ActionResult | SubmitCheckResult | TeachingResult {
    if (input.kind === 'COMMAND') input = { ...input, action: { ...input.action,
      commandId: `${input.action.commandId ?? 'course'}:sequence:${this.eventSequence + 1}${this.recordingStatus === 'LEGACY_LOG_INCOMPLETE' ? `:branch:${this.operationEpoch}` : ''}` } };
    let result: ActionResult | SubmitCheckResult | TeachingResult = { success: false, allowed: false, status: 'ERROR', error: '课程输入未执行' };
    this.withDerived({ kind: 'COURSE_INPUT', input }, () => { result = this.routeInput(input, 'SCRIPT'); return result; });
    return result;
  }

  private evidenceValidity(): Record<string, boolean> {
    return Object.fromEntries(this.procedure?.getSteps().map(step => [step.id, this.procedure!.isEvidenceValid(step.id)]) ?? []);
  }

  private recordSummaryCheckpoint(): void {
    // Keep every event for replay, while long sessions use sparse bounded comparison snapshots.
    if(this.eventSequence>256 && this.eventSequence%128!==0)return;
    const summary = buildSessionSummary(this.captureSession(false), this.scenario, this.evidenceValidity());
    const item = { afterSequence: this.eventSequence, summary };
    const existing = this.recordedCheckpoints.findIndex(c => c.afterSequence === item.afterSequence);
    if (existing >= 0) this.recordedCheckpoints[existing] = item; else this.recordedCheckpoints.push(item);
    const limit=this.eventSequence>256?4:32;
    if (this.recordedCheckpoints.length > limit) this.recordedCheckpoints.splice(0, this.recordedCheckpoints.length - limit);
  }

  getSessionEvents(): SessionEvent[] { return structuredClone(this.sessionEvents); }
  getSessionSummary(): SessionStableSummary { return buildSessionSummary(this.captureSession(false), this.scenario, this.evidenceValidity()); }
  getRecordingStatus(): 'COMPLETE' | 'LEGACY_LOG_INCOMPLETE' { return this.recordingStatus; }

  /** 记录服务计时因果，刷新自身仍由既有服务状态机执行。 */
  private refreshServices(state: GlobalState): void {
    for(const binding of this.scenario.teachingMeasurements?.serviceBindings??[]) {
      const response=this.teachingRuntime?.peekLoadResponse(binding.modelId);
      if(response && ['DROPPED','PENDING_MANUAL_RESTART'].includes(response.status))this.services?.requireRecovery(binding.serviceId);
    }

    if (!this.services) return;
    const before = this.services.exportState();
    this.services.refresh(state);
    for (const service of this.services.exportState()) if (service.status === 'PENDING_RECOVERY') {
      const old = before.find(s => s.branchId === service.branchId);
      if ((old?.status !== 'PENDING_RECOVERY' || old.fedByCache !== service.fedByCache) && this.currentCauseId) this.taskCauses.services[service.branchId] = this.currentCauseId;
    }
  }

  start(): void { this.dispatchInput({ kind: 'SESSION_CONTROL', control: 'START' }, 'SYSTEM'); }

  private startInternal(): void {
    if (this.isRunning) return;
    this.startTime = this.simNow();
    this.isRunning = true;

    // Process immediate events (T+0)
    this.processImmediateEvents();

    // Schedule delayed events
    this.scheduleDelayedEvents();

    console.log('[ScenarioRunner] Session started');
  }

  private simNow(): number { return this.captureNow ?? (this.clock.now() + this.simTimeOffset); }

  /** 恢复代次隔离：即使底层已取消的回调仍被投递，也不能写入新分支。 */
  private scheduleTask(delayMs: number, task: () => void): ClockHandle {
    const epoch = this.operationEpoch, causeId = this.currentCauseId;
    return this.clock.schedule(delayMs, () => {
      if (epoch !== this.operationEpoch) return;
      const previous = this.currentCauseId; this.currentCauseId = causeId;
      try { task(); } finally { this.currentCauseId = previous; }
    });
  }
  private safetySnapshotState(): GlobalState {
    const now=this.simNow();
    const state = this.stateStore.getState();
    if (state.safety?.enabled) for (const task of state.safety.pendingTasks) {
      const timer = this.safetyTasks.get(task.id); if (timer) task.remainingMs = Math.max(0, timer.at - now);
    }
    return state;
  }
  private syncSafetyTasks(): void {
    const state = this.stateStore.getState(), pending = state.safety?.enabled ? state.safety.pendingTasks : [];
    for (const [id, timer] of this.safetyTasks) if (!pending.some(task => task.id === id)) { timer.handle.cancel(); this.safetyTasks.delete(id); }
    for (const task of pending) if (!this.safetyTasks.has(task.id)) {
      const at = this.simNow() + task.remainingMs;
      const handle = this.scheduleTask(task.remainingMs, () => {
        this.safetyTasks.delete(task.id);
        this.withDerived({ kind: 'SAFETY_TASK_COMPLETED', taskId: task.id }, () => {
          const result = this.executeActionInternal(task.action, task.operator, task.id);
          if (!result.success) {
            // 条件变化使到位提交失败：显式保留机构未知/证据未完成，不能伪装到位。
            const interrupted = this.stateStore.getState(), safety = interrupted.safety;
            if (safety?.enabled) {
              safety.pendingTasks = safety.pendingTasks.filter(item => item.id !== task.id);
              if (task.kind === 'EARTHING_MOTION') { const fact = safety.earthingDevices[task.targetId]; fact.position = 'UNKNOWN'; fact.auxiliaryPosition = 'UNKNOWN'; delete fact.motion; if(fact.handle==='TURNING')fact.handle='INSERTED'; fact.revision++; }
              if (task.kind === 'DOOR_MOTION') { const fact = safety.compartments[task.targetId]; fact.door = 'UNKNOWN'; fact.revision++; }
              if (task.kind === 'VOLTAGE_TEST') { const tool = safety.voltageTools[task.targetId]; tool.preCheck = 'NOT_DONE'; tool.postCheck = 'NOT_DONE'; tool.ownerId = null; tool.regionId = null; tool.revision++; }
              this.stateStore.setState(interrupted);
            }
          }
          return result;
        }, task.causeId);
      });
      this.safetyTasks.set(task.id, { handle, at });
    }
    this.syncSafetyExpiry();
  }
  private syncSafetyExpiry(): void {
    const deadline = this.safetyRuntime?.nextExpiry(this.stateStore.getState());
    if (deadline?.at === this.safetyExpiry?.at) return;
    this.safetyExpiry?.handle.cancel(); this.safetyExpiry = undefined;
    if (!deadline) return;
    const handle = this.scheduleTask(Math.max(0, deadline.at - this.simNow()), () => {
      this.safetyExpiry = undefined;
      const expired = this.safetyRuntime!.expire(this.stateStore.getState(), this.simNow());
      if (expired.referenceIds.length) this.withDerived({ kind: 'SAFETY_EVIDENCE_EXPIRED', referenceIds: expired.referenceIds }, () => { this.stateStore.setState(expired.state); }, deadline.causeId);
      this.syncSafetyExpiry();
    });
    this.safetyExpiry = { handle, at: deadline.at };
  }

  /**
   * Clear all event timers
   */
  private clearAllTimers(): void {
    this.safetyExpiry?.handle.cancel(); this.safetyExpiry = undefined;
    if (this.safetyTasks.size) {
      const state = this.safetySnapshotState(); this.stateStore.setState(state);
      for (const task of this.safetyTasks.values()) task.handle.cancel(); this.safetyTasks.clear();
    }
    for (const timer of this.eventTimers.values()) {
      timer.cancel();
    }
    this.eventTimers.clear();
    this.eventDueAt.clear();
    for (const task of this.rechargeTasks.values()) task.handle.cancel();
    this.rechargeTasks.clear();
    this.generatorProcess?.dispose();
  }

  /**
   * Process immediate events (T+0)
   */
  private processImmediateEvents(): void {
    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;

      if (event.at === 'T+0' && event.type !== 'EXTERNAL_TRIGGER') {
        this.triggerEvent(event);
      }
    }
  }

  /**
   * Schedule delayed events using real timers
   * startOnTrigger 事件不在场景启动时调度，等待对应外部触发后再计时
   */
  private scheduleDelayedEvents(): void {
    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;
      if (event.type === 'EXTERNAL_TRIGGER') continue;
      if (event.startOnTrigger) continue;

      this.scheduleEventWithDelay(event);
    }
  }

  /**
   * 以外部触发时刻为起点调度带 startOnTrigger 的延时事件
   */
  private scheduleEventsAfter(triggerName: string): void {
    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;
      if (event.type === 'EXTERNAL_TRIGGER') continue;
      if (event.startOnTrigger !== triggerName) continue;

      this.scheduleEventWithDelay(event);
    }
  }

  private scheduleEventWithDelay(event: ScenarioEvent): void {
    // Check if event has a delay parameter
    if (event.afterParam && this.scenario.parameters[event.afterParam]) {
      const delay = this.scenario.parameters[event.afterParam];

      if (this.currentCauseId) this.taskCauses.scenario[event.id] = this.currentCauseId;
      const handle: ClockHandle = this.scheduleTask(delay, () => {
        if (this.isRunning && !this.triggeredEvents.has(event.id)) {
          this.triggerEvent(event);
        }
      });

      this.eventTimers.set(event.id, handle);
      this.eventDueAt.set(event.id, this.simNow() + delay);
      console.log(`[ScenarioRunner] Fact scheduled after ${delay}ms`);
    } else if (event.startOnTrigger) {
      // 以触发为起点但无延时参数：立即触发
      this.triggerEvent(event);
    }
  }

  /**
   * Process events that are scheduled to occur (for manual tick mode)
   * This is useful for testing or when not using real-time timers
   */
  tick(): void {
    if (!this.isRunning) return;

    const elapsed = this.simNow() - this.startTime;

    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;
      if (event.type === 'EXTERNAL_TRIGGER') continue;
      if (event.startOnTrigger) continue; // 等待外部触发，不按场景时钟调度

      if (event.afterParam && this.scenario.parameters[event.afterParam]) {
        const delay = this.scenario.parameters[event.afterParam];
        if (elapsed >= delay) {
          this.triggerEvent(event);
        }
      }
    }
  }

  /**
   * Trigger an external event (e.g., instructor triggers "GRID_RESTORED")
   * 同时调度以该触发为起点的延时事件（startOnTrigger）
   */
  trigger(triggerName: string, operator: OperatorType = 'SYSTEM'): void {
    if (this.currentCauseId) { this.triggerInternal(triggerName, operator); return; }
    this.dispatchInput({ kind: 'NOTIFY', notificationId: triggerName }, operator);
  }

  private triggerInternal(triggerName: string, operator: OperatorType = 'SYSTEM'): TeachingResult {
    if (this.mode === 'exam' && operator !== 'SYSTEM') return { success: false, message: '考核模式禁止学员注入通知', reasonCode: 'MODE_FORBIDDEN' };
    const event = this.eventQueue.find(
      e => e.type === 'EXTERNAL_TRIGGER' && e.triggerName === triggerName
    );

    if (event && !this.triggeredEvents.has(event.id)) {
      this.triggerEvent(event);
      // 以此触发为计时起点的事件，从现在开始延时调度
      this.scheduleEventsAfter(triggerName);
      return { success: true, message: '通知已触发' };
    } else {
      console.warn(`[ScenarioRunner] Unknown or already triggered event: ${triggerName}`);
      return { success: false, message: '通知不存在或已触发', reasonCode: 'UNKNOWN_OR_TRIGGERED_EVENT' };
    }
  }

  /**
   * Trigger a specific event
   */
  private triggerEvent(event: ScenarioEvent): void {
    this.withDerived({ kind: 'SCENARIO_EVENT', scenarioEventId: event.id }, () => this.applyScenarioEvent(event), this.taskCauses.scenario[event.id] ?? this.currentCauseId);
  }

  private applyScenarioEvent(event: ScenarioEvent): void {
    this.triggeredEvents.add(event.id);
    this.eventTimers.get(event.id)?.cancel();
    this.eventTimers.delete(event.id);
    this.eventDueAt.delete(event.id);
    console.log('[ScenarioRunner] Scheduled fact applied');

    // GEN_STOP 无 payload 时按语义停机（原实现直接跳过，导致"停机事件不停机"）
    let payload = event.payload;
    if (!payload && event.type === 'GEN_STOP') {
      payload = { gen: { running: false, ready: false } };
    }

    const requestedGenerator = payload?.gen;
    const startsGenerator = requestedGenerator?.running === true && requestedGenerator.ready === false;
    if (startsGenerator || (requestedGenerator?.ready && (this.generatorProcess.hasPending() || this.stateStore.getGeneratorState().phase === 'FAILED'))) {
      const { gen: _gen, ...rest } = payload!;
      payload = Object.keys(rest).length ? rest : undefined;
    }
    if (event.type === 'GEN_STOP') this.generatorProcess.stop();
    // Apply event payload to state
    if (payload) {
      const currentState = this.stateStore.getState();
      const action: Action = {
        type: 'SOURCE_CHANGE',
        payload
      };

      const newState = reduce(currentState, action);
      this.stateStore.setState(newState);

      // Recalculate power flow
      this.recalculatePowerFlow();
      this.checkObjectives();
      const updated = this.stateStore.getState();
      if (Object.keys(updated.nodes).some(id => updated.nodes[id].energized !== currentState.nodes[id]?.energized || updated.nodes[id].source !== currentState.nodes[id]?.source)) {
        this.lastPowerChangeVersion = this.stateStore.getVersion();
      }
      this.services?.observe(updated);
      this.refreshServices(updated);
      this.generatorProcess.synchronize();
      this.onStateChange?.(this.stateStore.getState());
    }
    if (startsGenerator) {
      if (this.currentCauseId) this.taskCauses.generator = this.currentCauseId;
      this.generatorProcess.start();
    }
  }

  /** 教学情境入口：保护动作与故障持续条件一起进入内核，考核学员无注入权限。 */
  injectDeviceFault(id: string, kind: 'protection' | 'controlPower' | 'chargeMotor', operator: OperatorType = 'TRAINEE'): TeachingResult {
    return this.currentCauseId ? this.injectDeviceFaultInternal(id, kind, operator) : this.dispatchInput({ kind: 'FAULT_INJECT', deviceId: id, faultKind: kind }, operator);
  }
  private injectDeviceFaultInternal(id: string, kind: 'protection' | 'controlPower' | 'chargeMotor', operator: OperatorType): TeachingResult {
    if (this.mode === 'exam' && operator !== 'SYSTEM') return { success: false, message: '考核模式禁止注入情境' };
    if (!this.stateStore.getState().breakers[id]) return { success: false, message: '设备不存在' };
    if (!['protection', 'controlPower', 'chargeMotor'].includes(kind)) return { success: false, message: '未知教学故障类型' };
    this.takeSnapshot();
    const faultId = `teaching:${id}:${kind}`;
    this.faults!.registerFault({ id: faultId, title: `${id} 设备异常`,
      symptom: kind === 'protection' ? '保护动作后不能合闸，需检查设备并排除持续故障' : kind === 'controlPower' ? '远方操作未出现预期动作，请核对指示、模式和操作条件' : '操作后储能状态未出现预期变化，请核对供电、机构和附件条件',
      target: kind === 'protection' ? 'deviceState' : kind, targetId: id, mode: 'persist',
      checks: ['observe-indicator','check-control-power','read-protection','confirm-position'] });
    this.faults!.inject({ faultId, operator: 'INSTRUCTOR' }, this.stateStore.getVersion());
    this.diagnosticRuntime?.refreshFacts();
    if (kind === 'protection') this.executeAction({ type: 'BREAKER_TRIP', breakerId: id, source: 'PROTECTION' }, 'SYSTEM');
    this.recordTeachingEvent({ type: 'FAULT_INJECT', deviceId: id, faultKind: kind }, operator, `${id} 注入教学情境：${kind}`);
    this.onStateChange?.(this.stateStore.getState());
    return { success: true, message: '教学情境已注入，复位不会自动清除持续故障' };
  }
  checkDeviceFault(id: string, check: string): TeachingResult {
    return this.currentCauseId ? this.checkDeviceFaultInternal(id, check) : this.dispatchInput({ kind: 'FAULT_CHECK', deviceId: id, checkId: check });
  }
  private checkDeviceFaultInternal(id: string, check: string): TeachingResult {
    // F-01：未知设备不能返回“检查成功”，否则等于让学员凭空拿到证据
    if (!this.stateStore.getState().breakers[id]) return { success: false, message: `设备不存在: ${id}` };
    if (!check) return { success: false, message: '请指定检查项' };
    if (!['observe-indicator','check-control-power','read-protection','confirm-position'].includes(check)) return { success: false, message: '未知检查项' };
    const active = this.faults!.getRegisteredFaults().filter(d => d.targetId === id && this.faults!.isActive(d.id));
    if (!active.length) {
      const state = this.getState().breakers[id];
      const message = check === 'confirm-position' ? `机构位置：${state.pos}` : check === 'check-control-power' ? `控制供电：${this.deviceModelManager.hasControlPower(id) ? '可用' : '不可用'}` : check === 'read-protection' ? `保护指示：${state.protection_indication ?? '未知'}` : `触头：${state.contact}；储能：${state.spring_energy ?? '未知'}；指示仅供核对，不能证明无电`;
      this.recordTeachingEvent({ type: 'FAULT_CHECK', deviceId: id, checkId: check }, 'TRAINEE', `${id} 现场检查（${check}）：${message}`);
      return { success: true, message };
    }
    const message = active.map(d => this.faults!.runCheck(d.id, check, this.stateStore.getVersion()).result).join('；');
    // F-04：检查结果进入复盘事件流，作为“学员确实诊断过”的证据
    this.recordTeachingEvent({ type: 'FAULT_CHECK', deviceId: id, checkId: check }, 'TRAINEE', `${id} 现场检查（${check}）：${message}`);
    this.onStateChange?.(this.stateStore.getState());
    return { success: true, message };
  }
  clearDeviceFault(id: string, operator: OperatorType = 'TRAINEE'): TeachingResult {
    return this.currentCauseId ? this.clearDeviceFaultInternal(id, operator) : this.dispatchInput({ kind: 'FAULT_CLEAR', deviceId: id }, operator);
  }
  private clearDeviceFaultInternal(id: string, operator: OperatorType): TeachingResult {
    if (this.mode === 'exam' && operator !== 'SYSTEM') return { success: false, message: '考核模式禁止清除情境' };
    if (!this.stateStore.getState().breakers[id]) return { success: false, message: `设备不存在: ${id}` };
    if (operator !== 'SYSTEM') return { success: false, status: 'REJECTED', reasonCode: 'MAINTENANCE_REQUIRED', message: '学员须通过匹配部件的授权处置与复核排故；通用清场仅供教员使用' };
    // F-04：不能靠“点一下清故障”冒充已完成诊断——必须先有至少一项现场检查
    const activeFaults = this.faults!.getRegisteredFaults().filter(d => d.targetId === id && this.faults!.isActive(d.id));
    if (activeFaults.length > 0 && !this.faults!.hasDiagnosticCheck(id)) {
      this.recordTeachingEvent({ type: 'FAULT_CLEAR', deviceId: id }, operator, `${id} 未做现场检查即尝试排除故障，已拒绝`);
      return { success: false, message: '请先完成至少一项现场检查（指示、控制电源、保护记录或位置），再排除持续故障' };
    }
    for (const d of this.faults!.getRegisteredFaults().filter(d => d.targetId === id)) this.faults!.clearFault(d.id, 'INSTRUCTOR');
    this.recordTeachingEvent({ type: 'FAULT_CLEAR', deviceId: id }, operator, `${id} 教员清场（不作为学员诊断或维修完成证据）`);
    this.onStateChange?.(this.stateStore.getState());
    return { success: true, message: '教员已清除教学情境，不计为学员排故；仍须核对机械复位、储能和其他合闸条件' };
  }
  /** F-04：把教学情境操作写入操作日志，供复盘解释（不是设备动作，不进规则与评分） */
  private recordTeachingEvent(action: TeachingLogAction, operator: OperatorType, message: string) {
    const blocked = action.type === 'FAULT_CLEAR' && message.includes('拒绝');
    this.operationLog.push({
      timestamp: Date.now(),
      simTimeMs: this.simNow(),
      action,
      result: blocked ? 'BLOCKED' : 'ALLOWED',
      denyReason: blocked ? message : undefined,
      operator,
      configVersion: this.configVersion,
      changes: [{ field: '说明', before: '—', after: message }],
    });
  }

  getTeachingFields(modelId:string){return this.teachingRuntime?.getModelFields(modelId);}
  getCaseView() {return this.caseRuntime ? {...this.caseRuntime.getReports(),state:this.caseRuntime.getState()} : null;}
  getTeachingView(){return this.teachingRuntime && this.teachingDefinitions ? this.teachingDefinitions.scenes.find(s=>s.sceneId===this.scenario.id)?.models.map(m=>({id:m.id,targetId:m.targetId,pointId:m.pointId,status:this.teachingRuntime!.getModelStatus(m.id),label:this.diagnosticDefinitions?.measurement.points.find(point=>point.id===m.pointId)?.label??m.pointId,reading:this.teachingRuntime!.peek(m.pointId,m.targetId),history:this.teachingRuntime!.getHistory(m.pointId),loadResponse:this.teachingRuntime!.peekLoadResponse(m.id)})) ?? [] : [];}
  getDiagnosticView(targetId: string) { return this.getDiagnosticRuntime()?.getView(targetId) ?? null; }
  isDiagnosticsEnabled(): boolean { return this.scenario.diagnostics?.enabled === true; }
  private getDiagnosticRuntime(): DeviceDiagnosticRuntime | undefined {
    if (!this.scenario.diagnostics?.enabled || !this.faults) return undefined;
    if (!this.diagnosticRuntime || this.diagnosticRuntimeFaults !== this.faults) {
      this.diagnosticRuntimeFaults = this.faults;
      this.diagnosticRuntime = new DeviceDiagnosticRuntime(this.faults, {
        getState: () => this.getState(),
        getContext: (): DiagnosticContext => ({ sessionId: this.eventSessionId, epoch: this.branchEpoch, simTime: this.simNow(), actorId: this.diagnosticOperator.toLowerCase(), dependencies: {}, configDigest: this.configurationDigest }),
        getExternalObservation: (pointId,targetId)=>basicDiagnosticObservation(this.getState(),pointId,targetId) ?? this.teachingRuntime?.read(pointId,targetId),
        getExternalDiagnosticFingerprint: (point,state) => {const basic=basicDiagnosticFingerprint(state,point.id,point.targetId); if(basic!==undefined)return basic;const models=this.teachingDefinitions?.scenes.find(scene=>scene.sceneId===this.scenario.id)?.models.filter(model=>model.pointId===point.id || model.parameterPoints?.some(p=>p.pointId===point.id))??[];return models.map(model=>[model.id,this.teachingRuntime?.getSelectedSetting(model.id),state.nodes[model.nodeId]?.energized,model.energizationDeviceId?state.breakers[model.energizationDeviceId]?.contact:null]);},
        getSafetyObservation: (point, request) => projectSafetyDiagnosticMeasurement(point, request, this.diagnosticSafetyFacts(point, this.diagnosticOperator.toLowerCase())?.projection),
        getSafetyDiagnosticFingerprint: (point, actorId) => this.diagnosticSafetyFacts(point, actorId)?.fingerprint ?? null,
        getServiceStatus: id=> {const bindings=(this.scenario.diagnostics?.serviceBindings??[]).filter(b=>b.targetId===id); const views=bindings.map(b=>this.services?.getViews().find(v=>v.branchId===b.serviceId));return !views.length || views.some(v=>!v) ? undefined : views.every(v=>v!.status==='AVAILABLE') ? 'AVAILABLE' : views.find(v=>v!.status!=='AVAILABLE')!.status;},
        isOperatingConditionReady: (id, actorId) => {
          const action: Action = { type: 'BREAKER_CLOSE', breakerId: id, source: 'MANUAL' };
          const operator: OperatorType = actorId === 'trainee' ? 'TRAINEE' : actorId === 'script' && this.mode === 'demo' ? 'SCRIPT' : 'SYSTEM';
          if (operator === 'SYSTEM' || this.faults?.checkCommand(id, action.type, action.source)) return false;
          return this.executor.check(action, this.getState(), this.safetyContext(action, operator)).result.allowed;
        },
        isTeachingObservationNormal: id => {
          const models=this.teachingDefinitions?.scenes.find(scene=>scene.sceneId===this.scenario.id)?.models.filter(model=>model.targetId===id)??[];
          const bindings=[...(this.scenario.teachingMeasurements?.serviceBindings??[]),...(this.scenario.diagnostics?.serviceBindings??[]).filter(binding=>binding.targetId===id)];return (models.length>0||bindings.length>0) && models.every(model=>{const fields=this.teachingRuntime?.getModelFields(model.id);return fields?.readingQuality==='VALID' && fields.withinTeachingRange===true;}) && bindings.every(binding=>this.services?.getViews().find(view=>view.branchId===binding.serviceId)?.status==='AVAILABLE');
        },
        isTeachingDispositionReady: id => {
          const models=this.teachingDefinitions?.scenes.find(scene=>scene.sceneId===this.scenario.id)?.models.filter(model=>model.targetId===id)??[];
          const services=this.scenario.teachingMeasurements?.serviceBindings??[];
          return models.length>0 && models.every(model=>{const fields=this.teachingRuntime?.getModelFields(model.id);return fields?.readingQuality==='VALID' && fields.withinTeachingRange===true && (!['TRANSFORMER_THERMAL','CONNECTION_THERMAL'].includes(model.kind) || fields.cooling===true || fields.stable===true);}) && services.every(binding=>this.services?.getViews().find(view=>view.branchId===binding.serviceId)?.status==='AVAILABLE');
        },
        prepareExternalIndicatorRepair:(definition,actorId)=>{
          const operator:OperatorType=actorId==='trainee'?'TRAINEE':actorId==='script'&&this.mode==='demo'?'SCRIPT':'SYSTEM';
          const state=this.getState(),time=this.simNow(),epoch=this.operationEpoch,branch=this.branchEpoch,digest=this.configurationDigest;
          const plan=planExternalIndicatorRepair({state,definition:this.diagnosticSafetyDefinition,topology:this.diagnosticTopology,scope:this.scenario.fivePrevention,targetId:definition.targetId,componentId:definition.componentId,profile:this.deviceModelManager.getProfileForDevice(definition.targetId),context:this.safetyContext({type:'VERIFY_DEVICE',deviceId:definition.targetId},operator)});
          if(!plan.ok)return undefined;
          const fingerprint=stateFingerprint(state);let consumed=false;
          return ()=>{if(consumed)return false;consumed=true;if(this.simNow()!==time||this.operationEpoch!==epoch||this.branchEpoch!==branch||this.configurationDigest!==digest||this.diagnosticOperator!==operator||stateFingerprint(this.getState())!==fingerprint)return false;this.stateStore.setState(plan.candidate);this.diagnosticRuntime?.refreshFacts();return true;};
        },
        getControlPower: id => this.deviceModelManager.hasControlPower(id),
        getMaintenanceConditionsForActor: (id,actorId) => {const permission=this.getDiagnosticPermission(id,actorId);return {role:permission.role,conditions:{safeStop:permission.safeStop,permit:permission.permit,isolated:permission.isolated,access:permission.access,handoffRecorded:permission.handoffRecorded,serviceRestored:permission.serviceRestored}};},
        getMaintenanceConditions: id => { const permission = this.getDiagnosticPermission(id); return {role: permission.role, conditions: {safeStop:permission.safeStop,permit:permission.permit,isolated:permission.isolated,access:permission.access,handoffRecorded:permission.handoffRecorded,serviceRestored:permission.serviceRestored}}; },
        clearFault: id => { this.faults!.clearFault(id, 'COURSE'); }
      }, this.diagnosticDefinitions);
    }
    return this.diagnosticRuntime;
  }
  /** Read-only safety facts: an observation never creates or repairs a voltage certificate. */
  private diagnosticSafetyFacts(point: MeasurementPointDefinition, actorId: string): { projection: SafetyDiagnosticProjection; fingerprint: unknown } | undefined {
    const state = this.getState(), safety = state.safety, definition = this.safetyRuntime?.definition, scope = this.scenario.fivePrevention;
    if (!safety?.enabled || !definition || !scope?.enabled || !point.safetyToolId || !point.safetyRegionId) return undefined;
    const toolId = point.safetyToolId, regionId = point.safetyRegionId;
    const toolDefinition = definition.voltageTools.find(item => item.id === toolId), tool = safety.voltageTools[toolId];
    const region = definition.regions.find(item => item.id === regionId);
    const device = definition.devices.find(item => item.mainSwitchId === point.targetId || item.id === point.targetId);
    const operator: OperatorType = actorId === 'trainee' ? 'TRAINEE' : actorId === 'script' && this.mode === 'demo' ? 'SCRIPT' : 'SYSTEM';
    const context = this.safetyContext({ type: 'VOLTAGE_TOOL_PRECHECK', toolId, regionId }, operator);
    const scopeValid = operator !== 'SYSTEM' && !!device && scope.deviceIds.includes(device.id) && scope.regionIds.includes(regionId)
      && device.regionIds.includes(regionId) && !!region && !!toolDefinition && !!tool && toolDefinition.voltageDomainIds.includes(region.voltageDomainId)
      && safety.configDigest === context.configDigest && safety.definitionVersion === definition.version;
    const tests = Object.fromEntries(Object.entries(safety.voltageTests).filter(([, record]) => record.toolId === toolId && record.regionId === regionId && record.actorId === actorId));
    const scoped = { ...safety, voltageTests: tests };
    const latest = Object.values(tests).sort((a,b) => b.startedAt-a.startedAt || b.inspectionSequence-a.inspectionSequence)[0];
    const faults = Object.values(safety.faults).filter(fault => fault.targetId === toolId || definition.voltageTestPoints.some(item => item.id === fault.targetId && item.regionId === regionId));
    const proof = scopeValid && validVoltageEvidence(definition, scoped, regionId, context);
    let status: string = voltageEvidenceStatus(definition, scoped, regionId, context);
    if (!proof && latest?.status === 'FAILED') status = 'FAILED';
    const reliableLive = latest?.status === 'LIVE' && latest.configDigest === context.configDigest && latest.regionRevision === safety.regions[regionId]?.revision
      && latest.toolRevision === (tool?.conditionRevision ?? tool?.revision) && latest.startedAt <= context.simNow
      && !faults.some(fault => fault.active) && Object.values(latest.phaseResults).includes('LIVE');
    if (reliableLive) status = 'LIVE';
    return {
      projection: { toolId, regionId, actorId, scopeValid, ...(tool?.condition === 'SERVICEABLE' || tool?.condition === 'FAULTED' ? { toolCondition: tool.condition } : {}), status,
        ...(reliableLive ? { indication: 'LIVE' } : {}), validVoltageEvidence: proof },
      fingerprint: [scopeValid, safety.configDigest, safety.definitionVersion, tool ?? null, safety.regions[regionId] ?? null, tests, faults, status, proof]
    };
  }
  private getDiagnosticPermission(targetId: string, actorId?:string) {
    const operator:OperatorType=actorId===undefined?this.diagnosticOperator:actorId==='trainee'?'TRAINEE':actorId==='script'&&this.mode==='demo'?'SCRIPT':'SYSTEM';
    return queryDiagnosticPermission({state:this.getState(), definition:this.diagnosticSafetyDefinition, topology:this.diagnosticTopology, scope:this.scenario.fivePrevention, targetId, componentId:this.diagnosticComponent, context:this.safetyContext({type:'VERIFY_DEVICE',deviceId:targetId},operator)});
  }
  private runDiagnostic(input: Extract<SessionInput, {kind:'DIAGNOSTIC'}>, operator: OperatorType): TeachingResult {
    const runtime = this.getDiagnosticRuntime();
    if (!runtime) return { success: false, message: '当前课程未启用正式诊断', reasonCode: 'DIAGNOSTICS_DISABLED' };
    if (this.controlPaused && operator !== 'SCRIPT') return { success: false, message: '会话已暂停', reasonCode: 'SESSION_PAUSED' };
    if (input.commandId && this.seenCommandIds.has(input.commandId)) return {success:true,status:'DUPLICATE',message:'重复请求未再次执行'};
    if (input.commandId) this.seenCommandIds.add(input.commandId);
    const previousOperator=this.diagnosticOperator; this.diagnosticOperator=operator;
    this.diagnosticComponent=input.operation==='MAINTAIN'?input.request.componentId:undefined;
    try { switch (input.operation) {
      case 'OBSERVE': { const data = runtime.observe(input.request); return { success: data.observation.quality === 'VALID', status:'COMMITTED', message: data.observation.message, data }; }
      case 'SUBMIT': { const data = runtime.submit(input.submission); return { success: data.status === 'SUPPORTED', status:'COMMITTED', message: data.status, data }; }
      case 'MAINTAIN': { const permission=this.getDiagnosticPermission(input.request.targetId); const data = runtime.maintain(input.request); if(data.ok && permission.permitId) {const state=this.getState(); if(state.safety?.enabled) {state.safety.permits[permission.permitId].consumedByCommandId=input.commandId??this.currentCauseId;this.stateStore.setState(state);}} return { success: data.ok, message: data.reason, data }; }
      case 'VERIFY': { const data = runtime.verify(input.targetId, input.evidenceIds, input.endpoint); return { success: data.ok, message: data.reason, data }; }
    } } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      if (!['INVALID_DIAGNOSIS_EVIDENCE_REFERENCE','INVALID_DIAGNOSIS_SUBMISSION','UNEXPECTED_DIAGNOSIS_FIELD','INCOMPLETE_OBSERVATION_REQUEST','UNEXPECTED_OBSERVATION_FIELD','HIDDEN_FAULT_REFERENCE'].includes(reason)) throw error;
      return { success: false, status: 'REJECTED', reasonCode: 'INVALID_DIAGNOSTIC_INPUT', message: '诊断请求或证据引用无效，请重新选择本会话的有效证据。' };
    } finally {this.diagnosticOperator=previousOperator;this.diagnosticComponent=undefined;}
  }
  getDeviceSymptoms(id: string) {
    return this.faults!.getRegisteredFaults().filter(d => d.targetId === id && this.faults!.isActive(d.id)).map(d => ({ symptom: d.symptom, checks: d.checks }));
  }

  /**
   * Execute an action
   */
  /**
   * Execute an action（I2-05a：动作管线唯一实现在 ActionExecutor，本方法叠加
   * 快照/操作日志/评分/事件通知等会话关注点）
   */
  executeAction(action: Action, operator: OperatorType = 'TRAINEE'): ActionResult {
    if (this.currentCauseId) return this.executeActionInternal(action, operator);
    if (action.source === 'PROTECTION' && action.type === 'BREAKER_TRIP' && operator === 'SYSTEM') return this.dispatchInput({ kind: 'PROTECTION_SIGNAL', deviceId: action.breakerId, ...(action.commandId ? { commandId: action.commandId } : {}) }, operator);
    if (action.source === 'PROTECTION' || action.type === 'ATS_INTERNAL_COMMIT' || !isKnownActionType(action.type)) {
      // 旧直调没有可验证的外部输入来源；保持管线兼容，但不能声称记录可完整重放。
      this.recordingStatus = 'LEGACY_LOG_INCOMPLETE';
      return this.executeActionInternal(action, operator);
    }
    return this.dispatchInput({ kind: 'COMMAND', action }, operator);
  }

  private executeActionInternal(action: Action, operator: OperatorType = 'TRAINEE', completingTaskId?: string): ActionResult {
    const currentState = this.stateStore.getState();
    if (this.safetyRuntime && operator !== 'SYSTEM' && (action.type === 'SOURCE_CHANGE' || action.source === 'PROTECTION' || action.type === 'ATS_INTERNAL_COMMIT')) return { status: 'REJECTED', success: false, allowed: false, reasonCode: 'SAFETY_EVENT_AUTHORITY', error: '五防课程的外部电源、保护和自动内部事件须由可信系统入口提供。' };

    // 考核模式权限（I3-05 内核侧最小实现）：学员不能注入教员/保护命令
    if (this.mode === 'exam' && operator === 'TRAINEE' &&
        isTeachingInjection(action)) {
      const denied: ActionResult = {
        success: false,
        allowed: false,
        error: '考核模式下学员不能注入教员/保护命令',
        status: 'REJECTED',
        reasonCode: 'MODE_FORBIDDEN'
      };
      this.operationLog.push({
        timestamp: Date.now(),
        simTimeMs: this.simNow(),
        action,
        result: 'BLOCKED',
        denyReason: denied.error,
        status: denied.status,
        reasonCode: denied.reasonCode,
        operator,
        configVersion: this.configVersion
      });
      return denied;
    }

    const effectiveAction = action.type === 'CABINET_CONTROL' ? planCabinet(currentState, action, getCabinetMechanismSpec(this.deviceModelManager.getProfileForDevice(action.deviceId))).inner ?? action : action;
    const deviceId = (effectiveAction as any).breakerId ?? (effectiveAction as any).switchId ?? (effectiveAction as any).deviceId;
    const faultReason = deviceId ? this.faults?.checkCommand(deviceId, effectiveAction.type, effectiveAction.source) : undefined;
    if (faultReason) {
      this.operationLog.push({ timestamp: Date.now(), simTimeMs: this.simNow(), action, result: 'BLOCKED', status: 'REJECTED', reasonCode: 'ACTIVE_FAULT', denyReason: faultReason, operator, configVersion: this.configVersion });
      return { status: 'REJECTED', success: false, allowed: false, reasonCode: 'ACTIVE_FAULT', error: faultReason };
    }

    // 拒绝/无变化操作只保留日志；真正提交之前才保存完整会话检查点。
    let snapshotId: string | undefined;

    // Prepare against current diagnosis, then record only after a real electrical commit.
    const conditionAction = effectiveAction.type === 'BREAKER_CHARGE' || effectiveAction.type === 'CHARGE' ? 'BREAKER_CHARGE' as const
      : effectiveAction.type === 'BREAKER_RESET' || effectiveAction.type === 'RESET_TRIP' ? 'BREAKER_RESET' as const : effectiveAction.type==='KEY_INSERT'?'KEY_INSERT' as const:effectiveAction.type==='SET_CONTROL_MODE'?'SET_CONTROL_MODE' as const:undefined;
    const prepareCondition = () => {
      const previous = this.diagnosticOperator; this.diagnosticOperator = operator;
      try { return conditionAction && deviceId ? this.getDiagnosticRuntime()?.prepareOperatingConditionAction(deviceId, conditionAction) : undefined; }
      finally { this.diagnosticOperator = previous; }
    };
    const commitCondition = prepareCondition();
    const context = this.safetyContext(action, operator);
    const outcome = completingTaskId ? this.executor.completeSafetyTask(completingTaskId, currentState, context) : this.executor.execute(action, currentState, context);
    const result = outcome.result;

    const pushLog = (blocked: boolean, reason?: string, noChange?: boolean) => {
      const next = this.stateStore.getState();
      const id = 'breakerId' in action ? action.breakerId : 'deviceId' in action ? action.deviceId : '';
      const changes: Array<{field:string;before:unknown;after:unknown}> = [];
      for (const field of ['contact','pos','spring_energy','trip_state','protection_indication','tag_LOTO']) {
        const before = (currentState.breakers[id] as any)?.[field], after = (next.breakers[id] as any)?.[field];
        if (before !== after) changes.push({ field, before, after });
      }
      if (action.type === 'CABINET_CONTROL') {
        const before = currentState.cabinets?.[id], after = next.cabinets?.[id];
        for (const field of ['door','keyStage','pulled','strokes','lockPrepared','meterPage']) {
          if ((before as any)?.[field] !== (after as any)?.[field]) changes.push({ field, before: (before as any)?.[field] ?? '初始', after: (after as any)?.[field] });
        }
        // 新柜首次建立时 before 为空、after 为 IDLE：这不是一次阶段变化，不写进复盘差分
        if (before?.racking.phase !== after?.racking.phase && !(before === undefined && after?.racking.phase === 'IDLE')) changes.push({field:'摇架阶段',before:before?.racking.phase ?? 'IDLE',after:after?.racking.phase});
      }
      if (currentState.safety?.enabled && next.safety?.enabled) for (const field of ['isolationDevices','earthingDevices','portableEarths','compartments','keys','voltageTools','voltageTests','verifications','permits','faults','incidents','pendingTasks'] as const) {
        const oldValue = currentState.safety[field], newValue = next.safety[field];
        const beforeMap: Record<string, unknown> = Array.isArray(oldValue) ? Object.fromEntries(oldValue.map(value=>[value.id,value])) : oldValue;
        const afterMap: Record<string, unknown> = Array.isArray(newValue) ? Object.fromEntries(newValue.map(value=>[value.id,value])) : newValue;
        for (const id of new Set([...Object.keys(beforeMap),...Object.keys(afterMap)])) if (JSON.stringify(beforeMap[id]) !== JSON.stringify(afterMap[id])) changes.push({ field: `safety.${field}.${id}`, before: beforeMap[id] ?? null, after: afterMap[id] ?? null });
      }
      this.operationLog.push({
        timestamp: Date.now(),
        simTimeMs: this.simNow(),
        action,
        result: blocked ? 'BLOCKED' : 'ALLOWED',
        noChange,
        status: result.status,
        reasonCode: result.reasonCode,
        ...(result.safety ? { safety: result.safety } : {}),
        denyReason: reason,
        operator,
        stateSnapshot: snapshotId,
        changes,
        configVersion: this.configVersion
      });
    };

    switch (outcome.kind) {
      case 'unknown-action':
        pushLog(true, result.error);
        return result;

      case 'duplicate-command':
        pushLog(false, result.error, true);
        return result;

      case 'device-rejected':
        // 设备机械/机构/附件限制：记日志、不计分（I2-06c，课程可按类别调整）
        pushLog(true, result.error);
        console.log(`[ScenarioRunner] Action BLOCKED by device: ${result.error}`);
        return result;

      case 'rule-blocked': {
        pushLog(true, result.error);
        const violation = outcome.violation;
        if (violation) {
          this.violations.push(violation);
          // 统一评分（I2-06c）：system 类（配置错误）只记诊断不扣分
          if (violation.category !== 'system') {
            this.applyViolationPenalty(violation);
            console.log(`[ScenarioRunner] Action BLOCKED by rule: ${result.error} (-penalty)`);
          } else {
            console.error(`[ScenarioRunner] RULE CONFIG ERROR: ${result.error}`);
          }
        }
        return result;
      }

      case 'error':
        pushLog(true, result.error);
        return result;

      case 'no-change':
        // 标记 noChange：这次“操作”没有改变任何设备事实，不能计入脱扣历史等行为统计
        pushLog(false, '状态无变化（重复/无效操作）', true);
        return result;

      case 'committed': {
        if (this.rootInputKind !== 'FAULT_INJECT' && this.rootInputKind !== 'START_GENERATOR' && this.sessionEvents.find(e => e.eventId === this.currentCauseId)?.origin !== 'DERIVED') snapshotId = this.takeSnapshot();
        const oldState = currentState;
        this.teachingRuntime?.sync();
        this.stateStore.setState(outcome.newState);
        this.teachingRuntime?.sync();
        this.diagnosticRuntime?.refreshFacts();
        if (commitCondition) {
          const previous = this.diagnosticOperator; this.diagnosticOperator = operator;
          try { commitCondition(); } finally { this.diagnosticOperator = previous; }
        }
        this.syncSafetyTasks();
        if (outcome.newState.safety?.enabled) {
          const previousIncidents = new Set(oldState.safety?.enabled ? oldState.safety.incidents.map(incident => incident.id) : []);
          for (const incident of outcome.newState.safety.incidents) if (!previousIncidents.has(incident.id)) this.withDerived({ kind: 'SAFETY_INCIDENT', incidentId: incident.id, regionId: incident.regionId }, () => {});
        }
        this.generatorProcess?.synchronize();
        this.checkObjectives();

        // 关键供电变化记录（I4-02b）：证据失效依据
        const powerChanged = outcome.newState.nodes && oldState.nodes
          && Object.keys(outcome.newState.nodes).some(id =>
            (outcome.newState.nodes[id]?.energized || false) !== (oldState.nodes[id]?.energized || false));
        if (powerChanged) {
          this.lastPowerChangeVersion = this.stateStore.getVersion();
        }
        // I5-03：供电/开关变化后重算支路与服务状态（恢复延时走会话时钟）
        this.services?.observe(outcome.newState);
        this.refreshServices(outcome.newState);

        const diffChanges = this.powerFlowSolver.calculateDiff(oldState, outcome.newState);
        const energizedDiff: EnergizedDiff = {
          timestamp: Date.now(),
          changes: diffChanges
        };

        for (const change of diffChanges) {
          console.log(
            `[ScenarioRunner] Power change: ${change.nodeId} - ` +
            `energized: ${change.from.energized} -> ${change.to.energized}, ` +
            `source: ${change.from.source} -> ${change.to.source}`
          );
        }
        console.log(`[ScenarioRunner] Action executed: ${action.type}`);
        pushLog(false);

        // 合闸耗能后的电动再储能（I2-02b，走统一时钟）
        if ((action.type === 'BREAKER_CLOSE' || action.type === 'CLOSE') && 'breakerId' in action) {
          scheduleElectricRecharge(this.rechargeContext(action.breakerId), action.breakerId);
        }

        return {
          status: result.status ?? 'COMMITTED',
          success: true,
          allowed: true,
          energizedDiff,
          newState: outcome.newState,
          stateVersion: this.stateStore.getVersion()
          , ...(result.safety ? { safety: result.safety } : {})
        };
      }
    }
  }

  /** 教学手动启动发电机。延时由会话时钟管理，可保存恢复。 */
  startGenerator(delayMs: number = this.scenario.generatorPolicy?.readyDelayMs ?? this.scenario.parameters.gen_start_delay_ms ?? 10000): ActionResult {
    return this.currentCauseId ? this.startGeneratorInternal(delayMs) : this.dispatchInput({ kind: 'START_GENERATOR', delayMs });
  }
  private startGeneratorInternal(delayMs: number = this.scenario.generatorPolicy?.readyDelayMs ?? this.scenario.parameters.gen_start_delay_ms ?? 10000): ActionResult {
    if (!Number.isFinite(delayMs) || delayMs < 0) return { status: 'REJECTED', success: false, allowed: false, reasonCode: 'INVALID_DELAY', error: '发电机启动延时必须为非负有限值' };
    if (this.generatorProcess.hasPending() || this.stateStore.getGeneratorState().ready) return { status: 'NO_CHANGE', noChange: true, success: true, allowed: true };
    this.takeSnapshot();
    if (this.currentCauseId) this.taskCauses.generator = this.currentCauseId;
    return this.generatorProcess.start(delayMs);
  }

  /** 电动再储能上下文（I2-02b）：控制电源按附件参数 + 上级母线带电共同判断 */
  private rechargeContext(breakerId: string) {
    return {
      clock: {
        now: () => this.simNow(),
        schedule: (delay: number, fn: () => void) => {
          this.rechargeTasks.get(breakerId)?.handle.cancel();
          if (this.currentCauseId) this.taskCauses.recharge[breakerId] = this.currentCauseId;
          const handle = this.scheduleTask(delay, () => { this.rechargeTasks.delete(breakerId); fn(); });
          this.rechargeTasks.set(breakerId, { handle, at: this.simNow() + delay, fingerprint: electricalFingerprint(this.stateStore.getState()) });
          return handle;
        }
      },
      getBreakerState: (id: string) => this.stateStore.getState().breakers[id],
      getFingerprint: () => electricalFingerprint(this.stateStore.getState()),
      commitSpringCharged: (id: string) => {
        const state = this.stateStore.getState();
        const breaker = state.breakers[id];
        if (!breaker || breaker.spring_energy === 'CHARGED') return;
        this.withDerived({ kind: 'RECHARGE_COMPLETED', deviceId: id }, () => {
          breaker.charged = true;
          breaker.spring_energy = 'CHARGED';
          this.stateStore.setState(state);
        }, this.taskCauses.recharge[id]);
      },
      getProfile: (id: string) => this.deviceModelManager.getProfileForDevice(id),
      isChargeMotorAvailable: (id: string) => !(this.faults?.hasActiveTarget(id, 'chargeMotor') ?? false),
      isControlPowerAvailable: (id: string) => {
        if (!this.faults?.isControlPowerAvailable(id) || !this.deviceModelManager.hasControlPower(id)) return false;
        // 教学策略：控制电源随上级母线（经该断路器控制的 BUS 节点）
        const busId = this.findControlBus(id);
        return busId ? (this.stateStore.getState().nodes[busId]?.energized ?? false) : true;
      }
    };
  }

  /** 经断路器控制的相邻母线（拓扑边 control.id = 断路器 ID） */
  private findControlBus(breakerId: string): string | null {
    const edge = this.topologyEdges.find(e => e.control.id === breakerId);
    if (!edge) return null;
    for (const n of [edge.from, edge.to]) {
      if (n.startsWith('BUS')) return n;
    }
    return null;
  }

  /** 停止场景并取消全部延时任务 */
  stop(): void { if (this.currentCauseId) this.stopInternal(); else this.dispatchInput({ kind: 'SESSION_CONTROL', control: 'STOP' }, 'SYSTEM'); }

  private stopInternal(): void {
    this.course?.pause();
    this.isRunning = false;
    this.operationEpoch += 1;
    this.clearAllTimers();
    this.faults?.dispose();
    this.services?.dispose();
    if (this.clock instanceof RealClock) this.clock.cancelAll();
    console.log('[ScenarioRunner] Session stopped');
  }

  /**
   * Recalculate power flow for current state
   */
  private recalculatePowerFlow(): void {
    const state = this.stateStore.getState();
    const result = this.powerFlowSolver.solve(state);
    const newState = this.powerFlowSolver.updateStateWithPowerFlow(state, result);
    this.stateStore.setState(newState);
  }

  /**
   * Apply penalty for rule violation
   */
  private applyViolationPenalty(violation: RuleViolation): void {
    const rule = this.scenario.scoring.violations.find(v => v.ruleId === violation.ruleId);
    const commandId=violation.attemptedAction.commandId;
    const eventId=commandId?`command:${commandId}:violation:${violation.ruleId}`:this.currentCauseId?`${this.currentCauseId}:violation:${violation.ruleId}`:`violation_${this.violations.length}`;
    this.assessment.submit({ eventId, type: 'VIOLATION', category: violation.category,
      refId: violation.ruleId, penalty: rule?.penalty ?? (violation.severity === 'BLOCK' ? 10 : 5), timestamp: this.simNow(), detail: violation.message });
    this.score = this.assessment.result(false).score;
  }

  /**
   * Check objective status
   */
  checkObjectives(): ObjectiveResult[] {
    const state = this.stateStore.getState();
    const results: ObjectiveResult[] = [];

    for (const objective of this.scenario.objectives) {
      let passed = false;
      let message = '';

      switch (objective.type) {
        case 'NODE_ENERGIZED':
          if (objective.nodeId) {
            const node = state.nodes[objective.nodeId];
            const isEnergized = node?.energized || false;
            // 可选来源校验：转供类场景要求带电来源正确（如 BUS1 必须来自 T2）
            const sourceOk = !objective.source || node?.source === objective.source;
            passed = objective.mustBe ? (isEnergized && sourceOk) : !isEnergized;
            message = passed
              ? `${objective.nodeId} 带电状态符合预期${objective.source ? `（来源 ${objective.source}）` : ''}`
              : `${objective.nodeId} 带电状态不符合预期 (当前: ${isEnergized}` +
                `${node ? `, 来源: ${node.source}` : ''}, 期望: ${objective.mustBe}` +
                `${objective.source ? `, 来源: ${objective.source}` : ''})`;
          }
          break;

        case 'NO_RULE_VIOLATION':
          if (objective.ruleIds) {
            // 配置错误（RULE_CONFIG_ERROR）属于系统故障：无论目标是否点名该规则，一律视为违规
            const relevantViolations = this.violations.filter(
              v => objective.ruleIds!.includes(v.ruleId) || v.ruleId === 'RULE_CONFIG_ERROR'
            );
            passed = relevantViolations.length === 0;
            message = passed
              ? '未触发指定规则违规'
              : `触发了 ${relevantViolations.length} 次规则违规`;
          }
          break;

        case 'DEVICE_STATE': {
          // 兼容历史配置：expect 为规范字段，state 为别名
          const expected = objective.expect ?? (objective as any).state;
          if (objective.deviceId && expected && typeof expected === 'object') {
            const device = (state.breakers[objective.deviceId] ??
              state.switches[objective.deviceId] ??
              state.ats[objective.deviceId]) as unknown as Record<string, unknown> | undefined;
            const mismatches = Object.entries(expected)
              .filter(([key, value]) => (device as any)?.[key] !== value);
            passed = !!device && mismatches.length === 0;
            message = passed
              ? `${objective.deviceId} 设备状态符合预期`
              : `${objective.deviceId} 状态不符合预期: ${mismatches
                  .map(([k, v]) => `${k} 期望 ${JSON.stringify(v)} 实际 ${JSON.stringify((device as any)?.[k] ?? null)}`)
                  .join(', ')}`;
          }
          break;
        }
      }

      if (objective.requiresObjectiveIds?.some(id => !this.objectiveAchieved.has(id))) {
        passed = false;
        message = '等待前置目标完成';
      }

      // 区分"曾经达成"与"必须持续满足"：
      // 带电/设备状态类目标达成后锁存（如 S1 转供到位后进入恢复阶段，1AA0 会摇回 CONNECTED，
      // 不锁存则场景永远无法保持完成）；无违规类目标不锁存，后续违规会使其重新失败。
      const isEverAchieved = (objective.type === 'NODE_ENERGIZED' || objective.type === 'DEVICE_STATE')
        && objective.finalState !== true;
      if (isEverAchieved) {
        if (passed) {
          this.objectiveAchieved.add(objective.id);
        } else if (this.objectiveAchieved.has(objective.id)) {
          passed = true;
          message += '（曾达成，保持完成）';
        }
      }

      results.push({
        id: objective.id,
        passed,
        message
      });
    }

    return results;
  }

  /**
   * Check if a node is energized
   */
  isNodeEnergized(nodeId: string): boolean {
    return this.stateStore.isNodeEnergized(nodeId);
  }

  /**
   * Get current state
   */
  getState(): GlobalState {
    return this.stateStore.getState();
  }

  getReadonlyState(): Readonly<GlobalState> { return this.stateStore.getReadonlyState(); }

  /** Public session state excludes the temporary clock freeze inside an atomic input. */
  isPaused(): boolean {
    return this.dispatchClockDepth ? this.controlPaused : this.clock instanceof SessionClock ? this.clock.isPaused() : this.controlPaused;
  }
  getStateVersion(): number { return this.stateStore.getVersion(); }
  getOperationEpoch(): number { return this.operationEpoch; }
  getRollbackAudit(): NonNullable<SessionSnapshot['rollbackAudit']> { return structuredClone(this.rollbackAudit); }
  getCheckpointStats(): { count: number; bytes: number; limit: number; bytesLimit: number } {
    return { count: this.checkpoints.length, bytes: this.checkpoints.reduce((sum, c) => sum + c.bytes, 0), limit: this.checkpointLimit, bytesLimit: this.checkpointBytesLimit };
  }

  /**
   * Get operation log
   */
  getOperationLog(): OperationLogEntry[] {
    return structuredClone(this.operationLog);
  }

  /**
   * Get violations
   */
  getViolations(): RuleViolation[] {
    return structuredClone(this.violations);
  }

  /**
   * 导出会话快照（I4-04a）：设备、评分、违规、目标锁存、事件游标与剩余时间。
   * 待执行事件保存类型和参数而非函数；schemaVersion 不匹配时恢复拒绝。
   */
  exportSession(): SessionSnapshot {
    return this.captureSession(true);
  }

  /** 检查点只记录活动日志游标，避免每条命令复制不断增长的完整日志。 */
  private captureSession(includeHistory: boolean): SessionSnapshot {
    const previousNow = this.captureNow;
    this.captureNow = this.simNow();
    try {
    const pending: SessionSnapshot['pendingEvents'] = [];
    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;
      if (event.type === 'EXTERNAL_TRIGGER') continue;
      const remaining = Math.max(0, (this.eventDueAt.get(event.id) ?? this.simNow()) - this.simNow());
      if (this.eventTimers.has(event.id)) {
        pending.push({ eventId: event.id, remainingMs: remaining });
      }
    }
    return JSON.parse(JSON.stringify({
      ...(includeHistory ? {
        events: this.sessionEvents, eventSequence: this.eventSequence, eventSessionId: this.eventSessionId,
        branchEpoch: this.branchEpoch, checkpointCounter: this.checkpointCounter,
        checkpointPolicy: { checkpointLimit: this.checkpointLimit, checkpointBytesLimit: this.checkpointBytesLimit },
        recordingSeed: this.recordingSeed, recordingStatus: this.recordingStatus,
        recordedCheckpoints: this.recordedCheckpoints, recordedSummary: buildSessionSummary(this.captureSession(false), this.scenario, this.evidenceValidity()), sessionDigest: this.configurationDigest
      } : {}),
      ...(this.teachingRuntime ? {teachingMeasurements:this.teachingRuntime.exportState()} : {}),
      ...(this.caseRuntime ? {diagnosticCase:this.caseRuntime.exportState()} : {}),
      ...(this.scenario.diagnostics?.enabled ? { diagnostic: this.getDiagnosticRuntime()?.exportState() } : {}),
      course: this.course?.exportState(),
      taskCauses: this.taskCauses,
      schemaVersion: SESSION_SCHEMA_VERSION,
      configVersion: this.configVersion,
      simNow: this.simNow(),
      state: this.safetySnapshotState(),
      score: this.score,
      violations: this.violations,
      objectiveAchieved: [...this.objectiveAchieved],
      triggeredEventIds: [...this.triggeredEvents],
      pendingEvents: pending,
      operationLog: includeHistory ? this.operationLog : undefined,
      rollbackAudit: includeHistory ? this.rollbackAudit : undefined,
      seenCommandIds: [...this.seenCommandIds],
      operationEpoch: this.operationEpoch,
      elapsedMs: this.isRunning ? Math.max(0, this.simNow() - this.startTime) : 0,
      clock: this.clock instanceof SessionClock ? { speed: this.clock.getSpeed(), paused: this.dispatchClockDepth ? this.controlPaused : this.clock.isPaused() } : { speed: this.controlSpeed, paused: this.controlPaused },
      services: this.services?.exportState(),
      faults: this.faults?.exportState(),
      faultDefinitions: this.faults?.getRegisteredFaults(),
      generatorRuntime: this.generatorProcess?.exportState(),
      generatorRemainingMs: this.generatorProcess?.exportState().pending?.kind === 'READY' ? this.generatorProcess.exportState().pending?.remainingMs : undefined,
      // 只导出仍然有效的再储能任务：判断依据是电气事实是否变化，而不是全局版本（E-03）
      recharges: [...this.rechargeTasks].filter(([, t]) => t.fingerprint === electricalFingerprint(this.stateStore.getState())).map(([breakerId, t]) => ({ breakerId, remainingMs: Math.max(0, t.at - this.simNow()) })),
      evidence: this.procedure?.exportEvidence(),
      mode: this.mode,
      running: this.isRunning,
      stateVersion: this.stateStore.getVersion(),
      lastPowerChangeVersion: this.lastPowerChangeVersion,
      assessment: this.assessment.exportState()
    }));
    } finally { this.captureNow = previousNow; }
  }

  /**
   * 恢复会话快照（I4-04b）：校验 schema 与配置兼容；失败抛错，
   * 不改变当前运行器任何状态（调用方保证不覆盖有效会话）。
   */
  restoreSession(snapshot: SessionSnapshot, options: { recordBoundary?: boolean } = {}): void {
    snapshot = validateSessionSnapshot(snapshot, {
      teachingMeasurements:this.teachingDefinitions,caseMaterials:this.caseMaterials,
      configVersion: this.configVersion, configDigest: this.configurationDigest, allowedSources: this.allowedSources, allowedSourceFields: this.allowedSourceFields, mode: this.mode, initialState: this.initialState,
      scenario: this.scenario, serviceIds: this.services?.exportState().map(s => s.branchId) ?? [],
      faultDefinitions: this.faults?.getRegisteredFaults() ?? [],
      fivePrevention: this.safetyRuntime?.definition,
      safetyProjection: this.safetyRuntime ? state=>this.safetyRuntime!.topology.project(state):undefined,
      cabinetSpecForDevice: id => getCabinetMechanismSpec(this.deviceModelManager.getProfileForDevice(id))
    });
    this.checkpointLimit = snapshot.checkpointPolicy?.checkpointLimit ?? this.checkpointLimit;
    this.checkpointBytesLimit = snapshot.checkpointPolicy?.checkpointBytesLimit ?? this.checkpointBytesLimit;
    this.branchEpoch = snapshot.branchEpoch ?? 0;
    this.checkpointCounter = Math.max(this.checkpointCounter, snapshot.checkpointCounter ?? 0);
    this.sessionEvents = snapshot.events ?? [];
    this.eventSequence = snapshot.eventSequence ?? this.sessionEvents[this.sessionEvents.length - 1]?.sequence ?? 0;
    this.eventSessionId = snapshot.eventSessionId ?? this.eventSessionId;
    this.recordingStatus = snapshot.events && snapshot.recordingSeed && snapshot.sessionDigest === this.configurationDigest ? (snapshot.recordingStatus ?? 'COMPLETE') : 'LEGACY_LOG_INCOMPLETE';
    this.recordedCheckpoints = snapshot.recordedCheckpoints ?? [];
    this.recordingSeed = snapshot.recordingSeed ?? this.recordingSeed;
    this.taskCauses = snapshot.taskCauses ?? { scenario: {}, recharge: {}, services: {} };
    this.controlPaused = snapshot.clock?.paused ?? false;
    this.controlSpeed = snapshot.clock?.speed ?? 1;
    // 停掉现有计时，再重建
    const resumeClock = this.clock instanceof SessionClock && !this.clock.isPaused() && !snapshot.clock?.paused;
    this.clearAllTimers();
    this.faults?.dispose();
    this.services?.dispose();
    if (this.clock instanceof SessionClock) this.clock.pause();
    this.simTimeOffset = snapshot.simNow - this.clock.now();
    this.stateStore.setState(snapshot.state, { versionFloor: snapshot.stateVersion ?? 0 });
    this.operationEpoch = Math.max(this.operationEpoch, snapshot.operationEpoch ?? 0) + 1;
    this.syncSafetyTasks();
    this.seenCommandIds.clear();
    for (const id of snapshot.seenCommandIds ?? []) this.seenCommandIds.add(id);
    this.score = snapshot.score;
    this.assessment.restoreState(snapshot.assessment ?? { score: snapshot.score, entries: [], seenEventIds: [], criticalHits: [] });
    this.rollbackAudit = snapshot.rollbackAudit ?? [];
    this.checkpoints = [];
    this.operationLog = snapshot.operationLog ?? [];
    this.isRunning = snapshot.running ?? true;
    this.startTime = this.simNow() - (snapshot.elapsedMs ?? 0);
    if (this.clock instanceof SessionClock && snapshot.clock) {
      this.clock.setSpeed(snapshot.clock.speed);
      if (snapshot.clock.paused) this.clock.pause();
      // 恢复候选保持暂停，调用方在整体替换成功后再启动时钟。
    }
    this.violations = snapshot.violations;
    this.objectiveAchieved = new Set(snapshot.objectiveAchieved);
    this.triggeredEvents = new Set(snapshot.triggeredEventIds);
    const versionOffset = this.stateStore.getVersion() - (snapshot.stateVersion ?? 0);
    this.procedure?.restoreEvidence((snapshot.evidence ?? []).map(e => ({ ...e, stateVersion: e.stateVersion + versionOffset })));
    this.lastPowerChangeVersion = (snapshot.lastPowerChangeVersion ?? snapshot.stateVersion ?? 0) + versionOffset;
    const definitions = snapshot.faultDefinitions ?? this.faults?.getRegisteredFaults() ?? [];
    this.faults = new FaultEngine(this.faultClock);
    for (const def of definitions) this.faults.registerFault(def);
    this.faults.restoreState((snapshot.faults ?? []).map(fault => ({ ...fault,
      activatedVersion: fault.activatedVersion + versionOffset,
      checks: Object.fromEntries(Object.entries(fault.checks).map(([id, check]) => [id, { ...check, atVersion: check.atVersion + versionOffset }]))
    })));
    if(this.teachingRuntime && snapshot.teachingMeasurements)this.teachingRuntime.restoreState(snapshot.teachingMeasurements);
    this.diagnosticRuntime = undefined; this.diagnosticRuntimeFaults = undefined;
    if (snapshot.diagnostic) this.getDiagnosticRuntime()?.restoreState(snapshot.diagnostic);
    if(this.caseRuntime && snapshot.diagnosticCase)this.caseRuntime.restoreState(snapshot.diagnosticCase);
    if (snapshot.generatorRuntime) this.generatorProcess.restoreState(snapshot.generatorRuntime);
    else if (snapshot.generatorRemainingMs !== undefined) this.generatorProcess.restoreState({ attempt: 1, phase: 'RUNNING_NOT_READY', pending: { kind: 'READY', remainingMs: snapshot.generatorRemainingMs } });
    for (const pending of snapshot.recharges ?? []) scheduleElectricRecharge(this.rechargeContext(pending.breakerId), pending.breakerId, pending.remainingMs);
    this.services?.dispose();
    this.services?.observe(this.stateStore.getState());
    // I5-04：服务状态纳入快照恢复（等待中的恢复任务按配置重排由 refresh 自然处理）
    this.services?.restoreState((snapshot.services ?? []) as ReturnType<ServiceEngine['exportState']>);

    // 重排未触发事件：按剩余仿真时间
    for (const pending of snapshot.pendingEvents ?? []) {
      const event = this.eventQueue.find(e => e.id === pending.eventId);
      if (!event) continue;
      const handle = this.scheduleTask(pending.remainingMs, () => {
        if (this.isRunning && !this.triggeredEvents.has(event.id)) {
          this.triggerEvent(event);
        }
      });
      this.eventTimers.set(event.id, handle);
      this.eventDueAt.set(event.id, this.simNow() + pending.remainingMs);
    }
    const previousCause = this.currentCauseId;
    this.currentCauseId = this.taskCauses.course ?? previousCause;
    try { if (snapshot.course) this.course?.restoreState(snapshot.course); else this.course?.reset(); }
    finally { this.currentCauseId = previousCause; }
    this.course?.observe();
    if (resumeClock && this.clock instanceof SessionClock) this.clock.resume();
    if (options.recordBoundary !== false) {
      this.skipRestoreBoundaryEffect = true;
      this.dispatchInput({ kind: 'RESTORE_BOUNDARY', paused: this.clock instanceof SessionClock ? this.clock.isPaused() : this.controlPaused,
        speed: this.clock instanceof SessionClock ? this.clock.getSpeed() : this.controlSpeed }, 'SYSTEM');
    }
  }

  /**
   * 提交作业检查证据（I4-02c）
   */
  submitCheck(stepId: string): SubmitCheckResult {
    return this.currentCauseId ? this.submitCheckInternal(stepId) : this.dispatchInput({ kind: 'SUBMIT_CHECK', checkId: stepId });
  }
  private submitCheckInternal(stepId: string): SubmitCheckResult {
    if (!this.procedure) {
      return { accepted: false, reasonCode: 'UNKNOWN_STEP' as const, message: '当前场景未定义作业过程' };
    }
    const alreadyValid = this.procedure.isEvidenceValid(stepId);
    const result = this.procedure.submitCheck(stepId);
    const trigger = this.procedure.getSteps().find(step => step.id === stepId)?.onAcceptedTrigger;
    if (result.accepted && !alreadyValid && trigger) this.trigger(trigger);
    // 检查通过属于 SYSTEM 行为产生的记录型事件，不计分不入违规
    this.assessment.submitEvidence(this.procedure.exportEvidence());
    return result;
  }

  getAssessmentResult() {
    const complete=this.isComplete(),ungraded=this.scenario.teachingMeasurements?.enabled && !this.scenario.diagnostics?.enabled && !this.scenario.diagnosticCase;
    const legacy={...this.assessment.result(complete,{
      validCheckIds:this.procedure?.getSteps().filter(step=>this.procedure!.isEvidenceValid(step.id)).map(step=>step.id)??[],
      passedObjectiveIds:this.checkObjectives().filter(objective=>objective.passed).map(objective=>objective.id)
    }),applicability:ungraded?'NOT_ASSESSED' as const:'ASSESSED' as const};
    if(!this.scenario.diagnostics?.enabled && !this.scenario.diagnosticCase)return legacy;
    return deriveDiagnosticAssessment({...this.captureSession(false),events:this.sessionEvents,eventSessionId:this.eventSessionId,branchEpoch:this.branchEpoch},this.scenario,legacy,complete);
  }
  getCourseView() { return this.course?.getView() ?? null; }

  /** 最近关键供电变化的状态版本（I4-02b） */
  getLastPowerChangeVersion(): number {
    return this.lastPowerChangeVersion;
  }

  /** 当前仿真时间（I4-01b：来自会话时钟） */
  getSimTime(): number {
    return this.simNow();
  }

  /**
   * Check rules without executing（与 executeAction 使用同一规则引擎，保证预览口径一致）
   */
  checkRules(action: Action): { allowed: boolean; ruleId?: string; message?: string } {
    if (this.mode === 'exam' && isTeachingInjection(action)) return { allowed: false, message: '考核模式下学员不能注入教员/保护命令' };
    // 预检走统一执行器（I2-05c）：与提交同一管线，无副作用
    const effectiveAction = action.type === 'CABINET_CONTROL' ? planCabinet(this.stateStore.getState(), action, getCabinetMechanismSpec(this.deviceModelManager.getProfileForDevice(action.deviceId))).inner ?? action : action;
    const deviceId = (effectiveAction as any).breakerId ?? (effectiveAction as any).switchId ?? (effectiveAction as any).deviceId;
    const reason = deviceId ? this.faults?.checkCommand(deviceId, effectiveAction.type, effectiveAction.source) : undefined;
    if (reason) return { allowed: false, message: reason };
    const outcome = this.executor.check(action, this.stateStore.getState(), this.safetyContext(action, 'TRAINEE'));
    const r = outcome.result;
    return {
      allowed: r.allowed,
      ruleId: r.ruleViolation?.ruleId ?? (outcome.kind === 'rule-blocked' ? outcome.violation?.ruleId : undefined),
      message: r.error
    };
  }

  /**
   * Get current score（含违规扣分；浏览器端展示与 CLI 评分共用此口径）
   */
  getScore(): number {
    return this.score;
  }

  /**
   * Get script hints
   */
  getScriptHints(): { step: number; text: string }[] {
    return this.scenario.scriptHints;
  }

  /**
   * Get scenario info
   */
  getScenarioInfo(): { id: string; name: string; configVersion: string } {
    return {
      id: this.scenario.id,
      name: this.scenario.name,
      configVersion: this.configVersion
    };
  }

  /**
   * Get scenario parameters（延时事件/教员操作与场景共用同一时间口径）
   */
  getScenarioParameters(): Record<string, number> {
    return { ...this.scenario.parameters };
  }

  /**
   * Check if scenario is complete (all objectives passed)
   */
  private completionRequirementsMet(): boolean {
    const results = this.checkObjectives();
    if(this.scenario.teachingMeasurements?.enabled && !this.scenario.diagnostics?.enabled && !this.scenario.diagnosticCase)return false;
    return (!this.caseRuntime || this.caseRuntime.getState().passed) && results.every(r => r.passed) && (this.procedure?.isComplete() ?? true)
      && (this.scenario.scoring.requiredCheckIds ?? []).every(id => this.procedure?.isEvidenceValid(id))
      && (this.scenario.diagnostics?.enabled?this.scenario.diagnostics.requiredVerifications??[]:[]).every(item=>{const p=this.getDiagnosticRuntime()?.getProgress(item.targetId);return p?.verified && p.endpoint===item.endpoint;}) && this.safetyReleased();
  }
  private safetyReleased():boolean {
    if(!this.safetyRuntime)return true;
    const safety=this.getState().safety;if(!safety?.enabled||safety.pendingTasks.length||safety.incidents.some(incident=>incident.status==='ACTIVE'))return false;
    const handoffGrounds=new Set<string>();
    for(const endpoint of this.scenario.diagnostics?.requiredVerifications??[]) if(endpoint.endpoint==='SAFE_HANDOFF') {
      const progress=this.getDiagnosticRuntime()?.getProgress(endpoint.targetId),device=this.safetyRuntime.definition.devices.find(d=>d.mainSwitchId===endpoint.targetId || d.id===endpoint.targetId);
      if(progress?.verified && progress.endpoint==='SAFE_HANDOFF' && device && this.getDiagnosticPermission(endpoint.targetId,this.getDiagnosticRuntime()?.getMaintenanceActor(endpoint.targetId)).isolated) device.earthingDeviceIds.forEach(id=>handoffGrounds.add(id));
    }
    if(Object.values(safety.earthingDevices).some(fact=> (handoffGrounds.has(fact.id) ? fact.position!=='CLOSED'||fact.auxiliaryPosition!=='CLOSED' : fact.position!=='OPEN'||fact.auxiliaryPosition!=='OPEN') || fact.handle!==undefined&&fact.handle!=='STOWED'||fact.handleOwnerId!==undefined&&fact.handleOwnerId!==null))return false;
    if(Object.values(safety.portableEarths).some(fact=>fact.groundEnd!=='DISCONNECTED'||fact.ownerId!==null||fact.workId!==null||this.safetyRuntime!.definition.portableEarths.find(kit=>kit.id===fact.id)!.phases.some(phase=>fact.conductors[phase]?.state!=='DISCONNECTED')))return false;
    if(Object.values(safety.compartments).some(fact=>fact.door!=='CLOSED'||fact.locked!==true||fact.occupantIds.length))return false;
    return Object.values(safety.voltageTools).every(tool=>tool.ownerId===null&&tool.regionId===null);
  }
  isComplete(): boolean {
    const requiresCourse=this.scenario.diagnostics?.enabled || this.scenario.diagnosticCase || this.scenario.teachingMeasurements?.enabled;
    return this.completionRequirementsMet() && (!requiresCourse || !this.course || this.course.getView().complete);
  }

  /** 节点与边使用同一次核心求解；返回独立投影，调用方不能修改存储事实。 */
  getPowerFlowView(): PowerFlowResult { return this.powerFlowSolver.solve(this.stateStore.getState()); }
  private safetyContext(action: Action, operator: OperatorType): SafetyEvaluationContext {
    return { simNow: this.simNow(), operator, actorId: operator.toLowerCase(), mode: this.mode, configDigest: this.configurationDigest,
      ...(this.currentCauseId ? { inputEventId: this.currentCauseId } : {}),
      inputKind: action.type === 'SOURCE_CHANGE' && operator === 'SYSTEM' ? 'EXTERNAL_FACT' : action.type === 'SAFETY_FAULT_INJECT' || action.type === 'SAFETY_FAULT_CLEAR' ? 'DEVICE_FAULT' : action.source === 'PROTECTION' && operator === 'SYSTEM' ? 'PROTECTION' : 'CONTROLLABLE_COMMAND' };
  }
  getSafetyDefinition(): FivePreventionConfig | undefined { return this.safetyRuntime ? JSON.parse(JSON.stringify(this.safetyRuntime.definition)) as FivePreventionConfig : undefined; }
  getSafetyView(): SafetyRuntimeView { return this.safetyRuntime?.view(this.safetySnapshotState(),this.safetyContext({type:'VERIFY_DEVICE',deviceId:''},this.mode==='demo'?'SCRIPT':'TRAINEE')) ?? { enabled: false, deviceIds: [], regionIds: [], state: { enabled: false } }; }
  private safetyRead<T>(read:()=>T):T {const previous=this.captureNow;if(previous===undefined)this.captureNow=this.simNow();try{return read();}finally{this.captureNow=previous;}}
  evaluateSafetyAction(action: Action, operator: OperatorType = 'TRAINEE'): ActionResult {
    return this.safetyRead(()=>this.safetyPreflight(action,operator,this.safetySnapshotState()).result);
  }
  private safetyPreflight(action:Action,operator:OperatorType,state:GlobalState):{result:ActionResult;candidateState?:GlobalState} {
    if (this.safetyRuntime && operator !== 'SYSTEM' && (action.type === 'SOURCE_CHANGE' || action.source === 'PROTECTION' || action.type === 'ATS_INTERNAL_COMMIT')) return {result:{ status: 'REJECTED', success: false, allowed: false, reasonCode: 'SAFETY_EVENT_AUTHORITY', error: '该事件需要可信系统入口。' }};
    if(this.mode==='exam'&&operator==='TRAINEE'&&isTeachingInjection(action))return {result:{status:'REJECTED',success:false,allowed:false,reasonCode:'MODE_FORBIDDEN',error:'考核模式下学员不能注入教员/保护命令'}};
    const effective=action.type==='CABINET_CONTROL'?planCabinet(state,action,getCabinetMechanismSpec(this.deviceModelManager.getProfileForDevice(action.deviceId))).inner??action:action;
    const deviceId='breakerId'in effective?effective.breakerId:'switchId'in effective?effective.switchId:undefined;
    const reason=deviceId?this.faults?.checkCommand(deviceId,effective.type,effective.source):undefined;
    if(reason)return{result:{status:'REJECTED',success:false,allowed:false,reasonCode:'ACTIVE_FAULT',error:reason}};
    const outcome=this.executor.check(action,state,this.safetyContext(action,operator));
    return{result:outcome.result,...(outcome.candidateState?{candidateState:outcome.candidateState}:outcome.kind==='committed'?{candidateState:outcome.newState}:outcome.kind==='no-change'?{candidateState:state}:{})};
  }
  getSafetyPreview(action:Action,operator:OperatorType='TRAINEE'):SafetyActionPreview {
    return this.safetyRead(()=>{
    const state=this.safetySnapshotState(),checked=this.safetyPreflight(action,operator,state),actual=this.safetyRuntime?.view(state).topology;
    return JSON.parse(JSON.stringify({result:checked.result,...(actual?{actual}:{}),...(checked.candidateState&&this.safetyRuntime?{candidate:this.safetyRuntime.view(checked.candidateState).topology}:{unavailableReason:checked.result.error??'当前阶段尚未形成可演算的电路候选。'})})) as SafetyActionPreview;
    });
  }
  getSafetyActionOptions(deviceId?: string, operator: OperatorType = 'TRAINEE'): SafetyActionOption[] {
    return this.safetyRead(()=>{
      if(!this.safetyRuntime)return [];
      // All candidates belong to this synchronous, read-only query. Share one
      // coherent snapshot instead of cloning the whole state for every option.
      // Actual submission still takes a fresh snapshot and repeats every guard.
      const state=this.safetySnapshotState();
      return this.safetyRuntime.options(deviceId,state,this.safetyContext({type:'VERIFY_DEVICE',deviceId:deviceId??''},operator),action=>this.safetyPreflight(action,operator,state).result);
    });
  }
  getSafetyFields(kind: SafetyConditionKind, id: string, operator: OperatorType = 'TRAINEE'): Record<string, unknown> | undefined {
    return this.safetyRuntime?.fields(kind, id, this.getState(), this.safetyContext({ type: 'VERIFY_DEVICE', deviceId: '' }, operator));
  }

  /**
   * Get active power paths for UI
   */
  getActivePaths() {
    const state = this.stateStore.getState();
    return this.powerFlowSolver.getActivePaths(state);
  }

  /** 完整会话检查点；FIFO 淘汰不会删除活动操作日志。 */
  takeSnapshot(): string {
    if (this.currentCauseId) return this.createCheckpoint();
    this.dispatchInput({ kind: 'TAKE_CHECKPOINT' }, 'SYSTEM');
    return `checkpoint_${this.checkpointCounter}`;
  }

  private createCheckpoint(): string {
    const id = `checkpoint_${++this.checkpointCounter}`;
    const snapshot = this.captureSession(false);
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
    this.checkpoints.push({ id, snapshot, logCount: this.operationLog.length, eventCount: this.inputStartIndex ?? this.sessionEvents.length, bytes });
    let total = this.checkpoints.reduce((sum, c) => sum + c.bytes, 0);
    while (this.checkpoints.length && (this.checkpoints.length > this.checkpointLimit || total > this.checkpointBytesLimit)) {
      total -= this.checkpoints.shift()!.bytes;
    }
    return id;
  }

  /** 撤销只作用于活动分支；撤销分支日志保存在独立审计记录中。 */
  rollback(snapshotId: string, operator: OperatorType = 'TRAINEE'): boolean {
    return this.dispatchInput({ kind: 'ROLLBACK_SESSION', checkpointId: snapshotId }, operator).success;
  }

  private restoreCheckpointInternal(snapshotId: string, operator: OperatorType): boolean {
    const checkpoint = this.checkpoints.find(c => c.id === snapshotId);
    const denied = (operator !== 'SYSTEM' && (this.mode === 'exam' || !this.allowUndo));
    if (denied || !checkpoint) {
      this.rollbackAudit.push({ checkpointId: snapshotId, operator, allowed: false, operationEpoch: this.operationEpoch, simTimeMs: this.simNow(), reason: denied ? '当前模式/课程禁止撤销' : '检查点不存在或已淘汰' });
      return false;
    }
    const discarded = structuredClone(this.operationLog.slice(checkpoint.logCount));
    const history = this.operationLog.slice(0, checkpoint.logCount);
    const audit = structuredClone(this.rollbackAudit);
    const commands = [...this.seenCommandIds];
    const events = this.sessionEvents;
    const eventSequence = this.eventSequence;
    const recordedCheckpoints = this.recordedCheckpoints;
    const branchEpoch = this.branchEpoch + 1;
    const active = events.find(event => event.eventId === this.currentCauseId);
    if (active) active.result = { status: 'COMMITTED' };
    const remaining = this.checkpoints.filter(c => c.id !== snapshotId && this.checkpoints.indexOf(c) < this.checkpoints.indexOf(checkpoint));
    this.restoreSession({ ...checkpoint.snapshot, operationLog: history, rollbackAudit: audit, events, eventSequence,
      eventSessionId: this.eventSessionId, recordingSeed: this.recordingSeed, recordingStatus: this.recordingStatus,
      sessionDigest: this.configurationDigest, recordedCheckpoints, branchEpoch, checkpointCounter: this.checkpointCounter }, { recordBoundary: false });
    for (const id of commands) {
      this.seenCommandIds.delete(id);
      this.seenCommandIds.add(id);
      if (this.seenCommandIds.size > 24000) this.seenCommandIds.delete(this.seenCommandIds.values().next().value!);
    }
    this.checkpoints = remaining;
    // 全事件历史保留被撤销分支；活动日志和完整状态仍回到祖先，去重按审计并集保留。
    this.rollbackAudit.push({ checkpointId: snapshotId, operator, allowed: true, operationEpoch: this.operationEpoch, simTimeMs: this.simNow(), discardedOperationLog: discarded });
    this.onStateChange?.(this.stateStore.getState());
    return true;
  }

  rollbackLast(operator: OperatorType = 'TRAINEE'): boolean {
    return this.dispatchInput({ kind: 'ROLLBACK_SESSION' }, operator).success;
  }

}

export default ScenarioRunner;
