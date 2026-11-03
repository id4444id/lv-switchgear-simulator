/**
 * Browser-compatible entry point for sim-core
 * Does NOT use Node.js fs module - configurations must be passed directly
 */

// Export types (browser-safe)
export * from './types';

// Export state management (browser-safe)
export { StateStore } from './state/StateStore';
export { reduce } from './state/reducers';

// Export engine components (browser-safe)
export { RuleEngine } from './engine/RuleEngine';
export { PowerFlowSolver } from './engine/PowerFlowSolver';
export { ScenarioRunner } from './engine/ScenarioRunner';
export { LoadManager } from './engine/LoadManager';

// Export device models (browser-safe)
export { DeviceModelManager } from './models/DeviceModelManager';
export { ACB_DRAWOUT } from './models/ACB_DRAWOUT';
export { ACB_DRAWOUT_WITH_LOTO } from './models/ACB_DRAWOUT_WITH_LOTO';
export { SWITCH_FIXED_ROTARY } from './models/SWITCH_FIXED_ROTARY';
export { ATS_ASCO_BYPASS } from './models/ATS_ASCO_BYPASS';
export { KeyInterlockManager } from './models/KeyInterlock';

import { StateStore } from './state/StateStore';

/** 状态指纹（忽略 timestamp）：用于无变化检测 */
function stateFingerprint(s: GlobalState): string {
    const c = JSON.parse(JSON.stringify(s)) as GlobalState;
    c.timestamp = 0;
    return JSON.stringify(c);
}
import { reduce, isKnownActionType } from './state/reducers';
import { RuleEngine } from './engine/RuleEngine';
import { PowerFlowSolver } from './engine/PowerFlowSolver';
import { ScenarioRunner } from './engine/ScenarioRunner';
import { DeviceModelManager } from './models/DeviceModelManager';
import {
    TopologyConfig,
    RulesConfig,
    Scenario,
    GlobalState,
    Action,
    ActionResult
} from './types';

/**
 * Browser-compatible simulation interface
 * Configurations must be pre-loaded and passed in
 */
export interface BrowserSimulationConfig {
    topology: TopologyConfig;
    rules: RulesConfig;
}

export class BrowserSimulation {
    private topology: TopologyConfig;
    private rules: RulesConfig;
    private stateStore: StateStore;
    private ruleEngine: RuleEngine;
    private powerFlowSolver: PowerFlowSolver;
    private deviceModelManager: DeviceModelManager;

    constructor(config: BrowserSimulationConfig) {
        this.topology = config.topology;
        this.rules = config.rules;

        // Initialize components
        this.stateStore = new StateStore();
        this.stateStore.initFromTopology(this.topology);

        this.ruleEngine = new RuleEngine(this.rules, { topology: this.topology });
        this.powerFlowSolver = new PowerFlowSolver(this.topology);

        this.deviceModelManager = new DeviceModelManager();
        this.deviceModelManager.initFromTopology(this.topology);
        // 接线钥匙联锁配置：没有这一步，KEY_INSERT/KEY_REMOVE 会对已配置钥匙报"未知钥匙"
        if (this.topology.keys?.length) {
            this.deviceModelManager.initKeyInterlocks(this.topology.keys);
        }

        // Calculate initial power flow
        this.recalculatePowerFlow();
    }

    /**
     * Get current state
     */
    getState(): GlobalState {
        return this.stateStore.getState();
    }

    /**
     * Set state (for applying scenario initial state)
     */
    setState(state: GlobalState): void {
        this.stateStore.setState(state);
        this.recalculatePowerFlow();
    }

    /**
     * Reset to topology defaults and apply a scenario initial state.
     * 场景初始化的唯一入口：先回到拓扑默认，再叠加 initState，
     * 保证重复加载/重置场景得到确定的初态（不残留上一次的改动）。
     */
    resetWithScenario(initState?: Scenario['initState']): void {
        this.stateStore.initFromTopology(this.topology);
        if (initState) {
            this.stateStore.applyScenarioState(initState);
        }
        this.recalculatePowerFlow();
    }

