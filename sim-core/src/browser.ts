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
export { DeviceModelManager, resolveEffectiveDeviceProfile } from './models/DeviceModelManager';
export type { EffectiveDeviceProfile } from './models/DeviceModelManager';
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
import { ActionExecutor, electricalFingerprint, scheduleElectricRecharge } from './engine/ActionExecutor';
import { RealClock, SimulationClock } from './engine/SimulationClock';
import { ScenarioRunner } from './engine/ScenarioRunner';
import { DeviceModelManager } from './models/DeviceModelManager';
import {
    TopologyConfig,
    RulesConfig,
    Scenario,
    GlobalState,
    Action,
    ActionResult,
    DeviceProfilesConfig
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
    private readonly clock: SimulationClock;
    private readonly executor: ActionExecutor;

    constructor(config: BrowserSimulationConfig, options?: { clock?: SimulationClock; deviceProfiles?: DeviceProfilesConfig }) {
        this.topology = config.topology;
        this.rules = config.rules;

        // Initialize components
        this.stateStore = new StateStore();
        this.stateStore.initFromTopology(this.topology);
        this.stateStore.initCabinets();

        this.ruleEngine = new RuleEngine(this.rules, { topology: this.topology });
        this.powerFlowSolver = new PowerFlowSolver(this.topology);

        this.deviceModelManager = new DeviceModelManager();
        this.deviceModelManager.initFromTopology(this.topology);
        // 接线钥匙联锁配置：没有这一步，KEY_INSERT/KEY_REMOVE 会对已配置钥匙报"未知钥匙"
        if (this.topology.keys?.length) {
            this.deviceModelManager.initKeyInterlocks(this.topology.keys);
        }
        // 设备行为配置（I1-04）：显式映射优先，legacy 兜底
        const profiles = options?.deviceProfiles;
        if (profiles) {
            this.deviceModelManager.initFromProfiles(profiles, this.topology);
        } else if (typeof options !== 'undefined') {
            // 未显式提供时尝试由约定路径加载由 ConfigLoader 负责；此处仅注册能力回退
        }

        // 统一执行器（I2-05a）：动作管线唯一实现
        this.clock = options?.clock ?? new RealClock();
        this.executor = new ActionExecutor({
            deviceModelManager: this.deviceModelManager,
            ruleEngine: this.ruleEngine,
            powerFlowSolver: this.powerFlowSolver
        });

        // Calculate initial power flow
        this.recalculatePowerFlow();
    }

    /**
     * Get current state
     */
    getState(): GlobalState {
        return this.stateStore.getState();
    }

    /** Stable frozen view for display subscriptions; getState remains an editable copy. */
    getReadonlyState(): Readonly<GlobalState> { return this.stateStore.getReadonlyState(); }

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
        this.stateStore.initCabinets();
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
     * Execute an action with validation（I2-05a：管线唯一实现在 ActionExecutor）
     */
    executeAction(action: Action): ActionResult {
        const outcome = this.executor.execute(action, this.stateStore.getState());
        const result = outcome.result;

        if (outcome.kind === 'committed') {
            this.stateStore.setState(outcome.newState);
            result.stateVersion = this.stateStore.getVersion();
            // 合闸耗能后的电动再储能（I2-02b）
            if (action.type === 'BREAKER_CLOSE' || action.type === 'CLOSE') {
                if ('breakerId' in action) {
                    scheduleElectricRecharge(this.rechargeContext(), action.breakerId);
                }
            }
        }
        return result;
    }

    /**
     * 预检（I2-05c）：与提交同一管线，无副作用；
     * 预检成功后状态若变化，提交仍按最新状态重新判断。
     */
    checkAction(action: Action): ActionResult {
        return this.executor.check(action, this.stateStore.getState()).result;
    }

    /** 电动再储能上下文（I2-02b） */
    private rechargeContext() {
        return {
            clock: this.clock,
            getBreakerState: (id: string) => this.stateStore.getState().breakers[id],
            getFingerprint: () => electricalFingerprint(this.stateStore.getState()),
            commitSpringCharged: (id: string) => {
                const state = this.stateStore.getState();
                const breaker = state.breakers[id];
                if (!breaker || breaker.spring_energy === 'CHARGED') return;
                breaker.charged = true;
                breaker.spring_energy = 'CHARGED';
                this.stateStore.setState(state);
            },
            getProfile: (id: string) => this.deviceModelManager.getProfileForDevice(id),
            isControlPowerAvailable: (id: string) => this.deviceModelManager.hasControlPower(id)
        };
    }

    /** 停止全部延时任务（自由模式一般不需要，会话层用） */
    stop(): void {
        if (this.clock instanceof RealClock) this.clock.cancelAll();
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
    getPowerFlowView() { return this.powerFlowSolver.solve(this.stateStore.getState()); }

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

export { TrainingSession } from './engine/TrainingSession';
export { SessionClock, ManualClock } from './engine/SimulationClock';

export { CABINET_SPEC, getCabinetMechanismSpec, cabinetFor, initialCabinet, initialRacking, planCabinet } from './models/CabinetMechanism';
export type { CabinetMechanismSpec, CabinetState, CabinetOperation, CabinetControlAction, RackingState, RackingPhase } from './models/CabinetMechanism';

// Pure configuration boundaries only; never export ConfigLoader/fs here.
export { validateScenario, validateDeviceProfiles, validateConfigBundle, validateOperationEvidence, validateFivePreventionConfig } from './config/validate';
export type { ConfigBundleValidationInput, ProfileValidationContext } from './config/validate';
export { adaptConfigProvider, bundleProvider, canonicalJson, sha256, configDigest, fivePreventionForScenario, diagnosticsForScenario } from './config/ConfigProvider';
export type { ConfigBundle, ConfigProvider, LegacyConfigSource, DiagnosticConfig, DiagnosticCatalogConfig, DiagnosticEvidenceConfig, MeasurementPointsConfig } from './config/ConfigProvider';

export { ReplayEngine, replayInputFromSnapshot } from './engine/ReplayEngine';
export type { ReplayComparison, ReplayInput, ReplaySummary } from './engine/ReplayEngine';

export { CourseRunner, conditionSatisfied, validateCourseRunnerState } from './engine/CourseRunner';
export type { CourseRuntime } from './engine/CourseRunner';

export { validateLoadCatalog } from './config/loadCatalog';
export type { LoadCatalog } from './config/loadCatalog';

export { validateDiagnosticConfig } from './config/diagnosticValidation';

export { profilesForScenario } from './config/ConfigProvider';

export {requireTeachingMeasurements,requireCaseMaterials} from './config/ConfigProvider';

export {learnerDiagnosticJournal} from './engine/LearnerDiagnosticReport';

export {serviceMapForDiagnosticScenario} from './config/virtualServiceOverrides';

export {planExternalIndicatorRepair} from './engine/ExternalIndicatorRepair';

export * from './public/SupplyObservationProjection';
