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
  RulesConfig,
  DeviceProfilesConfig,
  SessionSnapshot
} from '../types';
import { StateStore } from '../state/StateStore';
import { reduce } from '../state/reducers';
import { RuleEngine } from './RuleEngine';
import { ActionExecutor, scheduleElectricRecharge } from './ActionExecutor';
import { RealClock, SimulationClock, ClockHandle } from './SimulationClock';
import { PowerFlowSolver } from './PowerFlowSolver';
import { DeviceModelManager } from '../models';
import { validateScenario } from '../config/validate';
import { ProcedureEngine } from './ProcedureEngine';
import { ServiceEngine } from './ServiceEngine';
import { FaultEngine } from './FaultEngine';
import { SESSION_SCHEMA_VERSION } from './sessionSchema';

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
  /** 注入时钟（I2-05b）：测试用 ManualClock，生产用 RealClock */
  clock?: SimulationClock;
  /** 课程模式（I3-05，内核侧先实现考核权限的最小校验） */
  mode?: 'demo' | 'practice' | 'exam';
  /** 设备行为配置（I1-04）：电动再储能等行为按配置驱动 */
  deviceProfiles?: DeviceProfilesConfig;
  /** 支路物业服务映射（I5-03）：提供后启用服务状态机 */
  serviceMap?: any;
  /** 故障引擎（I5-01）：外部创建以共享时钟，或仅注入 faultClock */
  faultEngine?: FaultEngine;
  faultClock?: any;
}

export class ScenarioRunner {
  private readonly onStateChange?: (state: GlobalState) => void;
  private readonly clock: SimulationClock;
  private readonly mode: 'demo' | 'practice' | 'exam';
  private readonly executor: ActionExecutor;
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

  private operationLog: OperationLogEntry[] = [];
  private violations: RuleViolation[] = [];
  private eventQueue: ScenarioEvent[] = [];
  private triggeredEvents: Set<string> = new Set();
  private startTime: number = 0;
  private score: number = 100;
  private isRunning: boolean = false;
  private eventTimers: Map<string, ClockHandle> = new Map();
  /** "曾经达成"类目标（NODE_ENERGIZED/DEVICE_STATE）的锁存记录；NO_RULE_VIOLATION 不锁存、必须持续满足 */
  private objectiveAchieved: Set<string> = new Set();
  /** 回放元数据：本次演练对应的拓扑/场景配置版本 */
  private readonly configVersion: string;

