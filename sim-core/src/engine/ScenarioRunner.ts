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
import { reduce } from '../state/reducers';
import { RuleEngine } from './RuleEngine';
import { PowerFlowSolver } from './PowerFlowSolver';
import { DeviceModelManager } from '../models';

export interface ScenarioRunnerConfig {
  topology: TopologyConfig;
  rules: RulesConfig;
  scenario: Scenario;
}

export class ScenarioRunner {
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

  constructor(config: ScenarioRunnerConfig) {
    this.scenario = config.scenario;
    this.stateStore = new StateStore();
    this.ruleEngine = new RuleEngine(config.rules, { topology: config.topology });
    this.powerFlowSolver = new PowerFlowSolver(config.topology);
    this.deviceModelManager = new DeviceModelManager();

    // Initialize device models from topology
    this.deviceModelManager.initFromTopology(config.topology);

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
   */
  private scheduleDelayedEvents(): void {
    for (const event of this.eventQueue) {
      if (this.triggeredEvents.has(event.id)) continue;
      if (event.type === 'EXTERNAL_TRIGGER') continue;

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
      }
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
   */
  trigger(triggerName: string): void {
    const event = this.eventQueue.find(
      e => e.type === 'EXTERNAL_TRIGGER' && e.triggerName === triggerName
    );

    if (event && !this.triggeredEvents.has(event.id)) {
      this.triggerEvent(event);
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

    // Apply event payload to state
    if (event.payload) {
      const currentState = this.stateStore.getState();
      const action: Action = {
        type: 'SOURCE_CHANGE',
        payload: event.payload
      };

      const newState = reduce(currentState, action);
      this.stateStore.setState(newState);

      // Recalculate power flow
      this.recalculatePowerFlow();
    }
  }

  /**
   * Execute an action
   */
  executeAction(action: Action, operator: OperatorType = 'TRAINEE'): ActionResult {
    const currentState = this.stateStore.getState();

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
      stateSnapshot: snapshotId
    };
    this.operationLog.push(logEntry);

    // If blocked by rule, record violation (no penalty for blocked attempts)
    if (!ruleResult.allowed) {
      const violation = this.ruleEngine.createViolation(ruleResult, action);
      if (violation) {
        this.violations.push(violation);
        // Note: Penalty is NOT applied for blocked actions - see fix #9

        console.log(`[ScenarioRunner] Action BLOCKED by rule: ${ruleResult.denyMessage}`);
      }

      return {
        success: false,
        allowed: false,
        error: ruleResult.denyMessage,
        ruleViolation: violation
      };
    }

    // Step 3: Apply the action (state change)
    try {
      const oldState = currentState;
      const newState = reduce(currentState, action);
      this.stateStore.setState(newState);

      // Step 4: Recalculate power flow
      const powerFlowResult = this.powerFlowSolver.solve(newState);
      const stateWithPower = this.powerFlowSolver.updateStateWithPowerFlow(newState, powerFlowResult);
      this.stateStore.setState(stateWithPower);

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
        allowed: true,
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
            passed = objective.mustBe ? isEnergized : !isEnergized;
            message = passed
              ? `${objective.nodeId} 带电状态符合预期`
              : `${objective.nodeId} 带电状态不符合预期 (当前: ${isEnergized}, 期望: ${objective.mustBe})`;
          }
          break;

        case 'NO_RULE_VIOLATION':
          if (objective.ruleIds) {
            const relevantViolations = this.violations.filter(
              v => objective.ruleIds!.includes(v.ruleId)
            );
            passed = relevantViolations.length === 0;
            message = passed
              ? '未触发指定规则违规'
              : `触发了 ${relevantViolations.length} 次规则违规`;
          }
          break;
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
   * Get current score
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
  getScenarioInfo(): { id: string; name: string } {
    return {
      id: this.scenario.id,
      name: this.scenario.name
    };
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
    return this.stateStore.createSnapshot(`scenario_${Date.now()}`);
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
