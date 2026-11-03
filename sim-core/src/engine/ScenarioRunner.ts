/**
 * ScenarioRunner - Executes scenarios with event timing and objective checking
 */

import {
  Scenario,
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
  RulesConfig
} from '../types';
import { StateStore } from '../state/StateStore';
import { reduce, isKnownActionType } from '../state/reducers';
import { RuleEngine } from './RuleEngine';
import { PowerFlowSolver } from './PowerFlowSolver';
import { DeviceModelManager } from '../models';
import { validateScenario } from '../config/validate';

/** 状态指纹（忽略 timestamp）：用于无变化检测 */
function stateFingerprint(s: GlobalState): string {
    const c = JSON.parse(JSON.stringify(s)) as GlobalState;
    c.timestamp = 0;
    return JSON.stringify(c);
}

export interface ScenarioRunnerConfig {
  topology: TopologyConfig;
  rules: RulesConfig;
  scenario: Scenario;
  onStateChange?: (state: GlobalState) => void;
}

export class ScenarioRunner {
  private readonly onStateChange?: (state: GlobalState) => void;
  private scenario: Scenario;
  private stateStore: StateStore;
  private ruleEngine: RuleEngine;
  private powerFlowSolver: PowerFlowSolver;
  private deviceModelManager: DeviceModelManager;

  private operationLog: OperationLogEntry[] = [];
  private violations: RuleViolation[] = [];
  private eventQueue: ScenarioEvent[] = [];
  private triggeredEvents: Set<string> = new Set();
  private startTime: number = 0;
  private score: number = 100;
  private isRunning: boolean = false;
  private eventTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  /** "曾经达成"类目标（NODE_ENERGIZED/DEVICE_STATE）的锁存记录；NO_RULE_VIOLATION 不锁存、必须持续满足 */
  private objectiveAchieved: Set<string> = new Set();
  /** 回放元数据：本次演练对应的拓扑/场景配置版本 */
  private readonly configVersion: string;

  constructor(config: ScenarioRunnerConfig) {
    // 装配期校验：目标类型、引用存在性、事件参数（fail-fast）
    validateScenario(config.scenario, config.topology);

    this.onStateChange = config.onStateChange;
    this.scenario = config.scenario;
    this.configVersion = `topology@${config.topology.version}/scenario@${config.scenario.version ?? 'unknown'}`;
    this.stateStore = new StateStore();
    this.ruleEngine = new RuleEngine(config.rules, { topology: config.topology });
    this.powerFlowSolver = new PowerFlowSolver(config.topology);
    this.deviceModelManager = new DeviceModelManager();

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

    // Calculate initial power flow
    this.recalculatePowerFlow();

    // Initialize event queue
    this.eventQueue = [...this.scenario.events];
    this.score = this.scenario.scoring.startScore;
  }

  /**
   * Start the scenario
   */
  start(): void {
    this.startTime = Date.now();
    this.isRunning = true;

    // Process immediate events (T+0)
    this.processImmediateEvents();

    // Schedule delayed events
    this.scheduleDelayedEvents();

    console.log(`[ScenarioRunner] Started scenario: ${this.scenario.name}`);
  }

  /**
   * Stop the scenario and clear all timers
   */
  stop(): void {
    this.isRunning = false;
    this.clearAllTimers();
    console.log(`[ScenarioRunner] Stopped scenario: ${this.scenario.name}`);
  }

  /**
   * Clear all event timers
   */
  private clearAllTimers(): void {
    for (const timer of this.eventTimers.values()) {
      clearTimeout(timer);
    }
    this.eventTimers.clear();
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

      const timer = setTimeout(() => {
        if (this.isRunning && !this.triggeredEvents.has(event.id)) {
          this.triggerEvent(event);
        }
      }, delay);

      this.eventTimers.set(event.id, timer);
      console.log(`[ScenarioRunner] Scheduled event ${event.id} after ${delay}ms`);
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

    const elapsed = Date.now() - this.startTime;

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
  trigger(triggerName: string): void {
    const event = this.eventQueue.find(
      e => e.type === 'EXTERNAL_TRIGGER' && e.triggerName === triggerName
    );

    if (event && !this.triggeredEvents.has(event.id)) {
      this.triggerEvent(event);
      // 以此触发为计时起点的事件，从现在开始延时调度
      this.scheduleEventsAfter(triggerName);
    } else {
      console.warn(`[ScenarioRunner] Unknown or already triggered event: ${triggerName}`);
    }
  }

  /**
   * Trigger a specific event
   */
  private triggerEvent(event: ScenarioEvent): void {
    this.triggeredEvents.add(event.id);
    console.log(`[ScenarioRunner] Event triggered: ${event.id} - ${event.note || event.type}`);

    // GEN_STOP 无 payload 时按语义停机（原实现直接跳过，导致"停机事件不停机"）
    let payload = event.payload;
    if (!payload && event.type === 'GEN_STOP') {
      payload = { gen: { running: false, ready: false } };
    }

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
      this.onStateChange?.(this.stateStore.getState());
    }
  }