    /**
     * Apply partial state updates
     */
    applyPartialState(partial: Partial<GlobalState>): void {
        const current = this.stateStore.getState();
        const merged: GlobalState = {
            ...current,
            nodes: { ...current.nodes, ...partial.nodes },
            breakers: { ...current.breakers, ...partial.breakers },
            switches: { ...current.switches, ...partial.switches },
            ats: { ...current.ats, ...partial.ats },
            keys: { ...current.keys, ...partial.keys },
            sources: { ...current.sources, ...partial.sources },
            gen: { ...current.gen, ...partial.gen },
            timestamp: Date.now()
        };
        this.stateStore.setState(merged);
        this.recalculatePowerFlow();
    }

    /**
     * Execute an action with validation
     */
    executeAction(action: Action): ActionResult {
        const currentState = this.stateStore.getState();

        // Step 0: 动作类型白名单。未知动作必须报错，不允许"原状态返回=成功"
        if (!isKnownActionType(action.type)) {
            return {
                success: false,
                allowed: false,
                error: `未知操作类型: ${action.type}`
            };
        }

        // Step 1: Device model validation
        const deviceCheck = this.deviceModelManager.validateAction(action, currentState);
        if (!deviceCheck.canDo) {
            return {
                success: false,
                allowed: false,
                error: deviceCheck.reason
            };
        }

        // Step 2: Rule engine validation（求值异常已由引擎转为 configError：allowed=false）
        const ruleResult = this.ruleEngine.evaluate(action, currentState);
        if (!ruleResult.allowed) {
            return {
                success: false,
                allowed: false,
                error: ruleResult.denyMessage,
                ruleViolation: this.ruleEngine.createViolation(ruleResult, action, true)
            };
        }

        // Step 3: 先在候选状态上完成迁移与潮流求解，全部成功后一次性提交，
        // 保证"拒绝/异常的操作不改变状态"
        try {
            const newState = reduce(currentState, action);
            const solved = this.powerFlowSolver.updateStateWithPowerFlow(
                newState,
                this.powerFlowSolver.solve(newState)
            );

            // 无变化检测（忽略时间戳）：重复/无效操作仅标记，不算有效动作
            if (stateFingerprint(currentState) === stateFingerprint(solved)) {
                return { success: true, allowed: true, noChange: true };
            }

            this.stateStore.setState(solved);

            return {
                success: true,
                allowed: true,
                newState: this.stateStore.getState()
            };
        } catch (error: any) {
            return {
                success: false,
                allowed: false,
                error: error.message
            };
        }
    }

    /**
     * Check rules without executing
     */
    checkRules(action: Action): { allowed: boolean; ruleId?: string; message?: string } {
        const state = this.stateStore.getState();
        const result = this.ruleEngine.evaluate(action, state);
        return {
            allowed: result.allowed,
            ruleId: result.ruleId,
            message: result.denyMessage
        };
    }

    /**
     * Recalculate power flow
     */
    private recalculatePowerFlow(): void {
        const state = this.stateStore.getState();
        const result = this.powerFlowSolver.solve(state);
        const newState = this.powerFlowSolver.updateStateWithPowerFlow(state, result);
        this.stateStore.setState(newState);
    }

    /**
     * Get rule engine (for advanced use)
     */
    getRuleEngine(): RuleEngine {
        return this.ruleEngine;
    }

    /**
     * Get power flow solver (for advanced use)
     */
    getPowerFlowSolver(): PowerFlowSolver {
        return this.powerFlowSolver;
    }

    /**
     * Get topology
     */
    getTopology(): TopologyConfig {
        return this.topology;
    }

    /**
     * Create a scenario runner with pre-loaded scenario
     */
    createScenarioRunner(scenario: Scenario): ScenarioRunner {
        return new ScenarioRunner({
            topology: this.topology,
            rules: this.rules,
            scenario
        });
    }
}

export default BrowserSimulation;
