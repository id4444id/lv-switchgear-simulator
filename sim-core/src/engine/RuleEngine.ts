/**
 * RuleEngine - Evaluates interlock rules using JSON-Logic
 * All actions must pass through this engine before state modification
 */

import * as jsonLogic from 'json-logic-js';
import {
  Rule,
  RulesConfig,
  RuleEvalResult,
  GlobalState,
  Action,
  RuleViolation,
  TopologyConfig,
  PositionState,
  SourceType
} from '../types';
import { PowerFlowSolver } from './PowerFlowSolver';

// Register custom 'not' operation for json-logic-js
// json-logic-js uses '!' instead of 'not', but our rules use 'not'
jsonLogic.add_operation('not', (value: any) => !jsonLogic.truthy(value));

export interface RuleContext {
  action: string;
  deviceId: string;
  state: GlobalState;
  ats?: {
    requestedSource?: string;
  };
}

export class RuleEngine {
  private rules: Rule[];
  private powerFlowSolver?: PowerFlowSolver;

  constructor(rulesConfig: RulesConfig, options?: { topology?: TopologyConfig }) {
    this.rules = rulesConfig.rules;
    if (options?.topology) {
      this.powerFlowSolver = new PowerFlowSolver(options.topology);
    }
  }

  /**
   * Build context object for JSON-Logic evaluation
   */
  private buildContext(action: Action, state: GlobalState): RuleContext {
    // Determine device ID from action
    let deviceId = '';
    if ('breakerId' in action) {
      deviceId = action.breakerId;
    } else if ('switchId' in action) {
      deviceId = action.switchId;
    } else if ('atsId' in action) {
      deviceId = action.atsId;
    }

    // Normalize action type for rule matching
    let actionType = action.type;
    // Handle aliases
    if (actionType === 'BREAKER_RACK_IN') actionType = 'RACK_IN' as any;
    if (actionType === 'BREAKER_RACK_OUT') actionType = 'RACK_OUT' as any;
    if (actionType === 'BREAKER_CLOSE' || actionType === 'SWITCH_CLOSE') actionType = 'CLOSE' as any;
    if (actionType === 'BREAKER_OPEN' || actionType === 'SWITCH_OPEN') actionType = 'OPEN' as any;

    const context: RuleContext = {
      action: actionType,
      deviceId,
      state
    };

    // Add ATS-specific context
    if ('requestedSource' in action && action.requestedSource) {
      context.ats = {
        requestedSource: action.requestedSource
      };
    }

    return context;
  }

  private getDeviceId(action: Action): string {
    if ('breakerId' in action) return action.breakerId;
    if ('switchId' in action) return action.switchId;
    if ('atsId' in action) return action.atsId;
    return '';
  }

  /**
   * Build data object for JSON-Logic evaluation
   * Flattens the context into the format expected by rules
   */
  private buildLogicData(context: RuleContext): any {
    return {
      ctx: {
        action: context.action,
        deviceId: context.deviceId,
        ats: context.ats || {}
      },
      state: {
        breakers: context.state.breakers,
        switches: context.state.switches,
        ats: context.state.ats,
        nodes: context.state.nodes,
        sources: context.state.sources,
        gen: context.state.gen
      }
    };
  }

  /**
   * Check if a rule applies to the current action and device
   */
  private ruleApplies(rule: Rule, context: RuleContext): boolean {
    const { appliesTo } = rule;

    // Check if device matches
    const deviceMatch = appliesTo.deviceIds.includes(context.deviceId);
    if (!deviceMatch) return false;

    // Check if action matches (normalize action names)
    const actionMatch = appliesTo.actions.some(ruleAction => {
      // Direct match
      if (ruleAction === context.action) return true;

      // Handle aliases
      if (ruleAction === 'RACK_IN' && context.action === 'BREAKER_RACK_IN') return true;
      if (ruleAction === 'RACK_OUT' && context.action === 'BREAKER_RACK_OUT') return true;
      if (ruleAction === 'CLOSE' && (context.action === 'BREAKER_CLOSE' || context.action === 'SWITCH_CLOSE')) return true;
      if (ruleAction === 'OPEN' && (context.action === 'BREAKER_OPEN' || context.action === 'SWITCH_OPEN')) return true;

      return false;
    });

    return actionMatch;
  }

