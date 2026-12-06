import { controlSelectorConstraint, planControlSelector, planRestoreDisplaySupply } from '../models/ControlSelector';
/**
 * ActionExecutor（I2-05a/c）——统一动作执行管线。
 *
 * BrowserSimulation 与 ScenarioRunner 共用同一条管线：
 *   类型白名单 → 命令去重 → 设备检查 → 规则检查 → 候选迁移 → 潮流求解 → 无变化检测 → 提交
 *
 * - 预检（dryRun）无副作用；提交基于调用方传入的最新状态重新执行全部检查；
 * - 拒绝/异常绝不改变状态（先候选后提交）；
 * - 同一 commandId 不重复生效；
 * - 输出统一的 PipelineOutcome，调用方在此之上叠加各自关注点
 *   （快照、操作日志、评分、事件通知）。
 */

import {
  Action,
  ActionResult,
  BreakerState,
  ConstraintCategory,
  DeviceBehaviorProfile,
  GlobalState,
  RuleViolation
} from '../types';
import type { ResultStatus } from '../types/events';
import { cabinetConstraint, planCabinet, getCabinetMechanismSpec } from '../models/CabinetMechanism';
import { SimulationClock } from './SimulationClock';
import { isKnownActionType, reduce } from '../state/reducers';
import { DeviceModelManager } from '../models/DeviceModelManager';
import { RuleEngine } from './RuleEngine';
import { PowerFlowSolver } from './PowerFlowSolver';
import { SafetyRuntime, isSafetyAction } from './SafetyRuntime';
import { SafetyActionError } from './safetyErrors';
import type { SafetyEvaluationContext } from '../types';

/** 状态指纹（忽略 timestamp）：无变化检测 */
export function stateFingerprint(s: GlobalState): string {
  const c = JSON.parse(JSON.stringify(s)) as GlobalState;
  c.timestamp = 0;
  return JSON.stringify(c);
}

/**
 * B-02 来源白名单：动作来源决定它允许触发哪些动作。
 * - PROTECTION 只允许保护脱扣；
 * - REMOTE 只允许电气的分/合闸命令，不允许摇架、钥匙、挂牌、手动储能与柜内操作；
 * - MANUAL（或缺省）不做限制。
 */
const SOURCE_ALLOWED_ACTIONS: Record<string, ReadonlySet<string>> = {
  PROTECTION: new Set(['BREAKER_TRIP']),
  REMOTE: new Set(['BREAKER_OPEN', 'OPEN', 'BREAKER_CLOSE', 'CLOSE']),
};

function checkSourceAction(action: Action): string | undefined {
  const source = action.source;
  if (!source || source === 'MANUAL') return undefined;
  const allowed = SOURCE_ALLOWED_ACTIONS[source];
  if (!allowed) return undefined;
  if (allowed.has(action.type)) return undefined;
  return `${source} 来源不能执行 ${action.type}（该来源只允许：${[...allowed].join('、')}）`;
}

export interface ExecutorDeps {
  deviceModelManager: DeviceModelManager;
  ruleEngine: RuleEngine;
  powerFlowSolver: PowerFlowSolver;
  /** 已处理的命令 ID（调用方传入以共享去重集合） */
  seenCommandIds?: Set<string>;
  /** 去重集合容量，超过后按插入序淘汰 */
  dedupeCapacity?: number;
  safetyRuntime?: SafetyRuntime;
}

type RawPipelineOutcome = (
  | { kind: 'unknown-action'; result: ActionResult }
  | { kind: 'duplicate-command'; result: ActionResult }
  | { kind: 'device-rejected'; result: ActionResult; category: ConstraintCategory }
  | { kind: 'rule-blocked'; result: ActionResult; violation: RuleViolation | undefined }
  | { kind: 'error'; result: ActionResult }
  | { kind: 'no-change'; result: ActionResult }
  | { kind: 'committed'; result: ActionResult; newState: GlobalState }) & { safetyHandled?: boolean; candidateState?: GlobalState };

export type PipelineOutcome = RawPipelineOutcome & { result: ActionResult & { status: ResultStatus } };

const DEFAULT_DEDUPE_CAPACITY = 256;

export class ActionExecutor {
  private readonly seenCommandIds: Set<string>;