  /**
   * Execute an action
   */
  executeAction(action: Action, operator: OperatorType = 'TRAINEE'): ActionResult {
    const currentState = this.stateStore.getState();

    // Step 0: 动作类型白名单
    if (!isKnownActionType(action.type)) {
      const logEntry: OperationLogEntry = {
        timestamp: Date.now(),
        action,
        result: 'BLOCKED',
        denyReason: `未知操作类型: ${action.type}`,
        operator,
        configVersion: this.configVersion
      };
      this.operationLog.push(logEntry);
      return {
        success: false,
        allowed: false,
        error: `未知操作类型: ${action.type}`
      };
    }

    // Create snapshot before action
    const snapshotId = this.stateStore.createSnapshot(`Before ${action.type}`);

    // Step 1: Device model validation (physical constraints)
    const deviceCheck = this.deviceModelManager.validateAction(action, currentState);
    if (!deviceCheck.canDo) {
      // Log the operation as blocked by device constraints
      const logEntry: OperationLogEntry = {
        timestamp: Date.now(),
        action,
        result: 'BLOCKED',
        denyReason: deviceCheck.reason,
        operator,
        stateSnapshot: snapshotId
      };
      this.operationLog.push(logEntry);

      console.log(`[ScenarioRunner] Action BLOCKED by device: ${deviceCheck.reason}`);

      return {
        success: false,
        allowed: false,
        error: deviceCheck.reason
      };
    }

    // Step 2: Evaluate safety rules (JSON-Logic interlock rules)
    const ruleResult = this.ruleEngine.evaluate(action, currentState);

    // Log the operation
    const logEntry: OperationLogEntry = {
      timestamp: Date.now(),
      action,
      result: ruleResult.allowed ? 'ALLOWED' : 'BLOCKED',
      denyReason: ruleResult.denyMessage,
      operator,
      stateSnapshot: snapshotId,
      configVersion: this.configVersion
    };
    this.operationLog.push(logEntry);

    // If blocked by rule, record violation and apply penalty (统一评分：安全违规按场景配置扣分)
    if (!ruleResult.allowed) {
      const violation = this.ruleEngine.createViolation(ruleResult, action);
      if (violation) {
        this.violations.push(violation);
        this.applyViolationPenalty(violation);

        console.log(`[ScenarioRunner] Action BLOCKED by rule: ${ruleResult.denyMessage} (-penalty)`);
      }

      return {
        success: false,
        allowed: false,
        error: ruleResult.denyMessage,
        ruleViolation: violation
      };
    }

    // Step 3: 先在候选状态上完成迁移与潮流求解，全部成功后一次性提交，
    // 避免"返回失败但设备状态已改变"的半成品状态
    try {
      const oldState = currentState;
      const newState = reduce(currentState, action);

      const powerFlowResult = this.powerFlowSolver.solve(newState);
      const stateWithPower = this.powerFlowSolver.updateStateWithPowerFlow(newState, powerFlowResult);

      // 无变化检测：动作被识别但状态未变（如重复合闸、重复储能），
      // 不算有效操作（Step 2 已记录 ALLOWED 日志，此处仅标记返回）
      const noChange = JSON.stringify(oldState) === JSON.stringify(stateWithPower);
      if (noChange) {
        return { success: true, allowed: true, noChange: true };
      }

      this.stateStore.setState(stateWithPower);
      this.checkObjectives();

      // Calculate energized diff
      const diffChanges = this.powerFlowSolver.calculateDiff(oldState, stateWithPower);
      const energizedDiff: EnergizedDiff = {
        timestamp: Date.now(),
        changes: diffChanges
      };

      // Log power changes
      if (diffChanges.length > 0) {
        for (const change of diffChanges) {
          console.log(
            `[ScenarioRunner] Power change: ${change.nodeId} - ` +
            `energized: ${change.from.energized} -> ${change.to.energized}, ` +
            `source: ${change.from.source} -> ${change.to.source}`
          );
        }
      }

      console.log(`[ScenarioRunner] Action executed: ${action.type}`);

      return {
        success: true,
        allowed: true,
        energizedDiff,
        newState: stateWithPower
      };
    } catch (error: any) {
      console.log(`[ScenarioRunner] Action failed: ${error.message}`);
      return {
        success: false,
        allowed: false,
        error: error.message
      };
    }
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
    // Find penalty in scoring config
    const scoringRule = this.scenario.scoring.violations.find(
      (v: any) => v.ruleId === violation.ruleId
    );

    if (scoringRule) {
      this.score -= scoringRule.penalty || 10;
    } else {
      // Default penalty
      this.score -= violation.severity === 'BLOCK' ? 10 : 5;
    }

    this.score = Math.max(0, this.score);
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
      const isEverAchieved = objective.type === 'NODE_ENERGIZED' || objective.type === 'DEVICE_STATE';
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

  /**
   * Get operation log
   */
  getOperationLog(): OperationLogEntry[] {
    return [...this.operationLog];
  }

  /**
   * Get violations
   */
  getViolations(): RuleViolation[] {
    return [...this.violations];
  }

  /**
   * Check rules without executing（与 executeAction 使用同一规则引擎，保证预览口径一致）
   */
  checkRules(action: Action): { allowed: boolean; ruleId?: string; message?: string } {
    const result = this.ruleEngine.evaluate(action, this.stateStore.getState());
    return {
      allowed: result.allowed,
      ruleId: result.ruleId,
      message: result.denyMessage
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
  isComplete(): boolean {
    const results = this.checkObjectives();
    return results.every(r => r.passed);
  }

  /**
   * Get active power paths for UI
   */
  getActivePaths() {
    const state = this.stateStore.getState();
    return this.powerFlowSolver.getActivePaths(state);
  }

  /**
   * Take a snapshot of current state
   */
  takeSnapshot(): string {
    return this.stateStore.createSnapshot(`${this.configVersion} scenario_${Date.now()}`);
  }

  /**
   * Rollback to a specific snapshot
   */
  rollback(snapshotId: string): boolean {
    return this.stateStore.rollbackToSnapshot(snapshotId);
  }

  /**
   * Rollback to last snapshot
   */
  rollbackLast(): boolean {
    const snapshots = this.stateStore.getSnapshots();
    if (snapshots.length === 0) return false;

    const lastSnapshot = snapshots[snapshots.length - 1];
    return this.stateStore.rollbackToSnapshot(lastSnapshot.id);
  }
}

export default ScenarioRunner;