  constructor(config: ScenarioRunnerConfig) {
    // 装配期校验：目标类型、引用存在性、事件参数（fail-fast）
    validateScenario(config.scenario, config.topology);

    this.onStateChange = config.onStateChange;
    this.clock = config.clock ?? new RealClock();
    this.mode = config.mode ?? 'practice';
    this.scenario = config.scenario;
    this.configVersion = `topology@${config.topology.version}/scenario@${config.scenario.version ?? 'unknown'}`;
    this.stateStore = new StateStore();
    this.ruleEngine = new RuleEngine(config.rules, { topology: config.topology });
    this.powerFlowSolver = new PowerFlowSolver(config.topology);
    this.deviceModelManager = new DeviceModelManager();
    if (config.deviceProfiles) {
      this.deviceModelManager.initFromProfiles(config.deviceProfiles, config.topology);
    }
    this.executor = new ActionExecutor({
      deviceModelManager: this.deviceModelManager,
      ruleEngine: this.ruleEngine,
      powerFlowSolver: this.powerFlowSolver
    });
    this.topologyEdges = config.topology.edges;
    this.procedure = config.scenario.procedure
      ? new ProcedureEngine(config.scenario.procedure.steps, {
          getDeviceFields: (id) => {
            const st = this.stateStore.getState();
            return (st.breakers[id] ?? st.switches[id] ?? st.ats[id]) as unknown as Record<string, unknown> | undefined;
          },
          getVersion: () => this.stateStore.getVersion(),
          getLastPowerChangeVersion: () => this.lastPowerChangeVersion
        })
      : null;
    this.lastPowerChangeVersion = this.stateStore.getVersion();
    this.faults = config.faultEngine ?? new FaultEngine(config.faultClock ?? this.clock);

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

    // I5-03/04：服务引擎在初态潮流之后建立（首次见电语义正确）
    if (config.serviceMap) {
      this.services = new ServiceEngine(config.serviceMap, this.clock, () => this.stateStore.getState());
      this.services.observe(this.stateStore.getState());
      this.services.refresh(this.stateStore.getState());
    }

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
   * Clear all event timers
   */
  private clearAllTimers(): void {
    for (const timer of this.eventTimers.values()) {
      timer.cancel();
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

      const handle: ClockHandle = this.clock.schedule(delay, () => {
        if (this.isRunning && !this.triggeredEvents.has(event.id)) {
          this.triggerEvent(event);
        }
      });

      this.eventTimers.set(event.id, handle);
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
  /**
   * Execute an action（I2-05a：动作管线唯一实现在 ActionExecutor，本方法叠加
   * 快照/操作日志/评分/事件通知等会话关注点）
   */
  executeAction(action: Action, operator: OperatorType = 'TRAINEE'): ActionResult {
    const currentState = this.stateStore.getState();

    // 考核模式权限（I3-05 内核侧最小实现）：学员不能注入教员/保护命令
    if (this.mode === 'exam' && operator === 'TRAINEE' &&
        (action.type === 'SOURCE_CHANGE' || action.source === 'PROTECTION')) {
      const denied: ActionResult = {
        success: false,
        allowed: false,
        error: '考核模式下学员不能注入教员/保护命令',
        reasonCode: 'MODE_FORBIDDEN'
      };
      this.operationLog.push({
        timestamp: Date.now(),
        action,
        result: 'BLOCKED',
        denyReason: denied.error,
        operator,
        configVersion: this.configVersion
      });
      return denied;
    }

    // Create snapshot before action
    const snapshotId = this.stateStore.createSnapshot(`Before ${action.type}`);

    const outcome = this.executor.execute(action, currentState);
    const result = outcome.result;

    const pushLog = (blocked: boolean, reason?: string) => {
      this.operationLog.push({
        timestamp: Date.now(),
        action,
        result: blocked ? 'BLOCKED' : 'ALLOWED',
        denyReason: reason,
        operator,
        stateSnapshot: snapshotId,
        configVersion: this.configVersion
      });
    };

    switch (outcome.kind) {
      case 'unknown-action':
      case 'duplicate-command':
        pushLog(true, result.error);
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
        pushLog(false, '状态无变化（重复/无效操作）');
        return result;

      case 'committed': {
        const oldState = currentState;
        this.stateStore.setState(outcome.newState);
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
        this.services?.refresh(outcome.newState);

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
          scheduleElectricRecharge(this.rechargeContext(), action.breakerId);
        }

        return {
          success: true,
          allowed: true,
          energizedDiff,
          newState: outcome.newState,
          stateVersion: this.stateStore.getVersion()
        };
      }
    }
  }

  /** 电动再储能上下文（I2-02b）：控制电源按附件参数 + 上级母线带电共同判断 */
  private rechargeContext() {
    return {
      clock: this.clock,
      getBreakerState: (id: string) => this.stateStore.getState().breakers[id],
      getVersion: () => this.stateStore.getVersion(),
      commitSpringCharged: (id: string) => {
        const state = this.stateStore.getState();
        const breaker = state.breakers[id];
        if (!breaker || breaker.spring_energy === 'CHARGED') return;
        breaker.charged = true;
        breaker.spring_energy = 'CHARGED';
        this.stateStore.setState(state);
      },
      getProfile: (id: string) => this.deviceModelManager.getProfileForDevice(id),
      isControlPowerAvailable: (id: string) => {
        if (!this.deviceModelManager.hasControlPower(id)) return false;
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
  stop(): void {
    this.isRunning = false;
    this.clearAllTimers();
    if (this.clock instanceof RealClock) this.clock.cancelAll();
    console.log(`[ScenarioRunner] Stopped scenario: ${this.scenario.name}`);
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
   * 导出会话快照（I4-04a）：设备、评分、违规、目标锁存、事件游标与剩余时间。
   * 待执行事件保存类型和参数而非函数；schemaVersion 不匹配时恢复拒绝。
   */
  exportSession(): SessionSnapshot {
    const pending: SessionSnapshot['pendingEvents'] = [];
    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;
      if (event.type === 'EXTERNAL_TRIGGER') continue;
      const handle = this.eventTimers.get(event.id);
      const at = (handle as any)?.at;
      const delayParam = event.afterParam ? (this.scenario.parameters[event.afterParam] ?? 0) : 0;
      const scheduledDelay = event.startOnTrigger ? 0 : delayParam;
      const remaining = typeof at === 'number'
        ? Math.max(0, at - this.clock.now())
        : scheduledDelay;
      if (this.eventTimers.has(event.id)) {
        pending.push({ eventId: event.id, remainingMs: remaining });
      }
    }
    return {
      schemaVersion: SESSION_SCHEMA_VERSION,
      configVersion: this.configVersion,
      simNow: this.clock.now(),
      state: this.stateStore.getState(),
      score: this.score,
      violations: this.violations,
      objectiveAchieved: [...this.objectiveAchieved],
      triggeredEventIds: [...this.triggeredEvents],
      pendingEvents: pending,
      operationLog: this.operationLog,
      services: this.services?.exportState()
    };
  }

  /**
   * 恢复会话快照（I4-04b）：校验 schema 与配置兼容；失败抛错，
   * 不改变当前运行器任何状态（调用方保证不覆盖有效会话）。
   */
  restoreSession(snapshot: SessionSnapshot): void {
    if (!snapshot || snapshot.schemaVersion !== SESSION_SCHEMA_VERSION) {
      throw new Error(`会话快照 schema 版本不兼容（期望 ${SESSION_SCHEMA_VERSION}，实际 ${(snapshot as any)?.schemaVersion ?? '缺失'}）`);
    }
    if (!snapshot.state || !snapshot.state.breakers || !snapshot.state.nodes) {
      throw new Error('会话快照损坏：缺少设备状态');
    }
    if (snapshot.configVersion !== this.configVersion) {
      throw new Error(`会话快照配置不兼容：快照 ${snapshot.configVersion}，当前 ${this.configVersion}`);
    }

    // 停掉现有计时，再重建
    this.clearAllTimers();
    this.stateStore.setState(snapshot.state);
    this.score = snapshot.score;
    this.violations = snapshot.violations;
    this.objectiveAchieved = new Set(snapshot.objectiveAchieved);
    this.triggeredEvents = new Set(snapshot.triggeredEventIds);
    this.procedure?.restoreEvidence((snapshot as any).evidence ?? []);
    // I5-04：服务状态纳入快照恢复（等待中的恢复任务按配置重排由 refresh 自然处理）
    this.services?.restoreState((snapshot.services ?? []) as any);

    // 重排未触发事件：按剩余仿真时间
    for (const pending of snapshot.pendingEvents ?? []) {
      const event = this.eventQueue.find(e => e.id === pending.eventId);
      if (!event) continue;
      const handle = this.clock.schedule(pending.remainingMs, () => {
        if (this.isRunning && !this.triggeredEvents.has(event.id)) {
          this.triggerEvent(event);
        }
      });
      this.eventTimers.set(event.id, handle);
    }
  }

  /**
   * 提交作业检查证据（I4-02c）
   */
  submitCheck(stepId: string) {
    if (!this.procedure) {
      return { accepted: false, reasonCode: 'UNKNOWN_STEP' as const, message: '当前场景未定义作业过程' };
    }
    const result = this.procedure.submitCheck(stepId);
    // 检查通过属于 SYSTEM 行为产生的记录型事件，不计分不入违规
    return result;
  }

  /** 最近关键供电变化的状态版本（I4-02b） */
  getLastPowerChangeVersion(): number {
    return this.lastPowerChangeVersion;
  }

  /** 当前仿真时间（I4-01b：来自会话时钟） */
  getSimTime(): number {
    return this.clock.now();
  }

  /**
   * Check rules without executing（与 executeAction 使用同一规则引擎，保证预览口径一致）
   */
  checkRules(action: Action): { allowed: boolean; ruleId?: string; message?: string } {
    // 预检走统一执行器（I2-05c）：与提交同一管线，无副作用
    const outcome = this.executor.check(action, this.stateStore.getState());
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
