/**
 * LV Switchgear Simulation Frontend - Type Definitions
 * Shares domain facts with sim-core; keeps UI intents and presentation models local
 */

// Domain facts are owned by sim-core; local aliases preserve existing UI imports.
import type { NodeState, BreakerState, FixedRotaryState as SwitchState, ATSState, KeyState,
    SourcesState, GeneratorState, RuleViolation as CoreRuleViolation } from 'lv-switchgear-sim-core';
export type { ContactState, PositionState as BreakerPosition, LOTOState, ATSMode, ATSSelectedSource,
    BypassHandle as ATSBypassHandle, PositionContacts, EngagementState, SpringEnergy, TripState,
    BreakerState, FixedRotaryState as SwitchState, ATSContacts, ATSState, NodeState, GeneratorState,
    SourcesState, KeyState, GlobalState, OperatorType, RuleSeverity } from 'lv-switchgear-sim-core';

// ============ 动作类型 ============

export type ActionType =
    | 'OPEN'              // 分闸
    | 'CLOSE'             // 合闸
    | 'RACK_IN'           // 摇入
    | 'RACK_OUT'          // 摇出
    | 'CHARGE'            // 储能
    | 'TRIP'              // 脱扣 (保护动作)
    | 'RESET_PROTECTION' // 仅复位保护指示
    | 'RESET_TRIP'        // 复位脱扣
    | 'LOTO_TAG_ON'       // 挂牌
    | 'LOTO_TAG_OFF'      // 摘牌
    | 'KEY_INSERT'        // 插入钥匙
    | 'KEY_REMOVE'        // 拔出钥匙
    | 'SWITCH_ON'         // 旋转手柄合
    | 'SWITCH_OFF'        // 旋转手柄分
    | 'ATS_SET_SOURCE'    // ATS 设置电源
    | 'ATS_SET_MODE'      // ATS 自动/手动模式
    | 'ATS_CLOSE_OUTPUT'  // ATS 闭合输出
    | 'ATS_OPEN_OUTPUT';  // ATS 断开输出

export interface Action {
    type: ActionType;
    deviceId: string;
    payload?: Record<string, unknown>;
}

export interface ActionResult {
    status?: import('lv-switchgear-sim-core').ActionResult['status'];
    reasonCode?: import('lv-switchgear-sim-core').ActionResult['reasonCode'];
    category?: import('lv-switchgear-sim-core').ActionResult['category'];
    success: boolean;
    blocked?: boolean;
    /** 动作被识别但状态无变化（重复合闸等），不算有效操作 */
    noChange?: boolean;
    message?: string;
    ruleId?: string;
    /** 入参问题的稳定错误码 */
    errorCode?: 'UNKNOWN_TYPE' | 'MISSING_DEVICE' | 'MISSING_PARAM' | `MISSING_PARAM:${string}` | 'ENGINE_NOT_READY';
    /** 场景运行时的当前分数 */
    score?: number;
}

// ============ 规则类型 ============

/** UI notification projection; the core log separately owns attemptedAction and category. */
export type RuleViolation = Pick<CoreRuleViolation, 'ruleId' | 'severity' | 'message' | 'timestamp' | 'attemptBlocked'> & { deviceId?: string };

// ============ 场景类型 ============

export type ScenarioMode = 'demo' | 'practice' | 'exam';

export type ScriptActionType = ActionType | 'SUBMIT_CHECK' | 'START_GEN' | 'TRIGGER_GRID_RESTORED' | 'ATS_SET_EMERGENCY' | 'ATS_SET_NORMAL';

/** 教学可视化只驱动镜头/柜体提示，不改变一次拓扑或设备事实。 */
export type TeachingVisual =
    | { kind: 'CAPACITOR_OFF' | 'CAPACITOR_ON'; deviceId?: string; busId?: string }
    | { kind: 'DRAWER_SHED' | 'DRAWER_RESTORE'; deviceId: string; circuits?: string[] }
    | { kind: 'BUS_DEAD_VERIFY'; nodeId: string }
    | { kind: 'ATS_MANUAL'; deviceId: string };

export interface ScriptSubStep {
    device: string;
    action: ScriptActionType;
    payload?: Record<string, unknown>;
    label: string;
}

