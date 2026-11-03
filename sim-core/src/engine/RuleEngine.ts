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
  /**
   * JSON-Logic 运算符白名单。配置中出现白名单之外的运算符视为配置错误，
   * 在构造时拒绝（fail-closed），而不是留到运行时静默放行。
   */
  private static readonly KNOWN_OPERATORS = new Set([
    'var', 'missing', 'missing_some', 'if', '?:',
    '==', '===', '!=', '!==', '!', 'not', '!!',
    'or', 'and', '>', '>=', '<', '<=',
    'max', 'min', '+', '-', '*', '/', '%',
    'in', 'cat', 'substr'
  ]);

  private static readonly VAR_ROOTS = new Set(['ctx', 'state']);

  private rules: Rule[];
  private powerFlowSolver?: PowerFlowSolver;
  /** keyId → 联锁强度（block=无钥匙拒绝合闸；warn=仅告警） */
  private keyEnforcement: Map<string, 'block' | 'warn'> = new Map();

  constructor(rulesConfig: RulesConfig, options?: { topology?: TopologyConfig }) {
    this.rules = rulesConfig.rules;
    // 加载时校验：结构、运算符、变量路径、设备引用。任何问题都在装配阶段报错。
    for (const rule of this.rules) {
      this.validateRule(rule, options?.topology);
    }
    if (options?.topology) {
      this.powerFlowSolver = new PowerFlowSolver(options.topology);
      this.keyEnforcement = new Map(
        (options.topology.keys ?? []).map(k => [k.keyId, k.enforcement ?? 'warn'])
      );
    }
  }

  /**
   * 校验单条规则的结构与表达式
   */
  private validateRule(rule: Rule, topology?: TopologyConfig): void {
    const problems: string[] = [];
    if (!rule || typeof rule !== 'object') {
      throw new Error(`规则配置无效: 期望对象，实际 ${typeof rule}`);
    }
    if (!rule.id) problems.push('缺少 id');
    if (!rule.appliesTo?.deviceIds?.length) problems.push('appliesTo.deviceIds 为空');
    if (!rule.appliesTo?.actions?.length) problems.push('appliesTo.actions 为空');
    if (rule.when === undefined || rule.when === null) problems.push('缺少 when');
    if (rule.denyIf === undefined || rule.denyIf === null) problems.push('缺少 denyIf');
    if (!rule.severity) problems.push('缺少 severity');
    if (!rule.denyMessage) problems.push('缺少 denyMessage');
    this.validateLogicExpr(rule.when, 'when', rule.id || '(无id)', problems, topology);
    this.validateLogicExpr(rule.denyIf, 'denyIf', rule.id || '(无id)', problems, topology);
    if (problems.length > 0) {
      throw new Error(`规则 ${rule.id || '(无id)'} 配置无效: ${problems.join('; ')}`);
    }
  }

  /**
   * 递归校验 JSON-Logic 表达式：单运算符键、运算符在白名单内、var 路径合法
   */
  private validateLogicExpr(
    expr: any,
    path: string,
    ruleId: string,
    problems: string[],
    topology?: TopologyConfig
  ): void {
    if (expr === null || expr === undefined) return;
    if (Array.isArray(expr)) {
      expr.forEach((item, i) => this.validateLogicExpr(item, `${path}[${i}]`, ruleId, problems, topology));
      return;
    }
    if (typeof expr !== 'object') return; // 字面量

    const keys = Object.keys(expr);
    if (keys.length !== 1) {
      problems.push(`${path}: JSON-Logic 操作对象必须恰好含一个运算符键，实际 ${keys.length} 个`);
      return;
    }
    const op = keys[0];
    if (!RuleEngine.KNOWN_OPERATORS.has(op)) {
      problems.push(`${path}: 未知运算符 "${op}"`);
      return;
    }
    if (op === 'var') {
      this.validateVarPath(expr[op], `${path}.var`, ruleId, problems, topology);
      return;
    }
    this.validateLogicExpr(expr[op], `${path}.${op}`, ruleId, problems, topology);
  }

  /**
   * 校验 var 路径：根必须在 ctx/state 内；提供拓扑时校验设备/节点引用存在
   */
  private validateVarPath(
    arg: any,
    path: string,
    ruleId: string,
    problems: string[],
    topology?: TopologyConfig
  ): void {
    const parts = Array.isArray(arg) ? arg : [arg];
    const varPath = parts[0];
    if (typeof varPath !== 'string' || varPath.length === 0) {
      problems.push(`${path}: var 路径必须是字符串`);
      return;
    }
    if (varPath === 'ctx' || varPath === 'state') return;
    const segments = varPath.split('.');
    if (!RuleEngine.VAR_ROOTS.has(segments[0])) {
      problems.push(`${path}: var 根 "${segments[0]}" 不在 ctx/state 内`);
      return;
    }
    if (!topology) return; // 无拓扑引用时不做设备存在性校验

    // state.breakers.<id> / state.switches.<id> / state.ats.<id> / state.nodes.<id>
    const collection = segments[0] === 'state' ? segments[1] : undefined;
    const knownIds =
      collection === 'breakers' || collection === 'switches' || collection === 'ats'
        ? new Set(topology.devices.map(d => d.id))
        : collection === 'nodes'
          ? new Set(topology.nodes.map(n => n.id))
          : undefined;
    if (knownIds && segments[2] && !knownIds.has(segments[2])) {
      problems.push(`${path}: 引用了不存在的${collection === 'nodes' ? '节点' : '设备'} "${segments[2]}"`);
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
   * 求值异常向上抛出，由 evaluate() 统一转换为配置错误（fail-closed）。
   * 这里不再捕获异常返回 false——那会把"规则计算失败"伪装成"条件不成立"。
   */
  private evaluateRule(rule: Rule, logicData: any): boolean {
    // First check if the 'when' condition is met
    const whenResult = jsonLogic.apply(rule.when, logicData);
    if (!whenResult) {
      // Rule doesn't apply to this situation
      return false;
    }

    // Check if the deny condition is met
    const denyResult = jsonLogic.apply(rule.denyIf, logicData);
    return denyResult === true;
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
        category: 'interlock',
        denyMessage: `[LOTO] 安全闭锁：${deviceId} 已挂牌"禁止合闸 线路有人工作"，请先移除挂牌后再操作。`
      };
    }

    return null;
  }

  private cloneStateForDryRun(state: GlobalState): GlobalState {
    return JSON.parse(JSON.stringify(state)) as GlobalState;
  }

  private stepRackInPos(pos: PositionState): PositionState {
    if (pos === 'DISCONNECTED') return 'TEST';
    if (pos === 'TEST') return 'CONNECTED';
    return 'CONNECTED';
  }

  /**
   * 干跑：只模拟"接通类"动作对可达性的影响，不校验前置条件。
   * 覆盖断路器合闸/摇入、旋转开关合闸、ATS 输出闭合。
   */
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
    } else if ('switchId' in action) {
      const sw = next.switches[action.switchId];
      if (sw && (action.type === 'SWITCH_CLOSE' || action.type === 'CLOSE')) {
        sw.contact = 'CLOSED';
      }
    } else if ('atsId' in action && action.type === 'ATS_CLOSE_OUTPUT') {
      const ats = next.ats[action.atsId];
      if (ats) {
        ats.contacts.OUTPUT_ISOLATOR = 'CLOSED';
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
   * 动态钥匙联锁规则（稳定 ID：KEY_INTERLOCK）：
   * enforcement=block 的钥匙，其关联设备合闸时钥匙必须已插入该设备。
   * 作为规则而非设备模型拒绝，保证违规记录、扣分与预览口径一致。
   * warn 档钥匙不在此拦截（由 DeviceModelManager 输出告警日志）。
   */
  private checkDynamicKeyInterlock(context: RuleContext): RuleEvalResult | null {
    const { action, deviceId, state } = context;

    if (action !== 'CLOSE' && action !== 'BREAKER_CLOSE') return null;
    const breaker = state.breakers[deviceId];
    if (!breaker) return null;

    for (const [keyId, keyState] of Object.entries(state.keys)) {
      if (!keyState.linkedDevices.includes(deviceId)) continue;
      if (keyState.location === deviceId || breaker.keySlot === keyId) continue;
      if (this.keyEnforcement.get(keyId) !== 'block') continue;

      return {
        allowed: false,
        ruleId: 'KEY_INTERLOCK',
        severity: 'BLOCK',
        category: 'interlock',
        denyMessage: `[KEY_INTERLOCK] 安全闭锁：断路器 ${deviceId} 合闸需要钥匙 ${keyId}（钥匙当前位置: ${keyState.location}）。请先按联锁路径转移钥匙。`
      };
    }
    return null;
  }

  /**
   * 通用多源冲突闸门（替代原 G1+/G2+）：
   * 对任何"可能接通供电路径"的操作（断路器合闸/摇入、旋转开关合闸、ATS 输出闭合）
   * 干跑候选状态并求解；候选状态中任一节点出现多电源可达即拒绝。
   * 覆盖进线→联络、联络→进线、ATS 常用/应急反送等全部顺序与组合，
   * 不再枚举特定设备对（T3+GEN 等组合由此统一捕获）。
   * 市电恢复等外部事实走 SOURCE_CHANGE，不属于本闸门管辖。
   */
  private checkMultiSourceConflict(action: Action, state: GlobalState): RuleEvalResult | null {
    if (!this.powerFlowSolver) return null;

    const isEnableAction =
      action.type === 'BREAKER_CLOSE' || action.type === 'CLOSE' ||
      action.type === 'BREAKER_RACK_IN' || action.type === 'RACK_IN' ||
      action.type === 'SWITCH_CLOSE' ||
      action.type === 'ATS_CLOSE_OUTPUT';
    if (!isEnableAction) return null;

    if (!('breakerId' in action) && !('switchId' in action) && !('atsId' in action)) return null;

    const deviceId = this.getDeviceId(action);
    const dryState = this.applyActionDryRun(state, action);
    const result = this.powerFlowSolver.solve(dryState);
    const conflict = result.conflicts.find(c => c.sources.length > 1);
    if (!conflict) return null;

    const ruleId = this.mapConflictRuleId(conflict.sources);
    const sources = [...conflict.sources].join(' + ');
    console.log(`[PF][CONFLICT] rule=${ruleId} device=${deviceId} node=${conflict.nodeId} sources=${sources}`);

    return {
      allowed: false,
      ruleId,
      severity: 'BLOCK',
      category: 'interlock',
      denyMessage: `[${ruleId}] 禁止并列/反送：操作 ${deviceId} 将导致 ${conflict.nodeId} 同时可达多个电源（${sources}）。请先断开并隔离另一电源路径。`
    };
  }

  /**
   * 按冲突源组合映射稳定规则 ID，便于审计与评分配置；
   * 非经典组合（如 T3+GEN ATS 反送）统一归入 G_MULTI_SOURCE。
   */
  private mapConflictRuleId(sources: SourceType[]): string {
    const set = new Set(sources);
    if (set.size === 2 && set.has(SourceType.T1) && set.has(SourceType.T2)) {
      return 'G1_NO_PARALLEL_T12';
    }
    if (set.size === 2 && set.has(SourceType.T3) && set.has(SourceType.T4)) {
      return 'G2_NO_PARALLEL_T34';
    }
    return 'G_MULTI_SOURCE';
  }

  /**
   * Evaluate all applicable rules for an action
   * Returns the first blocking rule if any, or allows the action
   * 规则求值异常时返回 configError 结果（fail-closed），绝不因配置损坏而放行操作。
   */
  evaluate(action: Action, state: GlobalState): RuleEvalResult {
    const context = this.buildContext(action, state);
    const logicData = this.buildLogicData(context);

    // First check dynamic LOTO rule (applies to all breakers with LOTO capability)
    const lotoResult = this.checkDynamicLOTORule(context);
    if (lotoResult) {
      return lotoResult;
    }

    // Dynamic key interlock (enforcement=block 的钥匙)
    const keyResult = this.checkDynamicKeyInterlock(context);
    if (keyResult) {
      return keyResult;
    }

    // Generic multi-source conflict gate (dry-run + PowerFlowSolver), covers all enable-path actions
    const multiSource = this.checkMultiSourceConflict(action, state);
    if (multiSource) {
      return multiSource;
    }

    // Find all applicable JSON-Logic rules
    const applicableRules = this.rules.filter(rule => this.ruleApplies(rule, context));

    // Evaluate each rule
    for (const rule of applicableRules) {
      let shouldDeny: boolean;
      try {
        shouldDeny = this.evaluateRule(rule, logicData);
      } catch (error: any) {
        console.error(`[RuleEngine] 规则 ${rule.id} 求值失败（fail-closed）:`, error?.message || error);
        return {
          allowed: false,
          configError: true,
          ruleId: 'RULE_CONFIG_ERROR',
          severity: 'BLOCK',
          category: 'system',
          denyMessage: `[规则配置错误] 规则 ${rule.id} 求值失败：${error?.message || error}。操作已被拒绝（安全侧失效），请检查规则配置。`
        };
      }

      if (shouldDeny) {
        return {
          allowed: false,
          ruleId: rule.id,
          severity: rule.severity,
          category: rule.category ?? 'interlock',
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
