/**
 * LV Switchgear Simulation Frontend - Type Definitions
 * Mirrors sim-core types for frontend state management
 */

// ============ 设备状态类型 ============

/** 断路器触点状态 */
export type ContactState = 'OPEN' | 'CLOSED';

/** 抽出式断路器位置 */
export type BreakerPosition = 'CONNECTED' | 'TEST' | 'DISCONNECTED';

/** LOTO 挂牌状态 */
export type LOTOState = 'ON' | 'OFF';

/** ATS 模式 */
export type ATSMode = 'AUTO' | 'MANUAL';

/** ATS 选中电源 */
export type ATSSelectedSource = 'NONE' | 'NORMAL' | 'EMERGENCY';

/** ATS 旁路手柄位置 */
export type ATSBypassHandle = 'AUTO' | 'NORMAL' | 'EMERGENCY' | 'OFF' | 'BYPASS' | 'ISOLATE';

// ============ 设备状态结构 ============

// 位置触点 (CE/CT/CD) - MT32 真实建模
export interface PositionContacts {
    CE: boolean;  // Connected
    CT: boolean;  // Test
    CD: boolean;  // Disconnected
}

// 接入状态 - MT32 真实建模
export interface EngagementState {
    primary_clusters: 'ENGAGED' | 'DISENGAGED';
    secondary_control: 'ENGAGED' | 'DISENGAGED';
}

// 储能状态
export type SpringEnergy = 'CHARGED' | 'DISCHARGED';

// 脱扣状态
export type TripState = 'NOT_TRIPPED' | 'TRIPPED';

export interface BreakerState {
    contact: ContactState;
    pos: BreakerPosition;
    tag_LOTO?: LOTOState;
    keySlot?: string | null;
    charged?: boolean;

    // MT32 真实建模扩展
    position_contacts?: PositionContacts;
    engagement?: EngagementState;
    spring_energy?: SpringEnergy;
    trip_state?: TripState;
}

export interface SwitchState {
    contact: ContactState;
}

export interface ATSContacts {
    NORMAL_CONTACT: ContactState;
    EMERG_CONTACT: ContactState;
    OUTPUT_ISOLATOR: ContactState;
}

export interface ATSState {
    mode: ATSMode;
    selectedSource: ATSSelectedSource;
    bypassHandle: ATSBypassHandle;
    contacts: ATSContacts;
}

export interface NodeState {
    energized: boolean;
    source: string | null;
    voltage?: number;
    conflict?: boolean;
}

export interface GeneratorState {
    running: boolean;
    ready: boolean;
}

export interface SourcesState {
    utilityA_ok: boolean;
    utilityB_ok: boolean;
}

/** 钥匙状态 */
export interface KeyState {
    keyId: string;
    location: string; // device ID or 'OPERATOR'
    linkedDevices: string[];
}

// ============ 全局状态 ============

export interface GlobalState {
    nodes: Record<string, NodeState>;
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    keys: Record<string, KeyState>;
    sources: SourcesState;
    gen: GeneratorState;
    timestamp?: number;
}

// ============ 动作类型 ============

export type ActionType =
    | 'OPEN'              // 分闸
    | 'CLOSE'             // 合闸
    | 'RACK_IN'           // 摇入
    | 'RACK_OUT'          // 摇出
    | 'CHARGE'            // 储能
    | 'TRIP'              // 脱扣 (保护动作)
    | 'RESET_TRIP'        // 复位脱扣
    | 'LOTO_TAG_ON'       // 挂牌
    | 'LOTO_TAG_OFF'      // 摘牌
    | 'KEY_INSERT'        // 插入钥匙
    | 'KEY_REMOVE'        // 拔出钥匙
    | 'SWITCH_ON'         // 旋转手柄合
    | 'SWITCH_OFF'        // 旋转手柄分
    | 'ATS_SET_SOURCE'    // ATS 设置电源
    | 'ATS_CLOSE_OUTPUT'  // ATS 闭合输出
    | 'ATS_OPEN_OUTPUT';  // ATS 断开输出

export interface Action {
    type: ActionType;
    deviceId: string;
    payload?: Record<string, unknown>;
}

export interface ActionResult {
    success: boolean;
    blocked?: boolean;
    /** 动作被识别但状态无变化（重复合闸等），不算有效操作 */
    noChange?: boolean;
    message?: string;
    ruleId?: string;
    /** 入参问题的稳定错误码 */
    errorCode?: 'UNKNOWN_TYPE' | 'MISSING_DEVICE' | 'MISSING_PARAM' | 'ENGINE_NOT_READY';
    /** 场景运行时的当前分数 */
    score?: number;
}

// ============ 规则类型 ============

/** 规则严重级别 */
export type RuleSeverity = 'BLOCK' | 'WARNING';

/** 操作员类型 */
export type OperatorType = 'TRAINEE' | 'SCRIPT' | 'SYSTEM';

export interface RuleViolation {
    ruleId: string;
    severity: RuleSeverity;
    message: string;
    timestamp: number;
    deviceId?: string;
    attemptBlocked?: boolean; // 是否被阻止（区分尝试违规和实际违规）
}

// ============ 场景类型 ============

export type ScenarioMode = 'demo' | 'practice' | 'exam';

export type ScriptActionType = ActionType | 'START_GEN' | 'TRIGGER_GRID_RESTORED' | 'ATS_SET_EMERGENCY' | 'ATS_SET_NORMAL';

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
    step: number;
    text: string;
    device?: string | null;       // 该步骤需要操作的设备ID
    action?: ScriptActionType | null;   // 该步骤的操作类型
    subSteps?: ScriptSubStep[];   // 多步骤原子操作
    verification?: ScriptVerification; // 验证条件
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