export interface ScriptVerification {
    type: 'NODE_ENERGIZED' | 'NODE_DE_ENERGIZED' | 'DEVICE_STATE';
    nodeId?: string;
    deviceId?: string;
    expect?: Record<string, unknown>;
    expectedState?: Record<string, unknown>;
}

export interface ScriptHint {
    courseStepId?: string;
    step: number;
    text: string;
    device?: string | null;       // 该步骤需要操作的设备ID
    action?: ScriptActionType | null;   // 该步骤的操作类型
    subSteps?: ScriptSubStep[];   // 多步骤原子操作
    verification?: ScriptVerification; // 验证条件
    visual?: TeachingVisual;      // 教学可视化，不改变一次拓扑
}

export interface Objective {
    id: string;
    type: 'NODE_ENERGIZED' | 'NO_RULE_VIOLATION' | 'DEVICE_STATE';
    nodeId?: string;
    /** NODE_ENERGIZED 可选：要求带电来源（如转供后 BUS1 必须来自 T2） */
    source?: string;
    ruleIds?: string[];
    mustBe?: boolean;
    /** DEVICE_STATE：目标设备 ID */
    deviceId?: string;
    /** DEVICE_STATE：期望的字段键值（历史配置的 state 字段按别名兼容） */
    expect?: Record<string, unknown>;
    /** 终态目标：不锁存、按当前状态持续评估（I3-01b） */
    finalState?: boolean;
    /** 前置目标（达成后才评估本目标） */
    requiresObjectiveIds?: string[];
    note?: string;
}

export interface ObjectiveStatus extends Objective {
    completed: boolean;
}

// Scene init state allows partial device states
export interface ScenarioInitState {
    nodes?: Record<string, Partial<NodeState>>;
    breakers?: Record<string, Partial<BreakerState>>;
    switches?: Record<string, Partial<SwitchState>>;
    ats?: Record<string, Partial<ATSState>>;
    keys?: Record<string, Partial<KeyState>>;
    sources?: Partial<SourcesState>;
    gen?: Partial<GeneratorState>;
}

export interface Scenario {
    diagnosticCase?: import('lv-switchgear-sim-core').Scenario['diagnosticCase'];
    teachingMeasurements?: import('lv-switchgear-sim-core').Scenario['teachingMeasurements'];
    course?: import('lv-switchgear-sim-core').CourseDefinition;
    id: string;
    name: string;
    modeOptions: Record<ScenarioMode, boolean>;
    initState: ScenarioInitState;
    scriptHints: ScriptHint[];
    objectives: Objective[];
    scoring: {
        startScore: number;
        violations: unknown[];
    };
}

// ============ 拓扑类型 ============

export type NodeType = 'BUS' | 'SOURCE' | 'LINK' | 'ATS_PORT';

export interface TopologyNode {
    id: string;
    type: NodeType;
    label: string;
}

export type DeviceType =
    | 'ACB_DRAWOUT'
    | 'ACB_DRAWOUT_WITH_LOTO'
    | 'SWITCH_FIXED_ROTARY'
    | 'ATS_ASCO_BYPASS';

export interface TopologyDevice {
    id: string;
    type: DeviceType;
    label: string;
}

export interface EdgeControl {
    kind: 'breaker' | 'switch_fixed_rotary' | 'ats';
    id: string;
    channel?: string;
}

export interface TopologyEdge {
    id: string;
    from: string;
    to: string;
    control: EdgeControl;
}

export interface TopologyConfig {
    version: string;
    name: string;
    description: string;
    nodes: TopologyNode[];
    devices: TopologyDevice[];
    edges: TopologyEdge[];
}

// ============ 负荷类型 ============

export type LoadPriority = 'L0' | 'L1' | 'L2';

export interface LoadItem {
    id: string;
    name: string;
    priority: LoadPriority;
    busId: string;
    amperage?: number;
    tags?: string[];
}

// ============ UI 状态类型 ============

export interface UIState {
    selectedDeviceId: string | null;
    highlightedPath: string[];
    isModalOpen: boolean;
    modalContent: string | null;
    toastMessage: string | null;
    toastType: 'info' | 'success' | 'warning' | 'error' | null;
}
