/**
 * SimBridge - 仿真引擎桥接器
 * 使用真实 sim-core 引擎，消除重复逻辑
 *
 * 版本 2.0 - 集成 sim-core BrowserSimulation
 */

// Import from sim-core browser entry
import { BrowserSimulation } from 'lv-switchgear-sim-core';

import type {
    GlobalState,
    Action,
    TopologyConfig,
    RulesConfig,
    Scenario,
} from 'lv-switchgear-sim-core';

// 前端 ActionResult 接口（与 sim-core 略有不同）
interface FrontendActionResult {
    success: boolean;
    blocked?: boolean;
    message?: string;
    ruleId?: string;
}

type StateListener = (state: GlobalState) => void;

// ============ 配置加载器 ============

const loadTopology = async (): Promise<TopologyConfig> => {
    const response = await fetch('/data/topology.v2.json');
    return response.json();
};

const loadRules = async (): Promise<RulesConfig> => {
    const response = await fetch('/data/rules.v2.json');
    return response.json();
};

const loadScenario = async (scenarioId: string): Promise<Scenario> => {
    const scenarioFiles: Record<string, string> = {
        S1_T1_MAINT_TO_T2: '/data/scenario_S1_T1_to_T2.json',
        S2_T4_MAINT_TO_T3: '/data/scenario_S2_T4_to_T3.json',
        S3_ATS_BACKFEED_BUS3: '/data/scenario_S3_ATS_backfeed_BUS3.json',
        S4_UTILITY1_LOSS: '/data/scenario_S4_Utility1_Loss.json',
        S5_UTILITY2_LOSS: '/data/scenario_S5_Utility2_Loss.json',
    };
    const file = scenarioFiles[scenarioId];
    if (!file) throw new Error(`Unknown scenario: ${scenarioId}`);

    const response = await fetch(file);
    return response.json();
};

// ============ Action 转换器 ============
// 将前端 Action 格式转换为 sim-core Action 格式

function convertAction(action: { type: string; deviceId: string; payload?: Record<string, unknown> }): Action {
    const { type, deviceId, payload } = action;

    // 断路器操作（RESET_TRIP 为脱扣复位，reducer 侧 case 'RESET_TRIP'）
    if (['OPEN', 'CLOSE', 'RACK_IN', 'RACK_OUT', 'RESET_TRIP'].includes(type)) {
        return { type: type as any, breakerId: deviceId } as Action;
    }

    // CHARGE 需要映射到 BREAKER_CHARGE
    if (type === 'CHARGE') {
        return { type: 'BREAKER_CHARGE', breakerId: deviceId } as Action;
    }

    // LOTO 操作
    if (type === 'LOTO_TAG_ON') {
        return { type: 'LOTO_ATTACH', breakerId: deviceId } as Action;
    }
    if (type === 'LOTO_TAG_OFF') {
        return { type: 'LOTO_REMOVE', breakerId: deviceId } as Action;
    }

    // 开关操作
    if (type === 'SWITCH_ON') {
        return { type: 'SWITCH_CLOSE', switchId: deviceId } as Action;
    }
    if (type === 'SWITCH_OFF') {
        return { type: 'SWITCH_OPEN', switchId: deviceId } as Action;
    }

    // ATS 操作
    if (type === 'ATS_SET_SOURCE') {
        return {
            type: 'ATS_SET_SOURCE',
            atsId: deviceId,
            requestedSource: payload?.source as any
        } as Action;
    }
    if (type === 'ATS_CLOSE_OUTPUT') {
        return { type: 'ATS_CLOSE_OUTPUT', atsId: deviceId } as Action;
    }
    if (type === 'ATS_OPEN_OUTPUT') {
        return { type: 'ATS_OPEN_OUTPUT', atsId: deviceId } as Action;
    }

    // 钥匙操作
    if (type === 'KEY_INSERT' || type === 'KEY_REMOVE') {
        return {
            type: type as any,
            keyId: payload?.keyId as string,
            deviceId
        } as Action;
    }

    // 默认：原样返回
    return { type, deviceId } as any;
}