  constructor(private readonly deps: ExecutorDeps) {
    this.seenCommandIds = deps.seenCommandIds ?? new Set();
  }

  /**
   * 预检：执行除"提交"外的全部检查，无副作用。
   * 预检成功后若状态变化，提交仍会按最新状态重新判断（检查在提交时重跑）。
   */
  check(action: Action, state: GlobalState, context?: SafetyEvaluationContext): PipelineOutcome {
    return this.run(action, state, { dryRun: true, context });
  }

  /** 执行并提交（提交 = 调用方随后将 newState 写入自己的存储） */
  execute(action: Action, state: GlobalState, context?: SafetyEvaluationContext): PipelineOutcome {
    const outcome = this.run(action, state, { dryRun: false, context });
    // Only accepted attempts consume an id. A rejected/error attempt can be retried
    // with the same id after correcting its preconditions; retries are revalidated.
    if (action.commandId && outcome.kind !== 'duplicate-command' && outcome.result.success) this.rememberCommand(action.commandId);
    return outcome;
  }
  completeSafetyTask(taskId: string, state: GlobalState, context: SafetyEvaluationContext): PipelineOutcome {
    const task = state.safety?.enabled ? state.safety.pendingTasks.find(item => item.id === taskId) : undefined;
    if (!task) return { kind: 'error', result: { status: 'ERROR', success: false, allowed: false, reasonCode: 'UNKNOWN_SAFETY_TASK', error: '待执行安全任务不存在。' } };
    return this.run(task.action, state, { dryRun: false, context, completingTaskId: taskId });
  }

