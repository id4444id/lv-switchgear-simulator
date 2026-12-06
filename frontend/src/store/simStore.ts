/**
 * Simulation State Store - Zustand + Immer
 * 仿真系统全局状态管理
 */

import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
    GlobalState,
    NodeState,
    BreakerState,
    SwitchState,
    ATSState,
    SourcesState,
    GeneratorState,
    KeyState,
    ObjectiveStatus,
    RuleViolation,
    Scenario,
    ScriptHint,
} from '../types';

interface SimStoreState {
    // ============ 仿真状态 (镜像 sim-core) ============
    nodes: Record<string, NodeState>;
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    keys: Record<string, KeyState>;
    sources: SourcesState;
    gen: GeneratorState;

    // ============ 场景状态 ============
    currentScenario: Scenario | null;
    currentStep: number;
    scriptHints: ScriptHint[];
    objectives: ObjectiveStatus[];
    score: number;
    violations: RuleViolation[];
    isScenarioComplete: boolean;

    // ============ UI 选中状态 ============
    selectedDeviceId: string | null;
    highlightedPath: string[];

    // ============ Actions ============
    // 状态同步
    syncFromEngine: (state: GlobalState) => void;
    resetState: () => void;

    // 场景管理
    loadScenario: (scenario: Scenario) => void;
    setCurrentStep: (step: number) => void;
    advanceStep: () => void;
    addViolation: (violation: RuleViolation) => void;
    updateObjective: (objectiveId: string, completed: boolean) => void;
    setScenarioComplete: (complete: boolean) => void;
    setScore: (score: number) => void;

    // UI 交互
    selectDevice: (deviceId: string | null) => void;
    highlightPath: (path: string[]) => void;


}

const initialState = {
    nodes: {},
    breakers: {},
    switches: {},
    ats: {},
    keys: {},
    sources: { utilityA_ok: true, utilityB_ok: true, gen: { running: false, ready: false } },
    gen: { running: false, ready: false },

    currentScenario: null,
    currentStep: 0,
    scriptHints: [],
    objectives: [],
    score: 100,
    violations: [],
    isScenarioComplete: false,

    selectedDeviceId: null,
    highlightedPath: [],
};

export const useSimStore = create<SimStoreState>()(
    immer((set) => ({
        ...initialState,

        // ============ 状态同步 ============
        syncFromEngine: (engineState) =>
            set((state) => {
                state.nodes = engineState.nodes;
                state.breakers = engineState.breakers;
                state.switches = engineState.switches;
                state.ats = engineState.ats;
                state.keys = engineState.keys || {};
                state.sources = engineState.sources;
                state.gen = engineState.gen;
            }),

        resetState: () => set(initialState),

        // ============ 场景管理 ============
        loadScenario: (scenario) =>
            set((state) => {
                state.currentScenario = scenario;
                state.currentStep = 0;
                state.scriptHints = scenario.scriptHints;
                state.objectives = scenario.objectives.map((obj) => ({
                    ...obj,
                    completed: false,
                }));
                state.score = scenario.scoring.startScore;
                state.violations = [];
                state.isScenarioComplete = false;
            }),

        setCurrentStep: (step) =>
            set((state) => {
                state.currentStep = step;
            }),

        advanceStep: () =>
            set((state) => {
                if (state.currentStep < state.scriptHints.length - 1) {
                    state.currentStep += 1;
                }
            }),

        addViolation: (violation) =>
            set((state) => {
                state.violations.push(violation);
                // Notification projection only; authoritative score arrives via setScore.

            }),

        /** 用内核运行时的分数覆盖本地分数（保证浏览器与 CLI 同口径） */
        setScore: (score: number) =>
            set((state) => {
                state.score = score;
            }),

        updateObjective: (objectiveId, completed) =>
            set((state) => {
                const objective = state.objectives.find((o) => o.id === objectiveId);
                if (objective) {
                    objective.completed = completed;
                }
            }),

        setScenarioComplete: (complete) =>
            set((state) => {
                state.isScenarioComplete = complete;
            }),

        // ============ UI 交互 ============
        selectDevice: (deviceId) =>
            set((state) => {
                state.selectedDeviceId = deviceId;
            }),

        highlightPath: (path) =>
            set((state) => {
                state.highlightedPath = path;
            }),

    }))
);

// ============ Selectors ============
export const selectDeviceById = (id: string) => (state: SimStoreState) => {
    if (state.breakers[id]) return { type: 'breaker' as const, data: state.breakers[id] };
    if (state.switches[id]) return { type: 'switch' as const, data: state.switches[id] };
    if (state.ats[id]) return { type: 'ats' as const, data: state.ats[id] };
    return null;
};

export const selectNodeById = (id: string) => (state: SimStoreState) => state.nodes[id];

export const selectIsNodeEnergized = (id: string) => (state: SimStoreState) =>
    state.nodes[id]?.energized ?? false;

export const selectViolationCount = (state: SimStoreState) => state.violations.length;

export const selectAllObjectivesCompleted = (state: SimStoreState) =>
    state.objectives.length > 0 && state.objectives.every((o) => o.completed);

// ============ 细粒度 Selector Hooks (P1.2) ============
// 这些 hooks 只在特定设备状态变化时触发重渲染

/** 获取单个断路器状态（细粒度订阅） */
export const useBreakerState = (id: string) =>
    useSimStore((state) => state.breakers[id]);

/** 获取单个开关状态（细粒度订阅） */
export const useSwitchState = (id: string) =>
    useSimStore((state) => state.switches[id]);

/** 获取单个ATS状态（细粒度订阅） */
export const useATSState = (id: string) =>
    useSimStore((state) => state.ats[id]);

/** 获取单个节点状态（细粒度订阅） */
export const useNodeState = (id: string) =>
    useSimStore((state) => state.nodes[id]);

/** 获取节点带电状态（细粒度订阅） */
export const useNodeEnergized = (id: string) =>
    useSimStore((state) => state.nodes[id]?.energized ?? false);

/** 获取当前步骤（细粒度订阅） */
export const useCurrentStep = () =>
    useSimStore((state) => state.currentStep);

/** 获取当前步骤提示（细粒度订阅） */
export const useCurrentHint = () =>
    useSimStore((state) => state.scriptHints[state.currentStep]);

/** 获取分数（细粒度订阅） */
export const useScore = () =>
    useSimStore((state) => state.score);

/** 获取选中设备ID（细粒度订阅） */
export const useSelectedDeviceId = () =>
    useSimStore((state) => state.selectedDeviceId);
