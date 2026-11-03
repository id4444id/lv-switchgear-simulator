/**
 * SimBridge - 仿真引擎桥接器
 *
 * 运行时架构（v3）：
 * - 未加载场景：BrowserSimulation（自由操作模式）
 * - 已加载场景：ScenarioRunner（与 CLI 完全同一运行时——事件调度、目标判定、
 *   评分、钥匙联锁全部由内核 ScenarioRunner 承担，浏览器不再自行拼装状态）
 *
 * 入口边界（状态写入只有三条路）：
 * - 学员操作 → dispatch()（含类型/参数校验与稳定错误码）
 * - 场景初始化 → loadScenario()/resetScenario()（内核 resetWithScenario/initFromTopology，
 *   保证重复加载得到确定初态）
 * - 教员事件 → simulateUtilityLoss/simulateGeneratorStart/simulateUtilityRestore
 * 内部引擎实例不再对外暴露（getSimulation/getRuleEngine 已移除）。
 */

import { BrowserSimulation, ScenarioRunner } from 'lv-switchgear-sim-core';

import type {
    GlobalState,
    Action,
    TopologyConfig,
    RulesConfig,
    Scenario,
    OperatorType,
} from 'lv-switchgear-sim-core';

// 前端 ActionResult（扩展内核 ActionResult：错误码 + 当前分数）
export interface FrontendActionResult {
    success: boolean;
    blocked?: boolean;
    /** 动作被识别但状态无变化（重复合闸等），不算有效操作 */
    noChange?: boolean;
    message?: string;
    ruleId?: string;
    /** 稳定错误码：入参问题用固定码表达，杜绝"未知动作返回成功" */
    errorCode?: 'UNKNOWN_TYPE' | 'MISSING_DEVICE' | 'MISSING_PARAM' | 'ENGINE_NOT_READY';
    /** 场景运行时的当前分数（无场景时缺省） */
    score?: number;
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
        S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3: '/data/scenario_S3_ATS_backfeed_BUS3.json',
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
        return { type, breakerId: deviceId } as unknown as Action;
    }

    // CHARGE 需要映射到 BREAKER_CHARGE
    if (type === 'CHARGE') {
        return { type: 'BREAKER_CHARGE', breakerId: deviceId } as unknown as Action;
    }

    // LOTO 操作
    if (type === 'LOTO_TAG_ON') {
        return { type: 'LOTO_ATTACH', breakerId: deviceId } as unknown as Action;
    }
    if (type === 'LOTO_TAG_OFF') {
        return { type: 'LOTO_REMOVE', breakerId: deviceId } as unknown as Action;
    }

    // 开关操作
    if (type === 'SWITCH_ON') {
        return { type: 'SWITCH_CLOSE', switchId: deviceId } as unknown as Action;
    }
    if (type === 'SWITCH_OFF') {
        return { type: 'SWITCH_OPEN', switchId: deviceId } as unknown as Action;
    }

    // ATS 操作
    if (type === 'ATS_SET_SOURCE') {
        return {
            type: 'ATS_SET_SOURCE',
            atsId: deviceId,
            requestedSource: payload?.source
        } as unknown as Action;
    }
    if (type === 'ATS_CLOSE_OUTPUT') {
        return { type: 'ATS_CLOSE_OUTPUT', atsId: deviceId } as unknown as Action;
    }
    if (type === 'ATS_OPEN_OUTPUT') {
        return { type: 'ATS_OPEN_OUTPUT', atsId: deviceId } as unknown as Action;
    }

    // 钥匙操作
    if (type === 'KEY_INSERT' || type === 'KEY_REMOVE') {
        return {
            type,
            keyId: payload?.keyId as string,
            deviceId
        } as unknown as Action;
    }

    // 调用方保证不会走到这里（dispatch 已用 CONVERTIBLE_ACTION_TYPES 校验）
    throw new Error(`未映射的操作类型: ${type}`);
}

/** convertAction 能映射的操作类型集合（dispatch 的类型白名单） */
const CONVERTIBLE_ACTION_TYPES: ReadonlySet<string> = new Set([
    'OPEN', 'CLOSE', 'RACK_IN', 'RACK_OUT', 'RESET_TRIP', 'CHARGE',
    'LOTO_TAG_ON', 'LOTO_TAG_OFF',
    'SWITCH_ON', 'SWITCH_OFF',
    'ATS_SET_SOURCE', 'ATS_CLOSE_OUTPUT', 'ATS_OPEN_OUTPUT',
    'KEY_INSERT', 'KEY_REMOVE',
]);