  private run(action: Action, state: GlobalState, opts: { dryRun: boolean; cabinetStep?: boolean; context?: SafetyEvaluationContext; completingTaskId?: string }): PipelineOutcome {
    if (!opts.dryRun && !opts.completingTaskId && action.commandId && this.seenCommandIds.has(action.commandId)) {
      return { kind: 'duplicate-command', result: { status: 'DUPLICATE', success: true, allowed: true, noChange: true, reasonCode: 'DUPLICATE_COMMAND' } };
    }
    let outcome: RawPipelineOutcome;
    let previewCandidate: GlobalState|undefined;
    try {
      const runtime = this.deps.safetyRuntime, context = opts.context;
      if (runtime && !context) throw new SafetyActionError('SAFETY_CONTEXT_MISSING', '五防执行缺少可信运行上下文。');
      runtime?.assertScope(action);
      runtime?.validateLegacyCapabilities(action,state,context!);
      if (isSafetyAction(action)) {
        if (!runtime || !context) throw new SafetyActionError('FIVE_PREVENTION_DISABLED', '当前课程未启用五防动作。');
        const sourceIssue = checkSourceAction(action);
        if (sourceIssue) throw new SafetyActionError('SOURCE_ACTION_MISMATCH', sourceIssue);
        const candidate = runtime.plan(action, state, context, opts.completingTaskId);
        outcome = { kind: 'committed', result: { success: true, allowed: true }, newState: candidate };
      } else outcome = this.runInternal(action, state, opts);
      // 包裹所有早返回，柜内动作与重复合闸不能绕过统一安全/授权判定。
      if(opts.dryRun&&outcome.kind==='committed')previewCandidate=outcome.newState;
      if (runtime && context && !outcome.safetyHandled && (outcome.kind === 'committed' || outcome.kind === 'no-change')) {
        const candidate = outcome.kind === 'committed' ? outcome.newState : JSON.parse(JSON.stringify(state)) as GlobalState;
        if(opts.dryRun)previewCandidate=candidate;
        const evaluation = runtime.kernel.evaluate(action, state, candidate, context);
        if (!opts.completingTaskId && runtime.permits.requiresPermit(action, context) && state.safety?.enabled && !runtime.permits.check(action, state.safety, context)) throw new SafetyActionError('OPERATION_PERMIT_REQUIRED', '当前设备动作缺少有效、匹配且未消费的操作授权。');
        if (evaluation.conclusion === 'BLOCK' || evaluation.conclusion === 'UNKNOWN') {
          const primary = evaluation.primary!;
          const category = evaluation.conclusion === 'UNKNOWN' ? 'system' : 'interlock';
          const violation: RuleViolation = { timestamp: context.simNow, ruleId: primary.ruleId, severity: 'BLOCK', message: primary.message, attemptedAction: action, attemptBlocked: true, category };
          outcome = { kind: 'rule-blocked', violation, result: { status: 'REJECTED', success: false, allowed: false, error: primary.message, reasonCode: primary.reasonCode, safety: evaluation, category, ruleViolation: violation } };
        } else {
          runtime.finalize(action, state, candidate, context, opts.completingTaskId);
          outcome = stateFingerprint(state) === stateFingerprint(candidate) ? { kind: 'no-change', result: { success: true, allowed: true, noChange: true, safety: evaluation } }
            : { kind: 'committed', newState: candidate, result: { success: true, allowed: true, safety: evaluation, ...(opts.dryRun ? {} : { newState: candidate }) } };
        }
      }
    }
    catch (error: unknown) {
      if (error instanceof SafetyActionError && this.deps.safetyRuntime && opts.context) {
        const runtime = this.deps.safetyRuntime, deviceId = runtime.permits.target(action), device = runtime.definition.devices.find(device=>device.id===deviceId);
        const prevention = /PERMIT|TICKET|VERIFY|AUTHORITY|OUT_OF_SCOPE|KEY_WRONG/.test(error.reasonCode) ? 'FP1'
          : 'compartmentId' in action || error.reasonCode==='COMPARTMENT_KEY_TRAPPED' ? 'FP5'
          : 'isolationDeviceId' in action || ['BREAKER_RACK_IN','BREAKER_RACK_OUT','RACK_IN','RACK_OUT'].includes(action.type) ? 'FP2'
          : 'earthingDeviceId' in action || 'kitId' in action || 'toolId' in action ? 'FP3' : 'FP1';
        const unknown = /UNKNOWN|MISSING|UNSUPPORTED|UNSERVICEABLE|DEPENDENCY_CHANGED/.test(error.reasonCode);
        const category = unknown || opts.context.operator==='SYSTEM'&&opts.context.inputKind!=='CONTROLLABLE_COMMAND' ? 'system' : /PERMIT|TICKET|VERIFY/.test(error.reasonCode) ? 'procedure' : 'interlock';
        const safety = runtime.kernel.rejection(prevention, unknown?'UNKNOWN':'BLOCK', error.reasonCode, error.message, deviceId?[deviceId]:[], device?.regionIds ?? []);
        const violation: RuleViolation = { timestamp: opts.context.simNow, ruleId: safety.primary!.ruleId, severity:'BLOCK', message:error.message, attemptedAction:action, attemptBlocked:true, category };
        outcome = {kind:'rule-blocked',violation,result:{status:'REJECTED',success:false,allowed:false,error:error.message,reasonCode:error.reasonCode,category,safety,ruleViolation:violation}};
      } else outcome = error instanceof SafetyActionError ? { kind: 'device-rejected', category: 'interlock', result: { success: false, allowed: false, category: 'interlock', reasonCode: error.reasonCode, error: error.message } }
        : { kind: 'error', result: { success: false, allowed: false, category: 'system', reasonCode: 'EXECUTION_ERROR', error: error instanceof Error ? error.message : String(error) } };
    }
    const cancelled = action.type === 'CABINET_CONTROL' && ['CANCEL', 'CHARGE_CANCEL', 'RACK_ABORT', 'KEY_CANCEL'].includes(action.payload.operation);
    const status: ResultStatus = outcome.kind === 'committed' ? (cancelled ? 'CANCELLED' : 'COMMITTED')
      : outcome.kind === 'no-change' ? (cancelled ? 'CANCELLED' : 'NO_CHANGE')
      : outcome.kind === 'error' || outcome.result.category === 'system' ? 'ERROR' : 'REJECTED';
    return { ...outcome, ...(opts.dryRun&&previewCandidate?{candidateState:previewCandidate}:{}), result: { ...outcome.result, status: outcome.result.status ?? status } };
  }