  /**
   * Evaluate a single rule
   */
  private evaluateRule(rule: Rule, logicData: any): boolean {
    try {
      // First check if the 'when' condition is met
      const whenResult = jsonLogic.apply(rule.when, logicData);
      if (!whenResult) {
        // Rule doesn't apply to this situation
        return false;
      }

      // Check if the deny condition is met
      const denyResult = jsonLogic.apply(rule.denyIf, logicData);
      return denyResult === true;
    } catch (error) {
      console.error(`Error evaluating rule ${rule.id}:`, error);
      return false;
    }
  }

  /**
   * Check dynamic LOTO rule for any breaker with tag_LOTO
   * This is a programmatic rule that applies to ALL breakers with LOTO capability
   */
  private checkDynamicLOTORule(context: RuleContext): RuleEvalResult | null {
    const { action, deviceId, state } = context;

    // Only applies to RACK_IN and CLOSE actions
    if (action !== 'RACK_IN' && action !== 'CLOSE' &&
      action !== 'BREAKER_RACK_IN' && action !== 'BREAKER_CLOSE') {
      return null;
    }

    // Check if device is a breaker with LOTO tag
    const breaker = state.breakers[deviceId];
    if (!breaker) return null;

    // Check if LOTO tag is on
    if (breaker.tag_LOTO === 'ON') {
      return {
        allowed: false,
        ruleId: `LOTO_DYNAMIC_BLOCK_${deviceId}`,
        severity: 'BLOCK',
        denyMessage: `[LOTO] 安全闭锁：${deviceId} 已挂牌"禁止合闸 线路有人工作"，请先移除挂牌后再操作。`
      };
    }

    return null;
  }

  private isBreakerPassable(state: GlobalState, breakerId: string): boolean {
    const b = state.breakers[breakerId];
    if (!b) return false;
    return b.contact === 'CLOSED' && b.pos === 'CONNECTED';
  }

  private isSwitchPassable(state: GlobalState, switchId: string): boolean {
    const sw = state.switches[switchId];
    if (!sw) return false;
    return sw.contact === 'CLOSED';
  }

  private isLink12Passable(state: GlobalState): boolean {
    // LINK_12 is passable when both sides are passable: 1AA5 (breaker) + 2AA5 (rotary switch)
    return this.isBreakerPassable(state, '1AA5') && this.isSwitchPassable(state, '2AA5');
  }

  private isLink34Passable(state: GlobalState): boolean {
    // LINK_34 is passable when both tie breakers are passable: 3AA6 + 4AA6
    return this.isBreakerPassable(state, '3AA6') && this.isBreakerPassable(state, '4AA6');
  }

  private cloneStateForDryRun(state: GlobalState): GlobalState {
    return JSON.parse(JSON.stringify(state)) as GlobalState;
  }

  private stepRackInPos(pos: PositionState): PositionState {
    if (pos === 'DISCONNECTED') return 'TEST';
    if (pos === 'TEST') return 'CONNECTED';
    return 'CONNECTED';
  }

  private applyActionDryRun(state: GlobalState, action: Action): GlobalState {
    const next = this.cloneStateForDryRun(state);
    if ('breakerId' in action) {
      const breaker = next.breakers[action.breakerId];
      if (breaker) {
        if (action.type === 'BREAKER_CLOSE' || action.type === 'CLOSE') {
          breaker.contact = 'CLOSED';
        }
        if (action.type === 'BREAKER_RACK_IN' || action.type === 'RACK_IN') {
          breaker.pos = this.stepRackInPos(breaker.pos);
        }
      }
    }
    return next;
  }

  private sourceTypeToSourceNodeId(source: SourceType): string {
    switch (source) {
      case SourceType.T1: return 'SRC_T1';
      case SourceType.T2: return 'SRC_T2';
      case SourceType.T3: return 'SRC_T3';
      case SourceType.T4: return 'SRC_T4';
      case SourceType.GEN: return 'GEN_BUS';
      default: return 'NONE';
    }
  }

