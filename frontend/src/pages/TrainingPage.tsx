import {useInspectionFocus,clearInspectionFocus} from '../store/inspectionFocus';
import {TeachingMeasurementsPanel} from '../components/diagnostics/TeachingMeasurementsPanel';
import {CaseDiagnosticWorkspace} from '../components/diagnostics/CaseDiagnosticWorkspace';
import { preloadSounds } from '../animation/animationPrimitives';
import type { SafetyAction, SafetyActionPreview, SafetyRuntimeView, ActionResult as CoreActionResult, CourseView, SessionInput } from 'lv-switchgear-sim-core';
/**
 * 配电室倒闸仿真系统 - 增强版3D训练页面
 * 实时展示开关变化、线路变化、数据变化
 */

import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Monitor, Gamepad2, FileEdit, AlertTriangle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useSimStore, useToast, useUIStore } from '../store';
import { getSimBridge, initSimBridge } from '../bridge';
const SubstationScene3D=lazy(()=>import('../components/topology/SubstationScene3D').then(module=>({default:module.SubstationScene3D})));
import { HMIPanel } from '../components/hmi';
import '../components/topology/topology.css';
import '../components/hmi/HMIPanel.css';
import './training3d.css';
import type { Scenario } from '../types';
import './pages.css';
import './workbench.css';
import { PowerAreas } from '../components/hmi/PowerAreas';
import { useTrainingFeedback } from '../hooks/useTrainingFeedback';
import { CurrentOperationGuide } from '../components/training/CurrentOperationGuide';
import { currentInstruction, instructionDevice, instructionHighlight } from '../components/training/operationGuidance';
import type { DemoStepInstruction } from '../components/topology/demoFocus';
import { TaskPanel } from '../components/training/TaskPanel';
import { ReviewPanel } from '../components/training/ReviewPanel';
import { useSafetyWorkspace } from '../hooks/useSafetyWorkspace';
import { FivePreventionPanel } from '../components/safety/FivePreventionPanel';
import { SafetyReasonList } from '../components/safety/SafetyReasonList';
import { SafetyTopologyPanel } from '../components/safety/SafetyTopologyPanel';
import { SessionTools } from '../components/hmi/SessionTools';