  private runInternal(action: Action, state: GlobalState, opts: { dryRun: boolean; cabinetStep?: boolean; context?: SafetyEvaluationContext }): RawPipelineOutcome {
    const { deviceModelManager, ruleEngine, powerFlowSolver } = this.deps;

    // B-02：来源与动作类型必须匹配，防止“伪造来源”绕过入口约束
    const sourceIssue = checkSourceAction(action);
    if (sourceIssue) {
      return {
        kind: 'device-rejected',
        category: 'interlock',
        result: { success: false, allowed: false, error: sourceIssue, reasonCode: 'SOURCE_ACTION_MISMATCH' }
      };
    }
    if(action.type==='RESTORE_DISPLAY_SUPPLY'){const plan=planRestoreDisplaySupply(action,state,deviceModelManager.getProfileForDevice(action.deviceId));if(!plan.ok)return {kind:'device-rejected',category:'interlock',result:{success:false,allowed:false,error:plan.message,reasonCode:plan.reasonCode}};return plan.changed?{kind:'committed',newState:plan.state,result:{success:true,allowed:true}}:{kind:'no-change',result:{success:true,allowed:true,noChange:true}};}
    if(action.type==='SET_CONTROL_MODE'){
      const plan=planControlSelector(action,state,deviceModelManager.getProfileForDevice(action.deviceId));
      if(!plan.ok)return {kind:'device-rejected',category:'interlock',result:{success:false,allowed:false,error:plan.message,reasonCode:plan.reasonCode}};
      return plan.changed?{kind:'committed',newState:plan.state,result:{success:true,allowed:true}}:{kind:'no-change',result:{success:true,allowed:true,noChange:true}};
    }
    const selector=controlSelectorConstraint(action,state,deviceModelManager.getProfileForDevice('breakerId'in action?action.breakerId:''));
    if(selector)return {kind:'device-rejected',category:'interlock',result:{success:false,allowed:false,error:selector.message,reasonCode:selector.reasonCode}};
    if (this.deps.safetyRuntime && action.type === 'SOURCE_CHANGE') {
      const migrated = reduce(state, action), candidate = powerFlowSolver.updateStateWithPowerFlow(migrated, powerFlowSolver.solve(migrated));
      return { kind: 'committed', newState: candidate, result: { success: true, allowed: true } };
    }

    if (action.type === 'CABINET_CONTROL') {
      // 挂牌准备是锁牌附件动作：能力不足的设备在命令层拒绝，不能只靠界面隐藏
      const operation = (action as { payload?: { operation?: string } }).payload?.operation;
      if (operation === 'LOCK_PREPARE' && !deviceModelManager.hasLOTOCapability(action.deviceId)) {
        return {
          kind: 'device-rejected',
          category: 'teaching',
          result: { success: false, allowed: false, error: `${action.deviceId} 未配置锁牌附件，不能进入挂牌准备`, reasonCode: 'LOTO_UNSUPPORTED' }
        };
      }
      const plan = planCabinet(state, action, getCabinetMechanismSpec(deviceModelManager.getProfileForDevice(action.deviceId)));
      if (plan.error) return { kind: 'device-rejected', category: 'teaching', result: { success: false, allowed: false, error: plan.error, reasonCode: 'CABINET_CONDITION' } };
      let candidate = JSON.parse(JSON.stringify(state)) as GlobalState;
      let safetyResult:ActionResult['safety'];
      if (plan.inner) {
        const inner={...plan.inner,...(action.commandId?{commandId:action.commandId}:{})};
        const outcome = this.run(inner, state, { ...opts, cabinetStep: true });
        if (outcome.kind !== 'committed' && outcome.kind !== 'no-change') return outcome;
        if (outcome.kind === 'committed') candidate = outcome.newState;
        safetyResult=outcome.result.safety;
      }
      candidate.cabinets = { ...candidate.cabinets, [action.deviceId]: plan.next };
      // 准备手势不消费业务授权；真实inner已经完整校验/消费，外层只原子合并机构事实。
      if (stateFingerprint(candidate) === stateFingerprint(state)) return { kind: 'no-change', safetyHandled:true, result: { success: true, allowed: true, noChange: true,...(safetyResult?{safety:safetyResult}:{}) } };
      return { kind: 'committed', safetyHandled:true, result: { success: true, allowed: true, newState: candidate,...(safetyResult?{safety:safetyResult}:{}) }, newState: candidate };
    }
    const cabinetReason = opts.cabinetStep ? undefined : cabinetConstraint(action, state);
    if (cabinetReason) return { kind: 'device-rejected', category: 'teaching', result: { success: false, allowed: false, error: cabinetReason, reasonCode: 'CABINET_CONDITION' } };

    // 目标状态已达成：重复按下按“无变化”处理，不报“缺少储能/位置”等前置条件（E-05）
    // 例：断路器已合闸时再按一次 Push ON，应提示“状态无变化”，而不是“必须先储能”。
    // OPEN 不在此短路：分闸的 reducer 还负责把新设备的弹簧字段归一化为 DISCHARGED。
    const target = 'breakerId' in action ? state.breakers[action.breakerId] : undefined;
    if (target && (action.type === 'BREAKER_CLOSE' || action.type === 'CLOSE') && target.contact === 'CLOSED') {
      return { kind: 'no-change', result: { success: true, allowed: true, noChange: true } };
    }

    // Step 0: 动作类型白名单
    if (!isKnownActionType(action.type)) {
      return {
        kind: 'unknown-action',
        result: { success: false, allowed: false, error: `未知操作类型: ${action.type}`, reasonCode: 'UNKNOWN_ACTION_TYPE' }
      };
    }

    // Step 1: 设备模型检查（物理/机构限制 + 附件与控制条件）
    const deviceCheck = deviceModelManager.validateAction(action, state);
    if (!deviceCheck.canDo) {
      return {
        kind: 'device-rejected',
        category: deviceCheck.category ?? 'mechanical',
        result: {
          success: false,
          allowed: false,
          error: deviceCheck.reason,
          reasonCode: deviceCheck.reasonCode,
          category: deviceCheck.category ?? 'mechanical'
        }
      };
    }

    // Step 2: 规则检查（规程/联锁约束；求值异常由引擎转 configError）
    const ruleResult = ruleEngine.evaluate(action, state);
    if (!ruleResult.allowed) {
      const violation = ruleEngine.createViolation(ruleResult, action, true);
      return {
        kind: 'rule-blocked',
        violation,
        result: {
          success: false,
          allowed: false,
          error: ruleResult.denyMessage,
          reasonCode: ruleResult.configError ? 'RULE_CONFIG_ERROR' : 'RULE_BLOCKED',
          category: ruleResult.configError ? 'system' : (ruleResult.category ?? 'interlock'),
          ruleViolation: violation
        }
      };
    }

    // Step 3: 候选迁移 + 潮流求解（先候选后提交，异常不落盘）
    let candidate: GlobalState;
    try {
      const migrated = reduce(state, action);
      const solved = powerFlowSolver.updateStateWithPowerFlow(migrated, powerFlowSolver.solve(migrated));

      // 无变化检测（忽略时间戳）：重复/无效操作仅标记
      if (stateFingerprint(state) === stateFingerprint(solved)) {
        return { kind: 'no-change', result: { success: true, allowed: true, noChange: true } };
      }
      candidate = solved;
      const id = 'breakerId' in action ? action.breakerId : 'deviceId' in action ? action.deviceId : '';
      if (candidate.cabinets?.[id]) {
        const g = candidate.cabinets[id];
        if (['KEY_INSERT','KEY_REMOVE'].includes(action.type)) g.keyStage = 'idle';
        if (['LOTO_ATTACH','LOTO_REMOVE'].includes(action.type)) g.lockPrepared = false;
        if (candidate.breakers[id]) g.racking.currentPosition = candidate.breakers[id].pos;
      }
    } catch (error: any) {
      return {
        kind: 'error',
        result: { success: false, allowed: false, error: error.message, reasonCode: 'EXECUTION_ERROR' }
      };
    }

    if (opts.dryRun) {
      return { kind: 'committed', result: { success: true, allowed: true }, newState: candidate };
    }

    return {
      kind: 'committed',
      result: { success: true, allowed: true, newState: candidate },
      newState: candidate
    };
  }