  /**
   * G1+/G2+ (enhanced no-parallel) - Dry-run the action and block if it creates multi-source reachability.
   */
  private checkDynamicNoParallelEnhanced(action: Action, state: GlobalState): RuleEvalResult | null {
    if (!this.powerFlowSolver) return null;

    // Only applies to breaker actions for specific incoming breakers.
    if (!('breakerId' in action)) return null;
    const breakerId = action.breakerId;

    const isEnableAction =
      action.type === 'BREAKER_CLOSE' || action.type === 'CLOSE' ||
      action.type === 'BREAKER_RACK_IN' || action.type === 'RACK_IN';
    if (!isEnableAction) return null;

    const isT12Incoming = breakerId === '1AA0' || breakerId === '2AA0';
    const isT34Incoming = breakerId === '3AA0' || breakerId === '4AA0';
    if (!isT12Incoming && !isT34Incoming) return null;

    // Only enforce when the corresponding tie link is already passable (already tied).
    if (isT12Incoming && !this.isLink12Passable(state)) return null;
    if (isT34Incoming && !this.isLink34Passable(state)) return null;

    const dryState = this.applyActionDryRun(state, action);
    const result = this.powerFlowSolver.solve(dryState);

    const hasT12Conflict = result.conflicts.some(c => c.sources.includes(SourceType.T1) && c.sources.includes(SourceType.T2));
    const hasT34Conflict = result.conflicts.some(c => c.sources.includes(SourceType.T3) && c.sources.includes(SourceType.T4));

    if (isT12Incoming && hasT12Conflict) {
      console.log(`[PF][CONFLICT] domain=LINK_12 sources=${JSON.stringify(['SRC_T1', 'SRC_T2'])} buses=${JSON.stringify(['BUS1', 'BUS2'])}`);
      return {
        allowed: false,
        ruleId: 'G1+',
        severity: 'BLOCK',
        denyMessage: `[G1+] 禁止并列：LINK_12 已打通时，投入 ${breakerId} 将导致 BUS1/BUS2 同域双源可达（并列/倒送风险）。`
      };
    }

    if (isT34Incoming && hasT34Conflict) {
      console.log(`[PF][CONFLICT] domain=LINK_34 sources=${JSON.stringify(['SRC_T3', 'SRC_T4'])} buses=${JSON.stringify(['BUS3', 'BUS4'])}`);
      return {
        allowed: false,
        ruleId: 'G2+',
        severity: 'BLOCK',
        denyMessage: `[G2+] 禁止并列：LINK_34 已打通时，投入 ${breakerId} 将导致 BUS3/BUS4 同域双源可达（并列/倒送风险）。`
      };
    }

    return null;
  }

  /**
   * Evaluate all applicable rules for an action
   * Returns the first blocking rule if any, or allows the action
   */
  evaluate(action: Action, state: GlobalState): RuleEvalResult {
    const context = this.buildContext(action, state);
    const logicData = this.buildLogicData(context);

    // First check dynamic LOTO rule (applies to all breakers with LOTO capability)
    const lotoResult = this.checkDynamicLOTORule(context);
    if (lotoResult) {
      return lotoResult;
    }

    // Enhanced no-parallel rules (G1+/G2+) based on dry-run + PowerFlowSolver conflict detection
    const noParallelPlus = this.checkDynamicNoParallelEnhanced(action, state);
    if (noParallelPlus) {
      return noParallelPlus;
    }

    // Find all applicable JSON-Logic rules
    const applicableRules = this.rules.filter(rule => this.ruleApplies(rule, context));

    // Evaluate each rule
    for (const rule of applicableRules) {
      const shouldDeny = this.evaluateRule(rule, logicData);

      if (shouldDeny) {
        return {
          allowed: false,
          ruleId: rule.id,
          severity: rule.severity,
          denyMessage: rule.denyMessage
        };
      }
    }

    // No rules denied the action
    return {
      allowed: true
    };
  }

  /**
   * Get all rules that would block an action (for preview/validation)
   */
  getBlockingRules(action: Action, state: GlobalState): Rule[] {
    const context = this.buildContext(action, state);
    const logicData = this.buildLogicData(context);

    return this.rules.filter(rule => {
      if (!this.ruleApplies(rule, context)) return false;
      return this.evaluateRule(rule, logicData);
    });
  }

  /**
   * Create a rule violation record
   * @param result The rule evaluation result
   * @param action The attempted action
   * @param attemptBlocked Whether the attempt was blocked (true) or allowed through (false for WARNING severity)
   */
  createViolation(result: RuleEvalResult, action: Action, attemptBlocked: boolean = true): RuleViolation | undefined {
    if (result.allowed) return undefined;

    return {
      timestamp: Date.now(),
      ruleId: result.ruleId!,
      severity: result.severity!,
      message: result.denyMessage!,
      attemptedAction: action,
      attemptBlocked
    };
  }

  /**
   * Get all rules
   */
  getRules(): Rule[] {
    return [...this.rules];
  }

  /**
   * Get rule by ID
   */
  getRule(ruleId: string): Rule | undefined {
    return this.rules.find(r => r.id === ruleId);
  }
}

export default RuleEngine;
