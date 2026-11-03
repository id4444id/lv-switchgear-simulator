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
import { SimulationClock } from './SimulationClock';
import { isKnownActionType, reduce } from '../state/reducers';
import { DeviceModelManager } from '../models/DeviceModelManager';
import { RuleEngine } from './RuleEngine';
import { PowerFlowSolver } from './PowerFlowSolver';

/** 状态指纹（忽略 timestamp）：无变化检测 */
export function stateFingerprint(s: GlobalState): string {
  const c = JSON.parse(JSON.stringify(s)) as GlobalState;
  c.timestamp = 0;
  return JSON.stringify(c);
}

export interface ExecutorDeps {
  deviceModelManager: DeviceModelManager;
  ruleEngine: RuleEngine;
  powerFlowSolver: PowerFlowSolver;
  /** 已处理的命令 ID（调用方传入以共享去重集合） */
  seenCommandIds?: Set<string>;
  /** 去重集合容量，超过后按插入序淘汰 */
  dedupeCapacity?: number;
}

export type PipelineOutcome =
  | { kind: 'unknown-action'; result: ActionResult }
  | { kind: 'duplicate-command'; result: ActionResult }
  | { kind: 'device-rejected'; result: ActionResult; category: ConstraintCategory }
  | { kind: 'rule-blocked'; result: ActionResult; violation: RuleViolation | undefined }
  | { kind: 'error'; result: ActionResult }
  | { kind: 'no-change'; result: ActionResult }
  | { kind: 'committed'; result: ActionResult; newState: GlobalState };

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
  check(action: Action, state: GlobalState): PipelineOutcome {
    return this.run(action, state, { dryRun: true });
  }

  /** 执行并提交（提交 = 调用方随后将 newState 写入自己的存储） */
  execute(action: Action, state: GlobalState): PipelineOutcome {
    return this.run(action, state, { dryRun: false });
  }

  private run(action: Action, state: GlobalState, opts: { dryRun: boolean }): PipelineOutcome {
    const { deviceModelManager, ruleEngine, powerFlowSolver } = this.deps;

    // 命令去重：重复 commandId 不重复生效（预检不去重，允许反复预检）
    const commandId = action.commandId;
    if (!opts.dryRun && commandId) {
      if (this.seenCommandIds.has(commandId)) {
        return {
          kind: 'duplicate-command',
          result: { success: true, allowed: true, noChange: true, error: `重复命令已忽略: ${commandId}` }
        };
      }
      this.rememberCommand(commandId);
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
    const capacity = this.deps.dedupeCapacity ?? DEFAULT_DEDUPE_CAPACITY;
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
  /** 状态版本（I2-05c）：版本变化说明状态被其他命令/事件改变，旧完成事件失效 */
  getVersion(): number;
  /** 原子提交弹簧变化（只改弹簧，不产生合闸） */
  commitSpringCharged(breakerId: string): void;
  getProfile(breakerId: string): DeviceBehaviorProfile | undefined;
  /** 控制电源是否可用（教学策略：默认按附件参数，实现方可叠加母线带电判断） */
  isControlPowerAvailable(breakerId: string): boolean;
}

/**
 * 合闸耗能后按配置调度电动再储能：
 * - 仅当配置 electricRecharge 且已安装启用的 chargeMotor；
 * - 完成只改变弹簧（绝不产生第二次合闸）；
 * - 状态版本变化（重置/其他命令）或控制电源失电时取消（V07）。
 */
export function scheduleElectricRecharge(ctx: RechargeContext, breakerId: string): void {
  const profile = ctx.getProfile(breakerId);
  if (!profile?.capabilities.electricRecharge) return;
  const motor = profile.attachments.find(a => a.id === 'chargeMotor');
  if (!motor || motor.installed !== true) return;

  const raw = profile.parameters.electricRechargeMs;
  const delay = typeof raw === 'number' && raw > 0 ? raw : 5000;
  const versionAtSchedule = ctx.getVersion();

  ctx.clock.schedule(delay, () => {
    // 旧完成事件失效：版本已被其他命令/重置推进
    if (ctx.getVersion() !== versionAtSchedule) return;
    // 控制电源失电：按教学策略取消本次再储能
    if (!ctx.isControlPowerAvailable(breakerId)) return;
    const breaker = ctx.getBreakerState(breakerId);
    if (!breaker || breaker.contact !== 'CLOSED') return; // 仅合闸状态自动再储能
    if (breaker.spring_energy === 'CHARGED') return;
    ctx.commitSpringCharged(breakerId);
  });
}