/** 各操作类型的必填参数校验（缺设备/缺参数返回稳定错误码） */
function validateActionParams(action: { type: string; deviceId: string; payload?: Record<string, unknown> }): string | null {
    if (!action.deviceId) return 'MISSING_DEVICE';
    if (action.type === 'KEY_INSERT' || action.type === 'KEY_REMOVE') {
        if (!action.payload?.keyId) return 'MISSING_PARAM:keyId';
    }
    if (action.type === 'ATS_SET_SOURCE') {
        const src = action.payload?.source;
        if (src !== 'NORMAL' && src !== 'EMERGENCY') return 'MISSING_PARAM:source';
    }
    return null;
}

// ============ SimBridge 类 ============

export class SimBridge {
    private simulation: BrowserSimulation | null = null;
    private runner: ScenarioRunner | null = null;
    private currentScenarioId: string | null = null;
    private topology: TopologyConfig | null = null;
    private rules: RulesConfig | null = null;
    private listeners: Set<StateListener> = new Set();

    /**
     * 初始化仿真器
     */
    async initialize(): Promise<void> {
        this.topology = await loadTopology();
        this.rules = await loadRules();

        this.simulation = new BrowserSimulation({
            topology: this.topology,
            rules: this.rules
        });

        this.notifyListeners();
    }

    /** 当前活动运行时：场景优先（与 CLI 同一 ScenarioRunner），否则自由模式 */
    private active(): BrowserSimulation | ScenarioRunner | null {
        return this.runner ?? this.simulation;
    }