  private rememberCommand(id: string): void {
    const configuredCapacity = this.deps.dedupeCapacity ?? DEFAULT_DEDUPE_CAPACITY;
    const capacity = Number.isSafeInteger(configuredCapacity) && configuredCapacity > 0 ? configuredCapacity : DEFAULT_DEDUPE_CAPACITY;
    if (this.seenCommandIds.size >= capacity) {
      const first = this.seenCommandIds.values().next().value;
      if (first !== undefined) this.seenCommandIds.delete(first);
    }
    this.seenCommandIds.add(id);
  }
}

export default ActionExecutor;

// ============ 电动再储能（I2-02b） ============

export interface RechargeContext {
  clock: SimulationClock;
  /** 当前断路器状态（只读） */
  getBreakerState(breakerId: string): BreakerState | undefined;
  /**
   * 电气事实指纹（E-03）：只覆盖会影响再储能有效性的电气状态。
   * 不能用全局 stateVersion —— 翻仪表页、开柜门等 CABINET_CONTROL 也会推进版本，
   * 会把正在进行的电机再储能误取消。
   */
  getFingerprint(): string;
  /** 原子提交弹簧变化（只改弹簧，不产生合闸） */
  commitSpringCharged(breakerId: string): void;
  getProfile(breakerId: string): DeviceBehaviorProfile | undefined;
  /** 控制电源是否可用（教学策略：默认按附件参数，实现方可叠加母线带电判断） */
  isControlPowerAvailable(breakerId: string): boolean;
  /**
   * 电动储能通道是否可用（F-03）。MCH 电机故障只影响自动再储能，
   * 手动储能手柄是另一条通道，不能被同一条故障牵连。
   */
  isChargeMotorAvailable?(breakerId: string): boolean;
}

