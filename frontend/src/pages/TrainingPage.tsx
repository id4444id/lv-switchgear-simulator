/**
 * 配电室倒闸仿真系统 - 增强版3D训练页面
 * 实时展示开关变化、线路变化、数据变化
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Monitor,
    Gamepad2,
    FileEdit,
    AlertTriangle,
    ClipboardList,
    Target,
    Zap,
    Plug,
    ClipboardCheck,
    Clapperboard,
    Pause,
    Play,
    SkipForward,
    RotateCcw,
    Turtle,
    PersonStanding,
    Rocket,
    Battery,
    CheckCircle,
    Circle,
    Mouse,
    Check
} from 'lucide-react';
import { useSimStore, useToast } from '../store';
import { getSimBridge, initSimBridge } from '../bridge';
import { SubstationScene3D } from '../components/topology';
import { HMIPanel, DemoHintOverlay, StateChangeAlert, OperationHistory } from '../components/hmi';
import type { StateChange, OperationRecord } from '../components/hmi';
import '../components/topology/topology.css';
import '../components/hmi/HMIPanel.css';
import './training3d.css';
import type { Action, ActionResult, Scenario } from '../types';
import './pages.css';

export function TrainingPage() {
    const { scenarioId } = useParams<{ scenarioId: string }>();
    const [searchParams] = useSearchParams();
    const mode = searchParams.get('mode') || 'practice';

    const [isLoading, setIsLoading] = useState(true);
    const [scenario, setScenario] = useState<Scenario | null>(null);
    const [lastAction, setLastAction] = useState<{ deviceId: string; type: string; time: number; recent: boolean } | null>(null);
    const lastActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scenarioRef = useRef<Scenario | null>(null);
    useEffect(() => {
        scenarioRef.current = scenario;
    }, [scenario]);
    const [sources, setSources] = useState({ utilityA_ok: true, utilityB_ok: true });
    const [gen, setGen] = useState({ running: false, ready: false });

    // Demo mode enhancements
    const [operationHistory, setOperationHistory] = useState<OperationRecord[]>([]);
    const [stateChanges, setStateChanges] = useState<StateChange[]>([]);
    const [showDemoHint, setShowDemoHint] = useState(false);
    const operationIdRef = useRef(0);

    // Auto/Manual demo control
    const [autoPlay, setAutoPlay] = useState(false);
    const [demoSpeed, setDemoSpeed] = useState<'slow' | 'normal' | 'fast'>('normal');
    const autoPlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const executingRef = useRef(false);

    // Store hooks
    const {
        breakers,
        switches,
        ats,
        nodes,
        currentStep,
        scriptHints,
        objectives,
        score,
        violations,
        selectedDeviceId,
        syncFromEngine,
        selectDevice,
        loadScenario: loadScenarioToStore,
        addViolation,
        advanceStep,
        updateObjective,
        setScore,
    } = useSimStore();

    const toast = useToast();

    // 初始化仿真
    useEffect(() => {
        let unsubscribe: (() => void) | null = null;

        const init = async () => {
            try {
                setIsLoading(true);
                const bridge = await initSimBridge();

                // 订阅状态变化，保存 unsubscribe 函数
                unsubscribe = bridge.subscribe((state) => {
                    syncFromEngine(state);
                    setSources(state.sources);
                    setGen(state.gen);
                });

                // 加载场景
                if (scenarioId) {
                    const loadedScenario = await bridge.loadScenario(scenarioId);
                    setScenario(loadedScenario);
                    loadScenarioToStore(loadedScenario);
                    const initialState = bridge.getState();
                    syncFromEngine(initialState);
                    setSources(initialState.sources);
                    setGen(initialState.gen);
                }

                setIsLoading(false);
            } catch (error) {
                console.error('初始化失败:', error);
                toast.error('仿真系统初始化失败');
                setIsLoading(false);
            }
        };

        init();

        // Cleanup: 取消订阅 + 清理定时器 + 停止场景运行时（旧定时器不得影响下一个场景）
        return () => {
            if (unsubscribe) {
                unsubscribe();
            }
            if (autoPlayTimerRef.current) {
                clearTimeout(autoPlayTimerRef.current);
                autoPlayTimerRef.current = null;
            }
            getSimBridge().stopScenario();
        };
    }, [scenarioId]);

    // 获取操作描述文本
    const getActionText = (type: string): string => {
        const texts: Record<string, string> = {
            'OPEN': '分闸完成',
            'CLOSE': '合闸完成',
            'RACK_IN': '摇入一档',
            'RACK_OUT': '摇出一档',
            'LOTO_TAG_ON': '挂牌完成',
            'LOTO_TAG_OFF': '摘牌完成',
            'SWITCH_ON': '开关闭合',
            'SWITCH_OFF': '开关断开',
        };
        return texts[type] || '操作完成';
    };

    /**
     * 处理设备操作 —— 全页面唯一的命令入口。
     * 各组件（3D 面板/柜内操作/ATS）都通过 onAction 调到这里，由 bridge.dispatch
     * 提交一次；返回执行结果供调用方（动画编排器）使用，避免双重派发。
     * options.fromDemo: 演示模式自动执行的操作不再触发步骤推进（推进由演示引擎负责）。
     */
    const handleAction = useCallback((action: Action, options?: { fromDemo?: boolean }): ActionResult => {
        const bridge = getSimBridge();
        const result = bridge.dispatch({ type: action.type, deviceId: action.deviceId, payload: action.payload });

        // 记录最后操作用于高亮显示
        if (lastActionTimerRef.current) clearTimeout(lastActionTimerRef.current);
        setLastAction({ deviceId: action.deviceId, type: action.type, time: Date.now(), recent: true });
        lastActionTimerRef.current = setTimeout(() => {
            setLastAction(prev => (prev ? { ...prev, recent: false } : prev));
        }, 3000);

        // 无变化（重复合闸等）不算有效操作：记入历史但不提示成功
        if (result.noChange) {
            operationIdRef.current += 1;
            setOperationHistory(prev => [...prev, {
                id: `op-${operationIdRef.current}`,
                deviceId: action.deviceId,
                actionType: action.type,
            requestedSource: action.payload?.source as string | undefined,
                timestamp: Date.now(),
                success: false,
                message: '状态无变化（重复操作）',
            }]);
            return result;
        }

        // 记录操作历史
        operationIdRef.current += 1;
        const opRecord: OperationRecord = {
            id: `op-${operationIdRef.current}`,
            deviceId: action.deviceId,
            actionType: action.type,
            requestedSource: action.payload?.source as string | undefined,
            timestamp: Date.now(),
            success: result.success && !result.blocked,
            message: result.blocked || result.errorCode ? result.message : undefined,
        };
        setOperationHistory(prev => [...prev, opRecord]);

        if (result.blocked) {
            // 规则阻断 - 红色警告；只有带 ruleId 的拒绝才是安全违规（机械/钥匙拒绝按内核口径计分）
            toast.error(result.message || '操作被安全规则阻止', result.ruleId ? `规则违规: ${result.ruleId}` : undefined);
            if (result.ruleId) {
                addViolation({
                    ruleId: result.ruleId,
                    severity: 'BLOCK',
                    message: result.message || '',
                    timestamp: Date.now(),
                    deviceId: action.deviceId,
                });
            }
        } else if (result.success) {
            if (result.errorCode) {
                toast.error(result.message || '操作无效');
            } else {
                toast.success(`${action.deviceId} ${getActionText(action.type)}`);
            }
            // 演示模式手动操作的自动推进（演示引擎执行的步骤走 fromDemo 跳过）
            if (mode === 'demo' && !options?.fromDemo) {
                setTimeout(() => advanceStep(), 500);
            }
        }

        // 内核分数回填（与 CLI 同口径）
        if (typeof result.score === 'number') {
            setScore(result.score);
        }
        return result;
    }, [mode, toast, addViolation, advanceStep, setScore]);

    // Demo mode: 显示教学提示
    useEffect(() => {
        if (mode === 'demo' && scriptHints.length > 0) {
            queueMicrotask(() => setShowDemoHint(true));
        }
    }, [mode, currentStep, scriptHints]);

    // 状态变化检测器 - 关闭/删除变化记录
    const handleDismissChange = useCallback((id: string) => {
        setStateChanges(prev => prev.filter(c => c.id !== id));
    }, []);

    // 标记状态变化为已完成 - 自动变绿色
    const handleCompleteChange = useCallback((id: string) => {
        setStateChanges(prev => prev.map(c =>
            c.id === id ? { ...c, completed: true } : c
        ));
    }, []);

    // 状态变化ID计数器
    const stateChangeIdRef = useRef(0);

    // 前序状态追踪 (用于状态变化检测)
    const prevBreakersRef = useRef<typeof breakers>({});
    const prevNodesRef = useRef<typeof nodes>({});

    // 检测状态变化并触发 StateChangeAlert
    useEffect(() => {
        const changes: StateChange[] = [];

        // 检测断路器状态变化
        Object.entries(breakers).forEach(([id, state]) => {
            const prev = prevBreakersRef.current[id];
            if (prev) {
                if (prev.contact !== state.contact) {
                    stateChangeIdRef.current += 1;
                    const isOn = state.contact === 'CLOSED';
                    changes.push({
                        id: `sc-${stateChangeIdRef.current}`,
                        deviceId: id,
                        changeType: 'breaker',
                        description: isOn ? '合闸' : '分闸',
                        isPositive: isOn,
                        timestamp: Date.now(),
                    });
                }
                if (prev.pos !== state.pos) {
                    stateChangeIdRef.current += 1;
                    const isIn = state.pos === 'CONNECTED';
                    changes.push({
                        id: `sc-${stateChangeIdRef.current}`,
                        deviceId: id,
                        changeType: 'breaker',
                        description: state.pos === 'CONNECTED' ? '摇入到位' : state.pos === 'TEST' ? '摇出至试验位' : '摇出至断开位',
                        isPositive: isIn,
                        timestamp: Date.now(),
                    });
                }
            }
        });

        // 检测节点带电状态变化
        Object.entries(nodes).forEach(([id, state]) => {
            const prev = prevNodesRef.current[id];
            if (prev && prev.energized !== state.energized) {
                stateChangeIdRef.current += 1;
                changes.push({
                    id: `sc-${stateChangeIdRef.current}`,
                    deviceId: id,
                    changeType: 'bus',
                    description: state.energized ? '得电' : '失压',
                    isPositive: state.energized,
                    timestamp: Date.now(),
                });
            }
        });

        // 更新前序状态
        prevBreakersRef.current = { ...breakers };
        prevNodesRef.current = { ...nodes };

        // 添加变化到显示列表 - 保留更多历史记录（延后到微任务，避免 effect 内同步 setState）
        if (changes.length > 0) {
            queueMicrotask(() => setStateChanges(prev => [...prev, ...changes].slice(-30)));
        }
    }, [breakers, nodes]);

    // 目标由场景内核统一评估，包括来源、前置阶段和达成锁存。
    useEffect(() => {
        const results = getSimBridge().getObjectiveResults();
        results.forEach(result => {
            const obj = objectives.find(candidate => candidate.id === result.id);
            if (!obj || obj.completed === result.passed) return;
            updateObjective(obj.id, result.passed);
            if (result.passed && obj.type !== 'NO_RULE_VIOLATION') {
                toast.success(`目标完成: ${obj.note}`);
            }
        });
    }, [nodes, breakers, switches, ats, violations, objectives, updateObjective, toast]);

    // 自动演示速度映射 (毫秒)
    const speedMap = { slow: 4000, normal: 2000, fast: 1000 };

    /**
     * 自动演示引擎：按当前步骤的子步骤逐条执行并验证（任一步失败即暂停），
     * 全部成功后推进到下一步；没有子步骤的提示按定时节奏推进。
     * 执行走 bridge.dispatch（SCRIPT 操作者语义由桥接层记录），
     * 演示产生的操作不触发手动操作的步骤推进逻辑。
     */
    useEffect(() => {
        if (mode !== 'demo' || !autoPlay) return;
        const hint = scriptHints[currentStep];
        if (!hint) return;
        const subSteps = hint.subSteps ?? [];

        const completeStep = () => {
            const check = hint.verification;
            const state = getSimBridge().getState();
            let valid = true;
            if (check?.type === 'NODE_ENERGIZED') valid = !!state.nodes[check.nodeId ?? '']?.energized;
            if (check?.type === 'NODE_DE_ENERGIZED') valid = !state.nodes[check.nodeId ?? '']?.energized;
            if (check?.type === 'DEVICE_STATE') {
                const device = (state.breakers[check.deviceId ?? ''] ?? state.switches[check.deviceId ?? ''] ?? state.ats[check.deviceId ?? '']) as unknown as Record<string, unknown> | undefined;
                valid = !!device && Object.entries(check.expect ?? check.expectedState ?? {}).every(([key, value]) => device[key] === value);
            }
            if (!valid) {
                toast.error('演示验证未通过，请检查设备状态');
                setAutoPlay(false);
            } else if (currentStep >= scriptHints.length - 1) {
                setAutoPlay(false);
            } else {
                advanceStep();
            }
        };

        if (subSteps.length === 0) {
            autoPlayTimerRef.current = setTimeout(completeStep, speedMap[demoSpeed]);
            return () => {
                if (autoPlayTimerRef.current) clearTimeout(autoPlayTimerRef.current);
            };
        }

        let cancelled = false;
        executingRef.current = true;
        (async () => {
            const bridge = getSimBridge();
            for (const sub of subSteps) {
                if (cancelled) return;
                await new Promise(r => setTimeout(r, Math.max(400, speedMap[demoSpeed] / 4)));
                if (cancelled) return;
                if (sub.action === 'START_GEN') {
                    if (!bridge.getState().gen.ready) bridge.simulateGeneratorStart();
                    while (!bridge.getState().gen.ready && !cancelled) {
                        await new Promise(r => setTimeout(r, 200));
                    }
                    continue;
                }
                if (sub.action === 'TRIGGER_GRID_RESTORED') {
                    bridge.simulateUtilityRestore('BOTH');
                    continue;
                }
                const action: Action = sub.action === 'ATS_SET_EMERGENCY' || sub.action === 'ATS_SET_NORMAL'
                    ? { type: 'ATS_SET_SOURCE', deviceId: sub.device, payload: { source: sub.action === 'ATS_SET_EMERGENCY' ? 'EMERGENCY' : 'NORMAL' } }
                    : { type: sub.action, deviceId: sub.device, payload: sub.payload };
                const res = handleAction(action, { fromDemo: true });
                if (!res.success) {
                    toast.error(`演示步骤失败: ${sub.label ?? sub.device} — ${res.message ?? ''}`);
                    setAutoPlay(false);
                    executingRef.current = false;
                    return;
                }
            }
            executingRef.current = false;
            if (!cancelled) completeStep();
        })();

        return () => { cancelled = true; executingRef.current = false; };
    }, [mode, autoPlay, currentStep, scriptHints, demoSpeed, advanceStep, toast, handleAction]);

    // 切换自动播放
    const toggleAutoPlay = useCallback(() => {
        setAutoPlay(prev => !prev);
    }, []);

    // 手动下一步
    const handleNextStep = useCallback(() => {
        if (currentStep < scriptHints.length - 1) {
            advanceStep();
        }
    }, [currentStep, scriptHints.length, advanceStep]);

    // 重置演示：重建场景运行时（确定初态、清空违规与计分、重排事件定时器），并复位前端演示状态
    const handleResetDemo = useCallback(() => {
        setAutoPlay(false);
        executingRef.current = false;
        const bridge = getSimBridge();
        void bridge.resetScenario().then((scenario) => {
            if (scenario) {
                operationIdRef.current = 0;
                setOperationHistory([]);
                setStateChanges([]);
                setLastAction(null);
                loadScenarioToStore(scenario);
                syncFromEngine(bridge.getState());
                setSources(bridge.getState().sources);
                setGen(bridge.getState().gen);
                toast.success('场景已重置');
            }
        });
    }, [loadScenarioToStore, syncFromEngine, toast]);


    // 获取分数样式
    const getScoreClass = () => {
        if (score >= 90) return 'perfect';
        if (score >= 70) return 'good';
        if (score >= 50) return 'warning';
        return 'fail';
    };

    if (isLoading) {
        return (
            <div className="loading-container">
                <div className="loading-spinner" />
                <p>正在加载 3D 配电室场景...</p>
            </div>
        );
    }

    return (
        <div className="training-page training-3d enhanced">
            {/* Header - 顶部状态栏 */}
            <header className="training-header">
                <div className="header-left">
                    <Link to="/" className="back-link">← 返回</Link>
                    <h1>{scenario?.name || '3D 配电室仿真'}</h1>
                    <span className={`mode-badge ${mode}`}>
                        {mode === 'demo' && <><Monitor size={14} style={{ marginRight: 4 }} />演示</>}
                        {mode === 'practice' && <><Gamepad2 size={14} style={{ marginRight: 4 }} />练习</>}
                        {mode === 'exam' && <><FileEdit size={14} style={{ marginRight: 4 }} />考核</>}
                    </span>
                </div>
                <div className="header-center">
                    {/* 最后操作提示 */}
                    <AnimatePresence>
                        {lastAction && lastAction.recent === true && (
                            <motion.div
                                className="last-action-hint"
                                initial={{ opacity: 0, y: -10 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -10 }}
                            >
                                <span className="action-device">{lastAction.deviceId}</span>
                                <span className="action-type">{getActionText(lastAction.type)}</span>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
                <div className="header-right">
                    <div className={`score-badge ${getScoreClass()}`}>
                        ⭐ {score}分
                    </div>
                    {violations.length > 0 && (
                        <div className="violations-badge">
                            <AlertTriangle size={14} style={{ marginRight: 4 }} />{violations.length}
                        </div>
                    )}
                </div>
            </header>

            {/* 顶部状态栏 - 显示实时仿真数据 */}
            <div className="top-status-bar">
                <HMIPanel
                    nodes={nodes}
                    breakers={breakers}
                    switches={switches}
                    ats={ats}
                    sources={sources}
                    gen={gen}
                    horizontal={true}
                />
            </div>

            {/* Main Content - 两栏布局 */}
            <div className="training-content-enhanced">
                {/* 左侧 - 操作步骤指引 */}
                <aside className="left-panel">
                    <div className="panel-header">
                        <h2><ClipboardList size={18} style={{ marginRight: 6, verticalAlign: 'middle' }} />操作步骤</h2>
                        <span className="step-progress">{currentStep + 1}/{scriptHints.length}</span>
                    </div>
                    <div className="steps-container">
                        {scriptHints.map((hint, idx) => (
                            <motion.div
                                key={hint.step}
                                className={`step-card ${idx < currentStep ? 'completed' : idx === currentStep ? 'active' : 'pending'}`}
                                initial={{ opacity: 0, x: -20 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: idx * 0.05 }}
                            >
                                <div className="step-number">
                                    {idx < currentStep ? <Check size={14} /> : hint.step}
                                </div>
                                <div className="step-content">
                                    <p className="step-text">{hint.text}</p>
                                    {hint.device && (
                                        <span className="step-device"><Target size={14} style={{ marginRight: 4, verticalAlign: 'middle' }} />设备: <strong>{hint.device}</strong></span>
                                    )}
                                    {hint.action && (
                                        <span className="step-action"><Zap size={14} style={{ marginRight: 4, verticalAlign: 'middle' }} />操作: <strong>{getActionText(hint.action)}</strong></span>
                                    )}
                                    {/* 子步骤详情 - 仅当前步骤展开显示 */}
                                    {idx === currentStep && hint.subSteps && hint.subSteps.length > 0 && (
                                        <div className="sub-steps">
                                            <span className="sub-steps-label"><ClipboardCheck size={14} style={{ marginRight: 4, verticalAlign: 'middle' }} />详细步骤:</span>
                                            <ol className="sub-steps-list">
                                                {hint.subSteps.map((sub, subIdx) => (
                                                    <li key={subIdx} className="sub-step-item">
                                                        <span className="sub-device">{sub.device}</span>
                                                        <span className="sub-action">{sub.label || sub.action}</span>
                                                    </li>
                                                ))}
                                            </ol>
                                        </div>
                                    )}
                                </div>
                            </motion.div>
                        ))}
                    </div>

                    {/* 目标列表 */}
                    <div className="objectives-section">
                        <h3><Target size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />目标</h3>
                        {objectives.map((obj) => (
                            <div key={obj.id} className={`objective-row ${obj.completed ? 'done' : ''}`}>
                                <span className="obj-check">{obj.completed ? <CheckCircle size={16} /> : <Circle size={16} />}</span>
                                <span className="obj-text">{obj.note}</span>
                            </div>
                        ))}
                    </div>

                    {/* 演示控制面板 - 仅在 Demo 模式显示 */}
                    {mode === 'demo' && (
                        <div className="demo-controls">
                            <h3><Clapperboard size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />演示控制</h3>
                            <div className="demo-buttons">
                                <button
                                    className={`demo-btn ${autoPlay ? 'active' : ''}`}
                                    onClick={toggleAutoPlay}
                                >
                                    {autoPlay ? <><Pause size={14} style={{ marginRight: 4 }} />暂停</> : <><Play size={14} style={{ marginRight: 4 }} />自动播放</>}
                                </button>
                                <button
                                    className="demo-btn"
                                    onClick={handleNextStep}
                                    disabled={autoPlay || currentStep >= scriptHints.length - 1}
                                >
                                    <SkipForward size={14} style={{ marginRight: 4 }} />下一步
                                </button>
                            </div>
                            <div className="speed-control">
                                <span className="speed-label">速度:</span>
                                <div className="speed-buttons">
                                    {(['slow', 'normal', 'fast'] as const).map(speed => (
                                        <button
                                            key={speed}
                                            className={`speed-btn ${demoSpeed === speed ? 'active' : ''}`}
                                            onClick={() => setDemoSpeed(speed)}
                                        >
                                            {speed === 'slow' ? <Turtle size={14} /> : speed === 'normal' ? <PersonStanding size={14} /> : <Rocket size={14} />}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <button className="demo-btn reset" onClick={handleResetDemo}>
                                <RotateCcw size={14} style={{ marginRight: 4 }} />重置
                            </button>
                        </div>
                    )}

                    {/* 复盘导出：结构化会话记录（I6-02c） */}
                    <div className="report-actions" style={{ margin: '8px 0' }}>
                        <button
                            className="sim-btn info"
                            onClick={async () => {
                                try {
                                    const scenario = scenarioRef.current;
                                    const report = {
                                        exportedAt: new Date().toISOString(),
                                        scenarioId,
                                        scenarioName: scenario?.name,
                                        mode,
                                        score,
                                        violations,
                                        objectives: objectives.map(o => ({ id: o.id, type: o.type, completed: o.completed, note: o.note })),
                                        operationHistory,
                                        stateChanges: stateChanges.slice(-30),
                                    };
                                    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = `training-report-${scenarioId}-${Date.now()}.json`;
                                    a.click();
                                    URL.revokeObjectURL(url);
                                    toast.success('复盘报告已导出');
                                } catch {
                                    toast.error('导出失败（会话不受影响）');
                                }
                            }}
                        >
                            <FileEdit size={14} style={{ marginRight: 4 }} />导出复盘报告
                        </button>
                    </div>

                    {/* 快捷模拟按钮（教员工具：考核模式隐藏，核心同时拒绝注入命令） */}
                    <div className="simulation-buttons" style={mode === 'exam' ? { display: 'none' } : undefined}>
                        <button
                            className="sim-btn danger"
                            onClick={() => {
                                const bridge = getSimBridge();
                                bridge.simulateUtilityLoss('BOTH');
                                toast.warning('市电双路失压！', '模拟故障');
                            }}
                        >
                            <Zap size={14} style={{ marginRight: 4 }} />模拟双路失电
                        </button>
                        <button
                            className="sim-btn success"
                            onClick={() => {
                                const bridge = getSimBridge();
                                bridge.simulateGeneratorStart();
                                toast.info('柴油发电机启动中...', '应急响应');
                            }}
                        >
                            <Battery size={14} style={{ marginRight: 4 }} />启动发电机
                        </button>
                        <button
                            className="sim-btn info"
                            onClick={() => {
                                const bridge = getSimBridge();
                                bridge.simulateUtilityRestore('BOTH');
                                toast.success('市电已恢复！', '模拟恢复');
                            }}
                        >
                            <Plug size={14} style={{ marginRight: 4 }} />恢复市电
                        </button>
                    </div>

                    {/* 操作历史记录面板 */}
                    <OperationHistory operations={operationHistory} maxItems={10} />
                </aside>

                {/* 中间 - 3D 场景 */}
                <main className="center-panel">
                    <SubstationScene3D
                        nodes={nodes}
                        breakers={breakers}
                        switches={switches}
                        ats={ats}
                        selectedDeviceId={selectedDeviceId}
                        onDeviceSelect={selectDevice}
                        onAction={handleAction}
                        currentStepDevice={scriptHints[currentStep]?.device || null}
                        currentStepAction={scriptHints[currentStep]?.action || null}
                        demoMode={mode === 'demo'}
                    />

                    {/* 3D 控制提示 */}
                    <div className="scene-hint">
                        <Mouse size={14} style={{ marginRight: 4, verticalAlign: 'middle' }} />左键旋转 | 右键平移 | 滚轮缩放 | 点击设备操作
                    </div>
                </main>
            </div>

            {/* 状态变化提示 - 2秒后自动变绿色，×关闭删除 */}
            <StateChangeAlert
                changes={stateChanges}
                onDismiss={handleDismissChange}
                onComplete={handleCompleteChange}
                autoCompleteDelay={2000}
            />

            {/* 演示模式教学提示 */}
            {mode === 'demo' && scriptHints[currentStep] && (
                <DemoHintOverlay
                    deviceId={scriptHints[currentStep]?.device || ''}
                    deviceLabel={scriptHints[currentStep]?.text || ''}
                    actionType={scriptHints[currentStep]?.action || 'OPEN'}
                    stepNumber={currentStep + 1}
                    totalSteps={scriptHints.length}
                    visible={showDemoHint}
                />
            )}
        </div>
    );
}