export function TrainingPage() {
    const { scenarioId } = useParams<{ scenarioId: string }>();
    const [searchParams] = useSearchParams();
    const requestedMode = searchParams.get('mode');
    const mode = requestedMode === 'demo' || requestedMode === 'exam' ? requestedMode : 'practice';

    const [modelSceneId,setModelSceneId]=useState<string|null>(null);
    const [sidebarTab, setSidebarTab] = useState<'task' | 'monitor' | 'history' | 'tools'>('task');
    const [isLoading, setIsLoading] = useState(true);
    const [scenario, setScenario] = useState<Scenario | null>(null);
    const [sources, setSources] = useState({ utilityA_ok: true, utilityB_ok: true });
    const [gen, setGen] = useState({ running: false, ready: false });

    // Auto/Manual demo control
    const [courseView, setCourseView] = useState<CourseView | null>(null);
    const [displayCourseView, setDisplayCourseView] = useState<CourseView | null>(null);
    const [demoHolding, setDemoHolding] = useState(false);
    const displayCourseRef = useRef<CourseView | null>(null);
    const [demoSpeed, setDemoSpeed] = useState<'slow' | 'normal' | 'fast'>('normal');
    const [skipNotice, setSkipNotice] = useState<{ id: string; index: number; total: number; title: string; generator: boolean; count: number } | null>(null);
    const seenStepsRef = useRef<Set<string>>(new Set());
    const completedStepsRef = useRef<string[]>([]);
    const skipDismissRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [guideRequest,setGuideRequest]=useState<{deviceId:string;sequence:number}>();
    const [sessionPaused, setSessionPaused] = useState(false);
    useEffect(() => {
        const bridge = getSimBridge();
        return bridge.subscribe(() => setSessionPaused(bridge.isPaused()));
    }, []);

    useEffect(() => { preloadSounds().catch(() => { /* 音效不可用不影响训练 */ }); }, []);

    // Store hooks
    const {
        breakers,
        switches,
        ats,
        nodes,
        scriptHints,
        objectives,
        score,
        violations,
        selectedDeviceId,
        syncFromEngine,
        selectDevice,
        loadScenario: loadScenarioToStore,
        updateObjective,
        setScore,
    } = useSimStore(useShallow(state => ({
        breakers: state.breakers,
        switches: state.switches,
        ats: state.ats,
        nodes: state.nodes,
        scriptHints: state.scriptHints,
        objectives: state.objectives,
        score: state.score,
        violations: state.violations,
        selectedDeviceId: state.selectedDeviceId,
        syncFromEngine: state.syncFromEngine,
        selectDevice: state.selectDevice,
        loadScenario: state.loadScenario,
        updateObjective: state.updateObjective,
        setScore: state.setScore,
    })));

    const { workspace: safetyWorkspace, dispatch: dispatchSafety, preview: previewSafety } = useSafetyWorkspace(selectedDeviceId ?? '');
    const inspectionFocus=useInspectionFocus();
    useEffect(()=>{
      if(!inspectionFocus)return;
      if(inspectionFocus.epoch!==safetyWorkspace.epoch || inspectionFocus.deviceId!==selectedDeviceId){clearInspectionFocus();return;}
    },[inspectionFocus,safetyWorkspace.epoch,selectedDeviceId]);
    const visibleSidebarTab=inspectionFocus?.kind!=='DIAGNOSTIC'&&inspectionFocus?.epoch===safetyWorkspace.epoch&&inspectionFocus.deviceId===selectedDeviceId?'tools':sidebarTab;
    const [safetyPreview, setSafetyPreview] = useState<{ epoch: string; deviceId: string; runtime: SafetyRuntimeView; preview: SafetyActionPreview } | null>(null);
    const [safetyFeedback, setSafetyFeedback] = useState<{ epoch: string; deviceId: string; result: CoreActionResult; sequence:number } | null>(null);

    useEffect(() => {
        const bridge = getSimBridge();
        const refresh = () => {
            const view = bridge.getCourseView(); setCourseView(view);
            if (view) {
                const store = useSimStore.getState();
                if (store.currentStep !== view.stepIndex) store.setCurrentStep(view.stepIndex);
            }
        };
        return bridge.subscribe(refresh);
    }, []);

    // 切换课程时清空上一课的“已见/已跳过”记录，避免新课程第一课误报跳过。
    useEffect(() => {
        let cancelled = false;
        queueMicrotask(() => { if (cancelled) return; if (skipDismissRef.current) { clearTimeout(skipDismissRef.current); skipDismissRef.current = null; } autoWorkspaceRef.current = ''; seenStepsRef.current = new Set(); completedStepsRef.current = []; setSkipNotice(null); });
        return () => { cancelled = true; if (skipDismissRef.current) { clearTimeout(skipDismissRef.current); skipDismissRef.current = null; } };
    }, [scenarioId]);

    // 示范旁白与镜头同步：动作提交后先保留上一动作的文字/高亮约 0.7 秒，
    // 让观众看清刚发生的画面，再把镜头和下一步说明一起推进。练习/考核不延迟。
    useEffect(() => {
        let cancelled = false;
        const apply = (view: CourseView | null, holding: boolean) => {
            queueMicrotask(() => {
                if (cancelled) return;
                displayCourseRef.current = view; setDisplayCourseView(view); setDemoHolding(holding);
            });
        };
        if (!courseView) { apply(null, false); return () => { cancelled = true; }; }
        const previous = displayCourseRef.current;
        const instructionChanged = !!previous && previous.instructionId !== courseView.instructionId;
        const hold = mode === 'demo' && demoSpeed !== 'fast' && courseView.playing && !courseView.complete && !courseView.failure && instructionChanged;
        if (!hold) { apply(courseView, false); return () => { cancelled = true; }; }
        queueMicrotask(() => { if (!cancelled) setDemoHolding(true); });
        const timer = window.setTimeout(() => {
            if (cancelled) return;
            displayCourseRef.current = courseView; setDisplayCourseView(courseView); setDemoHolding(false);
        }, 700);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [courseView, mode, demoSpeed]);

    // 课程执行器会在条件已满足时直接完成步骤（S3 油机步骤、纯验证步骤）；
    // 这里只做演示提示，不伪造动作，也不改变内核评分。
    useEffect(() => {
        let cancelled = false;
        queueMicrotask(() => {
            if (cancelled || !displayCourseView || !scenario?.course) return;
            const current = displayCourseView.stepId;
            if (current) seenStepsRef.current.add(current);
            const completed = displayCourseView.completedStepIds;
            const previous = completedStepsRef.current;
            const newlyCompleted = completed.filter(id => !previous.includes(id));
            completedStepsRef.current = completed;
            const skipped = newlyCompleted
                .filter(id => !seenStepsRef.current.has(id))
                .map(id => {
                    const index = scenario.course!.steps.findIndex(step => step.id === id);
                    const step = index >= 0 ? scenario.course!.steps[index] : undefined;
                    return { id, index, title: step?.title ?? id, generator: !!step?.instructions.some(item => item.input?.kind === 'START_GENERATOR') };
                });
            if (!skipped.length) return;
            for (const item of skipped) seenStepsRef.current.add(item.id);
            const last = skipped[skipped.length - 1];
            setSkipNotice({ ...last, total: scenario.course!.steps.length, count: skipped.length });
            if (skipDismissRef.current) clearTimeout(skipDismissRef.current);
            skipDismissRef.current = setTimeout(() => { skipDismissRef.current = null; setSkipNotice(null); }, 6000);
        });
        return () => { cancelled = true; };
    }, [displayCourseView, scenario?.course]);

    const { lastAction, operationHistory, stateChanges, handleAction, handleDismissChange, handleCompleteChange, resetFeedback, getActionText } = useTrainingFeedback(breakers, nodes, isLoading);

    const toast = useToast();

    const handleSafetyAction = useCallback((action: SafetyAction) => {
        const result = dispatchSafety(action);
        setSafetyFeedback(previous=>({ epoch: safetyWorkspace.epoch, deviceId: selectedDeviceId ?? '', result,sequence:(previous?.sequence??0)+1 }));
        if (!result.success) toast.error(result.error || '五防操作被拒绝');
        else if (!result.noChange) toast.success('五防操作已由内核提交');
    }, [dispatchSafety, safetyWorkspace.epoch, selectedDeviceId, toast]);
    const visibleSafetyFeedback = safetyFeedback?.epoch === safetyWorkspace.epoch && safetyFeedback.deviceId === selectedDeviceId ? safetyFeedback.result : null;

    const handleSafetyPreview = useCallback((action: SafetyAction) => {
        setSafetyPreview({ epoch: safetyWorkspace.epoch, deviceId: selectedDeviceId ?? '', runtime: safetyWorkspace.runtime, preview: previewSafety(action) });
    }, [previewSafety, safetyWorkspace.epoch, safetyWorkspace.runtime, selectedDeviceId]);
    const visibleSafetyPreview = safetyPreview?.epoch === safetyWorkspace.epoch && safetyPreview.deviceId === selectedDeviceId && safetyPreview.runtime === safetyWorkspace.runtime ? safetyPreview.preview : null;

    // 初始化仿真
    useEffect(() => {
        let unsubscribe: (() => void) | null = null;
        let cancelled = false;

        const init = async () => {
            try {
                setIsLoading(true);
                const bridge = await initSimBridge();
                if (cancelled) return;
                resetFeedback();

                // 订阅状态变化，保存 unsubscribe 函数
                unsubscribe = bridge.subscribe((state) => {
                    syncFromEngine(state);
                    setSources(state.sources);
                    setGen(state.gen);
                    setScore(bridge.getScore());
                });

                // 加载场景
                if (scenarioId) {
                    const loadedScenario = await bridge.loadScenario(scenarioId, mode);
                    if (cancelled) return;
                    setGuideRequest(undefined);
                    setScenario(loadedScenario);
                    if(mode==='demo'){setDemoSpeed('normal');bridge.courseControl('SET_DELAY',1800);}
                    loadScenarioToStore(loadedScenario);
                    const initialState = bridge.getReadonlyState();
                    resetFeedback(initialState);
                    selectDevice(null);
                    syncFromEngine(initialState);
                    setSources(initialState.sources);
                    setGen(initialState.gen);
                }

                setIsLoading(false);
            } catch (error) {
                if (cancelled) return;
                console.error('初始化失败:', error);
                toast.error('仿真系统初始化失败');
                setIsLoading(false);
            }
        };

        init();

        // Cleanup: 取消订阅 + 清理定时器 + 停止场景运行时（旧定时器不得影响下一个场景）
        return () => {
            cancelled = true;
            if (unsubscribe) {
                unsubscribe();
            }
            getSimBridge().stopScenario();
            useUIStore.getState().clearToasts();
        };
    }, [scenarioId, mode, loadScenarioToStore, setScore, syncFromEngine, toast, selectDevice, resetFeedback]);

    // 失焦或页面隐藏时暂停；恢复必须由用户明确继续，不让旧延迟动作在后台提交。
    useEffect(() => {
        const suspend = () => {
            const bridge = getSimBridge();
            if (!bridge.getCurrentScenarioId() || bridge.isPaused()) return;
            bridge.pause();
        };
        const visibility = () => { if (document.hidden) suspend(); };
        window.addEventListener('blur', suspend);
        document.addEventListener('visibilitychange', visibility);
        return () => { window.removeEventListener('blur', suspend); document.removeEventListener('visibilitychange', visibility); };
    }, []);

    // 目标由场景内核统一评估，包括来源、前置阶段和达成锁存。
    useEffect(() => {
        const results = getSimBridge().getObjectiveResults();
        results.forEach(result => {
            const obj = objectives.find(candidate => candidate.id === result.id);
            if (!obj || obj.completed === result.passed) return;
            updateObjective(obj.id, result.passed);
            if (mode !== 'demo' && result.passed && obj.type !== 'NO_RULE_VIOLATION') {
                toast.success(`目标完成: ${obj.note}`);
            }
        });
    }, [nodes, breakers, switches, ats, violations, objectives, updateObjective, toast, mode]);

    // 重置演示：重建场景运行时（确定初态、清空违规与计分、重排事件定时器），并复位前端演示状态
    const handleResetDemo = useCallback(() => {
        const bridge = getSimBridge();
        void bridge.resetScenario().then((scenario) => {
            if (scenario) {
                setGuideRequest(undefined);
                autoWorkspaceRef.current = '';
                seenStepsRef.current = new Set();
                completedStepsRef.current = [];
                if (skipDismissRef.current) { clearTimeout(skipDismissRef.current); skipDismissRef.current = null; }
                setSkipNotice(null);
                if(mode==='demo'){setDemoSpeed('normal');bridge.courseControl('SET_DELAY',1800);}
                const state = bridge.getReadonlyState();
                resetFeedback(state);
                loadScenarioToStore(scenario);
                syncFromEngine(state);
                setSources(state.sources);
                setGen(state.gen);
                toast.success('场景已重置');
            }
        });
    }, [loadScenarioToStore, syncFromEngine, toast, resetFeedback, mode]);


    // 当前步骤的全部指令（含独立检查）；三维悬浮编号只取其中有实体动作的项。
    const demoStepInstructions = useMemo<DemoStepInstruction[]>(() => {
        const step = scenario?.course?.steps.find(item => item.id === displayCourseView?.stepId);
        return (step?.instructions ?? []).map((instruction, index) => {
            const input = instruction.input;
            if (input?.kind !== 'COMMAND') return { id: instruction.id, index };
            return { id: instruction.id, index, action: instructionHighlight(input), deviceId: instructionDevice(input, displayCourseView?.deviceId) ?? null };
        });
    }, [scenario, displayCourseView]);

    const guidedInput = currentInstruction(displayCourseView, scenario?.course)?.input;
    const currentTeachingVisual = useMemo(() => scenario?.scriptHints.find(hint => hint.courseStepId === displayCourseView?.stepId)?.visual ?? null,
        [scenario, displayCourseView?.stepId]);
    const currentTeachingVisualDevice = useMemo(() => {
        if (!currentTeachingVisual) return null;
        if ('deviceId' in currentTeachingVisual) return currentTeachingVisual.deviceId ?? null;
        if (currentTeachingVisual.kind === 'BUS_DEAD_VERIFY') return '1AA0';
        return null;
    }, [currentTeachingVisual]);
    const workspaceDeviceId = instructionDevice(guidedInput, displayCourseView?.deviceId);
    const virtualDeviceId = workspaceDeviceId && /^V(BR|LOAD)_/.test(workspaceDeviceId) ? workspaceDeviceId : null;
    const workspaceKind = mode !== 'demo' ? 'device' : virtualDeviceId ? 'virtual' : guidedInput?.kind === 'SUBMIT_CHECK' ? 'check' : guidedInput?.kind === 'SERVICE_CONFIRM' || guidedInput?.kind === 'SERVICE_RESTART' ? 'service' : 'device';
    const locateOperation = (input?: SessionInput) => {
        clearInspectionFocus();
        const deviceId=instructionDevice(input,displayCourseView?.deviceId);
        const safetyTarget=!!deviceId && safetyWorkspace.runtime.deviceIds.includes(deviceId);
        if(input?.kind==='COMMAND' && deviceId) {
            setModelSceneId(scenario?.id??null);
            setGuideRequest(previous=>({deviceId,sequence:(previous?.sequence??0)+1}));
            if(safetyTarget)setSidebarTab('tools');
            return;
        }
        const service=input?.kind==='SERVICE_CONFIRM'||input?.kind==='SERVICE_RESTART';
        setSidebarTab(service?'monitor':'task');
        if(input?.kind==='DIAGNOSTIC'||input?.kind==='CASE_DIAGNOSTIC'||input?.kind==='TEACHING_OBSERVE'||input?.kind==='TEACHING_SETTING')setModelSceneId(null);
        requestAnimationFrame(()=>{
            const target=input?.kind==='SUBMIT_CHECK'?document.querySelector<HTMLElement>(`[data-check-id="${CSS.escape(input.checkId)}"]`):service?document.querySelector<HTMLElement>(`[data-service-id="${CSS.escape(input.serviceId)}"]`):document.querySelector<HTMLElement>('.task-panel .step-card.active');
            target?.scrollIntoView({block:'nearest',behavior:'auto'});
            target?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});
        });
    };
    // 演示到独立检查/物业服务时，自动把左侧工作区切到能看见对应行的页并滚动定位。
    // 只对演示模式生效；虚拟支路由右侧专用卡片承担，不在这里抢镜头。
    const locateOperationRef = useRef(locateOperation);
    useEffect(() => { locateOperationRef.current = locateOperation; });
    const autoWorkspaceRef = useRef('');
    useEffect(() => {
        if (mode !== 'demo' || !guidedInput) return;
        if (guidedInput.kind !== 'SUBMIT_CHECK' && guidedInput.kind !== 'SERVICE_CONFIRM' && guidedInput.kind !== 'SERVICE_RESTART') return;
        const key = displayCourseView?.instructionId ?? `${displayCourseView?.stepId ?? ''}/${guidedInput.kind}`;
        let cancelled = false;
        queueMicrotask(() => {
            if (cancelled || autoWorkspaceRef.current === key) return;
            autoWorkspaceRef.current = key;
            locateOperationRef.current(guidedInput);
        });
        return () => { cancelled = true; };
    }, [mode, displayCourseView?.instructionId, displayCourseView?.stepId, guidedInput]);

    const guideControl=(action:'PLAY'|'PAUSE'|'ADVANCE')=>{
        try {getSimBridge().courseControl(action);} catch(error){toast.error(error instanceof Error?error.message:'演示控制失败');}
    };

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
                        {mode==='exam'&&!getSimBridge().isComplete()?'考核进行中':mode==='demo'?'示范操作 · 不计考试':scenario?.teachingMeasurements?.enabled && !scenario.course ? '模型实验 · 不计考核分' : `⭐ ${score}分`}
                    </div>
                    {violations.length > 0 && (
                        <div className="violations-badge">
                            <AlertTriangle size={14} style={{ marginRight: 4 }} />{violations.length}
                        </div>
                    )}
                </div>
            </header>

            {sessionPaused && <div className="session-pause-banner" role="status">
                <span>会话已暂停，动作和计时已停止。</span>
                <button onClick={() => getSimBridge().resume()}>继续训练</button>
            </div>}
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
                    <div className="workspace-heading"><span>训练工作台</span><span className="workspace-caption">倒闸仿真</span></div>
                    <div className="workspace-tabs" role="tablist" aria-label="训练工作区">
                        {([['task', '任务'], ['monitor', '监测'], ['history', '记录'], ['tools', '工具']] as const).map(([id, title]) => (
                            <button key={id} role="tab" id={`tab-${id}`} aria-selected={visibleSidebarTab === id}
                                aria-controls={`workspace-${id}`} onClick={() => {clearInspectionFocus();setSidebarTab(id);}}>{title}</button>
                        ))}
                    </div>
                    <div className="workspace-scroll">
                    <section id="workspace-task" role="tabpanel" aria-labelledby="tab-task" hidden={visibleSidebarTab !== 'task'}>
                        {scenario?.diagnosticCase && !scenario.course ? <p className="workspace-note">本课通过中央材料工作台阅读报告、比较证据并提交交接结论，不使用自动倒闸步骤。</p> : scenario?.teachingMeasurements?.enabled && !scenario.course ? <p className="workspace-note">模型实验不设课程通关分数。记录观测后可切换电路操作，比较四区温度和历史；需要保存或恢复时进入工具。</p> : <TaskPanel scenarioId={scenarioId ?? ''} mode={mode} hints={scriptHints} objectives={objectives} course={displayCourseView} definition={scenario?.course} onReset={handleResetDemo} speed={demoSpeed} onSpeedChange={setDemoSpeed} />}
                    </section>
                    <section id="workspace-monitor" role="tabpanel" aria-labelledby="tab-monitor" hidden={visibleSidebarTab !== 'monitor'}>
                        <PowerAreas nodes={nodes} gen={gen} />
                        <p className="workspace-note">电源与母线状态来自仿真内核，电气读数为教学示意值。</p>
                        <HMIPanel nodes={nodes} breakers={breakers} switches={switches} ats={ats} sources={sources} gen={gen} />
                        <SessionTools view="services" scenarioId={scenarioId ?? ''} mode={mode} onStopDemo={() => getSimBridge().courseControl('PAUSE')} />
                    </section>
                    <section id="workspace-history" role="tabpanel" aria-labelledby="tab-history" hidden={visibleSidebarTab !== 'history'}>
                        <ReviewPanel active={visibleSidebarTab === 'history'} view="history" scenarioId={scenarioId ?? ''} mode={mode} operations={operationHistory} changes={stateChanges}
                            onDismissChange={handleDismissChange} onCompleteChange={handleCompleteChange} />
                    </section>
                    <section id="workspace-tools" role="tabpanel" aria-labelledby="tab-tools" hidden={visibleSidebarTab !== 'tools'}>
                        <section aria-label="五防教学工作区">
                            <h3>五防教学</h3>
                            {safetyWorkspace.runtime.enabled && <label>虚拟教学柜<select aria-label="选择五防教学柜" value={safetyWorkspace.runtime.deviceIds.includes(selectedDeviceId ?? '') ? selectedDeviceId ?? '' : ''}
                                onChange={event => selectDevice(event.target.value || null)}><option value="">选择教学柜</option>
                                {safetyWorkspace.runtime.deviceIds.map(id => <option key={id} value={id}>{safetyWorkspace.definition?.devices.find(device => device.id === id)?.label ?? id} · {id}</option>)}</select></label>}
                            {visibleSafetyFeedback && <p className="safety-action-feedback" role="status" data-safety-feedback-sequence={safetyFeedback?.sequence} data-safety-feedback-status={visibleSafetyFeedback.status}>最近提交结果：{visibleSafetyFeedback.error || (visibleSafetyFeedback.noChange ? '状态无变化' : visibleSafetyFeedback.success ? '内核已提交' : '操作被拒绝')}</p>}
                            <FivePreventionPanel definition={safetyWorkspace.definition} safety={safetyWorkspace.runtime.state}
                                topologyView={safetyWorkspace.runtime.topology} evaluation={visibleSafetyFeedback?.safety}
                                deviceId={selectedDeviceId} actions={safetyWorkspace.actions} busy={safetyWorkspace.busy} readOnly={safetyWorkspace.paused || isLoading} onAction={handleSafetyAction} onPreview={handleSafetyPreview} />
                            {visibleSafetyPreview && <section aria-label="选择动作的只读预演"><h3>只读预演（未提交）</h3>
                                <p>{visibleSafetyPreview.result.error || (visibleSafetyPreview.result.success && visibleSafetyPreview.result.allowed ? '当前预检允许；实际提交仍重新检查。' : '当前预检拒绝。')}</p>
                                {visibleSafetyPreview.unavailableReason && <p role="status">不可预演：{visibleSafetyPreview.unavailableReason}</p>}
                                <SafetyReasonList evaluation={visibleSafetyPreview.result.safety} />
                            </section>}
                            {safetyWorkspace.runtime.enabled && <SafetyTopologyPanel actual={visibleSafetyPreview?.actual ?? safetyWorkspace.runtime.topology} candidate={visibleSafetyPreview?.candidate}
                                regionIds={safetyWorkspace.runtime.regionIds} regionDefinitions={safetyWorkspace.definition?.regions} />}
                        </section>
                        <ReviewPanel active={visibleSidebarTab === 'tools'} view="tools" scenarioId={scenarioId ?? ''} mode={mode} operations={operationHistory} changes={stateChanges}
                            onDismissChange={handleDismissChange} onCompleteChange={handleCompleteChange} />
                    </section>
                    </div>
                </aside>

                {/* 中间 - 3D 场景 */}
                <main className={`center-panel ${scenario?.teachingMeasurements?.enabled ? 'model-lab-main' : ''}`}>
                    {mode!=='exam' && currentTeachingVisual && <div className="teaching-visual-badge" data-visual-kind={currentTeachingVisual.kind} role="status">
                        教学演示：{{ CAPACITOR_OFF: '电容柜退出，等待放电', CAPACITOR_ON: '电容柜按功率因数投入', DRAWER_SHED: '切除 L2 大负荷', DRAWER_RESTORE: '分批恢复 L2 负荷', BUS_DEAD_VERIFY: '母线失压双确认', ATS_MANUAL: 'ATS 手动/旁路核对' }[currentTeachingVisual.kind]}
                    </div>}
                    {mode!=='exam' && <CurrentOperationGuide course={displayCourseView} definition={scenario?.course} paused={sessionPaused} onLocate={locateOperation} onControl={guideControl} />}
                    {mode==='demo' && (gen.running || gen.ready || skipNotice) && <div className="demo-status-strip" data-demo-status-strip>
                        {(gen.running || gen.ready) && <span className={`demo-generator-chip ${gen.ready?'ready':gen.running?'running':'standby'}`} data-demo-generator={gen.ready?'READY':gen.running?'RUNNING':'STANDBY'}>油机 · {gen.ready?'已就绪':gen.running?'启动中':'待命'}</span>}
                        {skipNotice && <div className="demo-skip-notice" role="status" data-demo-skip-step={skipNotice.id}>
                            <strong>步骤 {skipNotice.index+1}/{skipNotice.total} · {skipNotice.title}</strong>
                            <span>{skipNotice.generator?'油机启动/就绪已由场景自动流程完成；本步在到达前已满足，演示不等待。':'该步条件在到达前已满足，课程自动完成。'}{skipNotice.count>1?`（本次共 ${skipNotice.count} 步自动完成）`:''}</span>
                            <button type="button" onClick={()=>setSkipNotice(null)}>知道了</button>
                        </div>}
                    </div>}
                    {(scenario?.teachingMeasurements?.enabled || scenario?.diagnosticCase) && <div className="model-lab-toolbar" role="toolbar" aria-label="测量与电路视图"><button aria-pressed={modelSceneId!==scenario.id} onClick={()=>setModelSceneId(null)}>{scenario?.diagnosticCase?'资料报告':'测量读数'}</button><button aria-pressed={modelSceneId===scenario.id} onClick={()=>setModelSceneId(scenario.id)}>电路操作</button></div>}
                    <div className="training-main-content"><Suspense fallback={<p role="status">正在加载操作视图…</p>}>
                    {scenario?.diagnosticCase && modelSceneId!==scenario.id ? <CaseDiagnosticWorkspace key={`${scenario.id}/${getSimBridge().getDiagnosticSessionKey()}`} bridge={getSimBridge()} /> : scenario?.teachingMeasurements?.enabled && modelSceneId!==scenario.id ? <TeachingMeasurementsPanel bridge={getSimBridge()} /> : <SubstationScene3D
                        nodes={nodes}
                        breakers={breakers}
                        switches={switches}
                        ats={ats}
                        selectedDeviceId={selectedDeviceId}
                        onDeviceSelect={selectDevice}
                        onAction={handleAction}
                        teachingVisual={currentTeachingVisual}
                        currentStepDevice={currentTeachingVisualDevice || instructionDevice(guidedInput,displayCourseView?.deviceId) || null}
                        currentStepAction={instructionHighlight(guidedInput) || null}
                        currentStepInstructions={demoStepInstructions}
                        guideRequest={mode!=='exam'?guideRequest:undefined}
                        guideInstructionId={displayCourseView?.instructionId}
                        guideEnabled={mode!=='exam'}
                        hasOperationGuide={!!displayCourseView?.policy.hints&&!!scenario?.course}
                        demoMode={mode === 'demo'}
                        demoPlaying={!!courseView?.playing}
                        demoHolding={demoHolding}
                        demoSpeed={demoSpeed}
                        currentStepTitle={displayCourseView?.hint}
                        workspaceKind={workspaceKind}
                        virtualDeviceId={virtualDeviceId}
                        onOpenMonitor={() => { clearInspectionFocus(); setSidebarTab('monitor'); }}
                        safetyWorkspace={safetyWorkspace}
                        onSafetyAction={handleSafetyAction}
                    />}
                    </Suspense></div>
                </main>
            </div>


        </div>
    );
}