/**
 * 电气事实指纹：节点带电、断路器位置/触头/脱扣/挂牌、开关、ATS、电源与发电机。
 * 刻意不含 spring_energy/charged（再储能自身输出）与 cabinets（教学界面状态）。
 */
export function electricalFingerprint(state: GlobalState): string {
  const pick = <T extends Record<string, unknown>>(map: T, keys: string[]) =>
    Object.fromEntries(Object.entries(map ?? {}).map(([id, v]) => [id, Object.fromEntries(keys.map(k => [k, (v as Record<string, unknown>)?.[k]]))]));
  return JSON.stringify({
    nodes: Object.fromEntries(Object.entries(state.nodes ?? {}).map(([id, n]) => [id, [!!n.energized, n.source]])),
    breakers: pick(state.breakers ?? {}, ['contact', 'pos', 'trip_state', 'protection_indication', 'tag_LOTO', 'keySlot']),
    switches: pick(state.switches ?? {}, ['contact']),
    ats: pick(state.ats ?? {}, ['selectedSource', 'mode', 'contacts']),
    sources: state.sources,
    gen: state.gen,
  });
}

/**
 * 合闸耗能后按配置调度电动再储能：
 * - 仅当配置 electricRecharge 且已安装启用的 chargeMotor；
 * - 完成只改变弹簧（绝不产生第二次合闸）；
 * - 电气事实变化（V07）或控制电源失电时取消；纯教学界面操作不取消（E-03）。
 */
export function scheduleElectricRecharge(ctx: RechargeContext, breakerId: string, remainingMs?: number): void {
  const profile = ctx.getProfile(breakerId);
  if (!profile?.capabilities.electricRecharge) return;
  const motor = profile.attachments.find(a => a.id === 'chargeMotor');
  if (!motor || motor.installed !== true) return;

  const raw = profile.parameters.electricRechargeMs;
  const delay = typeof raw === 'number' && raw > 0 ? raw : 5000;
  const fingerprintAtSchedule = ctx.getFingerprint();

  ctx.clock.schedule(remainingMs ?? delay, () => {
    // 旧完成事件失效：电气事实已变（合闸位置、电源、脱扣、挂牌等）
    if (ctx.getFingerprint() !== fingerprintAtSchedule) return;
    // 控制电源失电：按教学策略取消本次再储能
    if (!ctx.isControlPowerAvailable(breakerId)) return;
    // MCH 电机故障：电动通道不可用，但手动储能仍可由学员完成
    if (ctx.isChargeMotorAvailable && !ctx.isChargeMotorAvailable(breakerId)) return;
    const breaker = ctx.getBreakerState(breakerId);
    if (!breaker || breaker.contact !== 'CLOSED') return; // 仅合闸状态自动再储能
    if (breaker.spring_energy === 'CHARGED') return;
    ctx.commitSpringCharged(breakerId);
  });
}