    /**
     * 获取当前状态
     */
    getState(): GlobalState {
        const sim = this.active();
        if (!sim) {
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
        return sim.getState();
    }

    getObjectiveResults() {
        return this.runner?.checkObjectives() ?? [];
    }

    /**
     * 获取拓扑配置
     */
    getTopology(): TopologyConfig | null {
        return this.topology;
    }

    /**
     * 派发动作 —— 学员/演示操作的唯一命令入口
     * 一次调用只产生一次状态迁移；入参问题返回稳定错误码。
     */
    dispatch(
        action: { type: string; deviceId: string; payload?: Record<string, unknown> },
        operator: OperatorType = 'TRAINEE'
    ): FrontendActionResult {
        const sim = this.active();
        if (!sim) {
            return { success: false, blocked: true, message: '仿真引擎未初始化', errorCode: 'ENGINE_NOT_READY' };
        }

        if (!CONVERTIBLE_ACTION_TYPES.has(action.type)) {
            return { success: false, blocked: false, message: `未知操作类型: ${action.type}`, errorCode: 'UNKNOWN_TYPE' };
        }
        const paramError = validateActionParams(action);
        if (paramError) {
            const friendly = paramError === 'MISSING_DEVICE'
                ? `操作缺少目标设备: ${action.type}`
                : `操作缺少必要参数: ${paramError.split(':')[1]}`;
            return { success: false, blocked: false, message: friendly, errorCode: paramError as FrontendActionResult['errorCode'] };
        }

        let coreAction: Action;
        try {
            coreAction = convertAction(action);
        } catch (e: unknown) {
            return { success: false, blocked: false, message: e instanceof Error ? e.message : String(e), errorCode: 'UNKNOWN_TYPE' };
        }

        const result = 'executeAction' in sim && sim instanceof ScenarioRunner
            ? sim.executeAction(coreAction, operator)
            : (sim as BrowserSimulation).executeAction(coreAction);

        // 通知监听器（成功且确有变化才触发 UI 刷新）
        if (result.success && !result.noChange) {
            this.notifyListeners();
        }

        return {
            success: result.success,
            blocked: !result.allowed,
            noChange: result.noChange,
            message: result.error,
            ruleId: result.ruleViolation?.ruleId,
            score: this.runner ? this.runner.getScore() : undefined
        };
    }

    /**
     * 加载场景：内核 ScenarioRunner 承担初态、事件调度（含 T+0）、目标与评分。
     * 重复加载/切换场景都会得到确定初态，旧运行器的定时器先停止。
     */
    async loadScenario(scenarioId: string): Promise<Scenario> {
        const scenario = await loadScenario(scenarioId);

        if (!this.topology || !this.rules) {
            throw new Error('仿真引擎未初始化');
        }

        this.runner?.stop(); // 旧场景定时器立刻失效
        this.runner = new ScenarioRunner({ topology: this.topology, rules: this.rules, scenario, onStateChange: () => this.notifyListeners() });
        this.currentScenarioId = scenarioId;
        this.runner.start(); // T+0 事件立即生效，延时事件进入调度

        this.notifyListeners();
        return scenario;
    }

    /**
     * 重置当前场景：重建运行器（回到确定初态、清空违规与计分、重排事件）
     */
    async resetScenario(): Promise<Scenario | null> {
        if (!this.currentScenarioId) return null;
        return this.loadScenario(this.currentScenarioId);
    }

    /**
     * 停止当前场景运行时（离开页面时调用）：取消全部事件定时器
     */
    stopScenario(): void {
        this.runner?.stop();
    }

    getCurrentScenarioId(): string | null {
        return this.currentScenarioId;
    }

    /**
     * 订阅状态变化
     */
    subscribe(listener: StateListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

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

    /** 教员事件统一入口：走活动运行时的内核执行管线（SYSTEM 操作者） */
    private executeInternal(action: Action): void {
        const sim = this.active();
        if (!sim) return;
        if (sim instanceof ScenarioRunner) {
            sim.executeAction(action, 'SYSTEM');
        } else {
            sim.executeAction(action);
        }
    }

    /**
     * 模拟市电失压事件（教员操作）
     */
    simulateUtilityLoss(utility: 'A' | 'B' | 'BOTH'): void {
        const sourceChange: Action = {
            type: 'SOURCE_CHANGE',
            payload: {
                utilityA_ok: utility === 'A' || utility === 'BOTH' ? false : undefined,
                utilityB_ok: utility === 'B' || utility === 'BOTH' ? false : undefined
            }
        } as unknown as import('lv-switchgear-sim-core').Action;

        this.executeInternal(sourceChange);
        this.notifyListeners();
    }

    /**
     * 模拟油机启动（教员操作）
     * 就绪延时优先取场景参数 gen_start_delay_ms，与场景事件口径一致
     */
    simulateGeneratorStart(): void {
        const genStart: Action = {
            type: 'SOURCE_CHANGE',
            payload: { gen: { running: true, ready: false } }
        } as unknown as import('lv-switchgear-sim-core').Action;
        this.executeInternal(genStart);

        let delay = 1000;
        const params = this.runner?.getScenarioParameters();
        if (params?.gen_start_delay_ms) {
            delay = Math.min(params.gen_start_delay_ms, 10000);
        }

        setTimeout(() => {
            const genReady: Action = {
                type: 'SOURCE_CHANGE',
                payload: { gen: { running: true, ready: true } }
            } as unknown as import('lv-switchgear-sim-core').Action;
            this.executeInternal(genReady);
            this.notifyListeners();
        }, delay);
    }

    /**
     * 模拟市电恢复事件（教员操作；恢复是外部事实，由此进入状态，
     * 并发冲突由内核冲突检测以告警形式呈现）
     */
    simulateUtilityRestore(utility: 'A' | 'B' | 'BOTH'): void {
        if (this.runner && utility === 'BOTH' && this.currentScenarioId?.startsWith('S3_')) {
            this.runner.trigger('GRID_RESTORED');
            this.notifyListeners();
            return;
        }
        const sourceChange: Action = {
            type: 'SOURCE_CHANGE',
            payload: {
                utilityA_ok: utility === 'A' || utility === 'BOTH' ? true : undefined,
                utilityB_ok: utility === 'B' || utility === 'BOTH' ? true : undefined
            }
        } as unknown as import('lv-switchgear-sim-core').Action;

        this.executeInternal(sourceChange);
        this.notifyListeners();
    }

    /**
     * 预检查操作是否被规则允许 (不执行)
     * 用于 UI 按钮的禁用状态预判断（与实际执行同一规则引擎）
     */
    checkActionAllowed(action: { type: string; deviceId: string; payload?: Record<string, unknown> }): {
        allowed: boolean;
        ruleId?: string;
        message?: string;
    } {
        const sim = this.active();
        if (!sim) {
            return { allowed: false, message: '仿真引擎未初始化' };
        }

        let coreAction: Action;
        try {
            coreAction = convertAction(action);
        } catch {
            return { allowed: false, message: '未知操作类型' };
        }

        if (sim instanceof ScenarioRunner) {
            return sim.checkRules(coreAction);
        }
        return (sim as BrowserSimulation).checkRules(coreAction);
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