// ============ SimBridge 类 ============

/**
 * convertAction 能映射的操作类型集合。之外的类型直接拒绝，
 * 不允许落入"原样透传 → reducer 返回原状态 → 上层视为成功"的虚假成功路径。
 */
const CONVERTIBLE_ACTION_TYPES: ReadonlySet<string> = new Set([
    'OPEN', 'CLOSE', 'RACK_IN', 'RACK_OUT', 'RESET_TRIP', 'CHARGE',
    'LOTO_TAG_ON', 'LOTO_TAG_OFF',
    'SWITCH_ON', 'SWITCH_OFF',
    'ATS_SET_SOURCE', 'ATS_CLOSE_OUTPUT', 'ATS_OPEN_OUTPUT',
    'KEY_INSERT', 'KEY_REMOVE',
]);

export class SimBridge {
    private simulation: BrowserSimulation | null = null;
    private topology: TopologyConfig | null = null;
    private rules: RulesConfig | null = null;
    private listeners: Set<StateListener> = new Set();

    /**
     * 初始化仿真器
     */
    async initialize(): Promise<void> {
        // 加载配置
        this.topology = await loadTopology();
        this.rules = await loadRules();

        // 创建真实仿真引擎
        this.simulation = new BrowserSimulation({
            topology: this.topology,
            rules: this.rules
        });

        this.notifyListeners();
    }

    /**
     * 获取当前状态
     */
    getState(): GlobalState {
        if (!this.simulation) {
            // 返回空状态
            return {
                nodes: {},
                breakers: {},
                switches: {},
                ats: {},
                keys: {},
                sources: { utilityA_ok: true, utilityB_ok: true, gen: { running: false, ready: false } },
                gen: { running: false, ready: false },
                timestamp: 0
            };
        }
        return this.simulation.getState();
    }

    /**
     * 获取拓扑配置
     */
    getTopology(): TopologyConfig | null {
        return this.topology;
    }

    /**
     * 派发动作 (使用真实 sim-core 规则引擎)
     */
    dispatch(action: { type: string; deviceId: string; payload?: Record<string, unknown> }): FrontendActionResult {
        if (!this.simulation) {
            return { success: false, blocked: true, message: '仿真引擎未初始化' };
        }

        // 未映射的操作类型直接报错，杜绝未知动作返回成功
        if (!CONVERTIBLE_ACTION_TYPES.has(action.type)) {
            return { success: false, blocked: false, message: `未知操作类型: ${action.type}` };
        }

        // 转换 Action 格式
        const simCoreAction = convertAction(action);

        // 使用真实引擎执行
        const result = this.simulation.executeAction(simCoreAction);

        // 通知监听器
        if (result.success) {
            this.notifyListeners();
        }

        return {
            success: result.success,
            blocked: !result.allowed,
            message: result.error,
            ruleId: result.ruleViolation?.ruleId
        };
    }

    /**
     * 加载场景并初始化状态
     */
    async loadScenario(scenarioId: string): Promise<Scenario> {
        const scenario = await loadScenario(scenarioId);

        if (this.simulation) {
            // 应用场景初始状态
            const partialState: Partial<GlobalState> = {};

            if (scenario.initState.breakers) {
                partialState.breakers = {};
                for (const [id, state] of Object.entries(scenario.initState.breakers)) {
                    const current = this.simulation.getState().breakers[id];
                    partialState.breakers[id] = { ...current, ...state };
                }
            }

            if (scenario.initState.ats) {
                partialState.ats = {};
                for (const [id, state] of Object.entries(scenario.initState.ats)) {
                    const current = this.simulation.getState().ats[id];
                    partialState.ats[id] = { ...current, ...state };
                }
            }

            if (scenario.initState.sources) {
                const current = this.simulation.getState();
                partialState.sources = { ...current.sources, ...scenario.initState.sources };
            }

            this.simulation.applyPartialState(partialState);
            this.notifyListeners();
        }

        return scenario;
    }

    /**
     * 订阅状态变化
     */
    subscribe(listener: StateListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * 通知所有监听器
     */
    private notifyListeners(): void {
        const state = this.getState();
        this.listeners.forEach((l) => l(state));
    }

    /**
     * 获取可用场景列表
     */
    getAvailableScenarios(): { id: string; name: string; difficulty: number }[] {
        return [
            { id: 'S1_T1_MAINT_TO_T2', name: 'T1 检修 → T2 转供', difficulty: 2 },
            { id: 'S2_T4_MAINT_TO_T3', name: 'T4 检修 → T3 转供', difficulty: 3 },
            { id: 'S3_ATS_BACKFEED_BUS3', name: '双路失电 → 油机 ATS 反送', difficulty: 5 },
            { id: 'S4_UTILITY1_LOSS', name: '市电I停电处理', difficulty: 3 },
            { id: 'S5_UTILITY2_LOSS', name: '市电II停电处理', difficulty: 3 },
        ];
    }

    /**
     * 模拟市电失压事件
     */
    simulateUtilityLoss(utility: 'A' | 'B' | 'BOTH'): void {
        if (!this.simulation) return;

        const sourceChange: Action = {
            type: 'SOURCE_CHANGE',
            payload: {
                utilityA_ok: utility === 'A' || utility === 'BOTH' ? false : undefined,
                utilityB_ok: utility === 'B' || utility === 'BOTH' ? false : undefined
            }
        } as any;

        this.simulation.executeAction(sourceChange);
        this.notifyListeners();
    }

    /**
     * 模拟油机启动
     */
    simulateGeneratorStart(): void {
        if (!this.simulation) return;

        const genStart: Action = {
            type: 'SOURCE_CHANGE',
            payload: { gen: { running: true, ready: false } }
        } as any;
        this.simulation.executeAction(genStart);

        setTimeout(() => {
            const genReady: Action = {
                type: 'SOURCE_CHANGE',
                payload: { gen: { running: true, ready: true } }
            } as any;
            this.simulation?.executeAction(genReady);
            this.notifyListeners();
        }, 1000);
    }

    /**
     * 模拟市电恢复事件
     */
    simulateUtilityRestore(utility: 'A' | 'B' | 'BOTH'): void {
        if (!this.simulation) return;

        const sourceChange: Action = {
            type: 'SOURCE_CHANGE',
            payload: {
                utilityA_ok: utility === 'A' || utility === 'BOTH' ? true : undefined,
                utilityB_ok: utility === 'B' || utility === 'BOTH' ? true : undefined
            }
        } as any;

        this.simulation.executeAction(sourceChange);
        this.notifyListeners();
    }

    /**
     * 获取规则引擎 (用于高级功能)
     */
    getRuleEngine() {
        return this.simulation?.getRuleEngine() || null;
    }

    /**
     * 预检查操作是否被规则允许 (不执行)
     * 用于 UI 按钮的禁用状态预判断
     */
    checkActionAllowed(action: { type: string; deviceId: string; payload?: Record<string, unknown> }): {
        allowed: boolean;
        ruleId?: string;
        message?: string;
    } {
        if (!this.simulation) {
            return { allowed: false, message: '仿真引擎未初始化' };
        }

        const simCoreAction = convertAction(action);
        return this.simulation.checkRules(simCoreAction);
    }

    /**
     * 获取当前仿真实例 (用于高级功能)
     */
    getSimulation() {
        return this.simulation;
    }
}

// ============ 单例导出 ============
let bridgeInstance: SimBridge | null = null;

export const getSimBridge = (): SimBridge => {
    if (!bridgeInstance) {
        bridgeInstance = new SimBridge();
    }
    return bridgeInstance;
};

export const initSimBridge = async (): Promise<SimBridge> => {
    const bridge = getSimBridge();
    await bridge.initialize();
    return bridge;
};
