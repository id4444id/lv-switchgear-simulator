import { useEffect, useRef } from 'react';
import { Check, CheckCircle, Circle, ClipboardList, Monitor, Pause, Play, RotateCcw, SkipForward, Target } from 'lucide-react';
import type { CourseView, CourseDefinition, SessionInput } from 'lv-switchgear-sim-core';
import type { ObjectiveStatus, ScriptHint } from '../../types';
import { getSimBridge } from '../../bridge';
import { useToast } from '../../store';
import { SessionTools } from '../hmi/SessionTools';
import { OP_LABELS } from '../hmi/reviewLabels';
import { DemoHintOverlay } from '../hmi/DemoHintOverlay';

export function TaskPanel({ scenarioId, mode, hints:legacyHints, objectives, course, definition, onReset, speed = 'normal', onSpeedChange }: {
    scenarioId: string; mode: 'demo' | 'practice' | 'exam'; hints: ScriptHint[]; objectives: ObjectiveStatus[];
    course: CourseView | null; definition?: CourseDefinition; onReset: () => void;
    /** 演示速度由页面持有，场景和按钮始终读同一个值。 */
    speed?: 'slow' | 'normal' | 'fast';
    onSpeedChange?: (speed: 'slow' | 'normal' | 'fast') => void;
}) {
    const hints=definition?.steps.map((step,index)=>({step:index+1,text:step.hint,courseStepId:step.id}))??legacyHints;
    const root = useRef<HTMLDivElement>(null);
    const toast = useToast();
    const describeInput = (input?: SessionInput): string => {
        if (!input) return '核对设备与供电条件';
        if(input.kind==='TEACHING_SETTING')return '执行本课已声明的虚拟模型操作，维修仍需许可与隔离';
        if(input.kind==='TEACHING_OBSERVE')return `记录教学测点 ${input.pointId}`;
        if(input.kind==='ADVANCE_TIME')return `观察 ${(input.durationMs/1000).toFixed(1)} 秒后的状态，期间仍执行到期事件`;
        if(input.kind==='CASE_DIAGNOSTIC')return input.operation==='READ'?'阅读并记录原始报告':'提交结构化报告判断';
        if (input.kind === 'COMMAND') {
            const action = input.action;
            const id = 'breakerId' in action ? action.breakerId : 'switchId' in action ? action.switchId : 'atsId' in action ? action.atsId : 'deviceId' in action ? action.deviceId : '';
            return `${id} ${OP_LABELS[action.type] ?? `未知操作（${action.type}）`}`;
        }
        if (input.kind === 'SUBMIT_CHECK') return `独立检查：${getSimBridge().getChecks().find(check => check.id === input.checkId)?.title ?? '确认当前条件'}`;
        if (input.kind === 'START_GENERATOR') return '请求发电机启动并等待就绪';
        if (input.kind === 'NOTIFY') return '提交课程通知';
        if (input.kind === 'SERVICE_CONFIRM' || input.kind === 'SERVICE_RESTART') return `${getSimBridge().getServices().find(service => service.branchId === input.serviceId)?.label ?? '物业服务'}：${input.kind === 'SERVICE_CONFIRM' ? '确认恢复条件' : '重启设备'}`;
        return '课程操作';
    };
    const current = hints.find(hint => hint.courseStepId === course?.stepId);
    useEffect(() => {
        const active = root.current?.querySelector<HTMLElement>('.step-card.active');
        const scroll = root.current?.closest<HTMLElement>('.workspace-scroll');
        if (active && scroll && !root.current?.closest('[hidden]')) scroll.scrollTop += active.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 20;
    }, [course?.stepId]);
    const control = (action: 'PLAY' | 'PAUSE' | 'ADVANCE' | 'SET_DELAY', delay?: number) => {
        try { getSimBridge().courseControl(action, delay); }
        catch (error) { toast.error(error instanceof Error ? error.message : '课程控制失败'); }
    };
    const setSpeed = (value: 'slow' | 'normal' | 'fast') => {
        onSpeedChange?.(value);
        control('SET_DELAY', value === 'slow' ? 2800 : value === 'fast' ? 250 : 1800);
    };
    return <div className="task-panel" ref={root}>
        <div className="task-heading"><h2><ClipboardList size={18} />操作步骤</h2>
            {mode !== 'exam' && <span className="step-progress">{(course?.stepIndex ?? 0) + 1}/{course?.totalSteps ?? hints.length}</span>}
        </div>
        {mode === 'exam' ? <p className="workspace-note">请根据作业目标自主完成操作。考核结束后可查看复盘。</p> : <div className="steps-container">
            {hints.map(hint => {
                const active = hint.courseStepId === course?.stepId;
                const completed = !!hint.courseStepId && !!course?.completedStepIds.includes(hint.courseStepId);
                return <article key={hint.courseStepId ?? hint.step} className={`step-card ${completed ? 'completed' : active ? 'active' : 'pending'}`} aria-current={active ? 'step' : undefined}>
                    <div className="step-number">{completed ? <Check size={14} /> : hint.step}</div>
                    <div className="step-content"><p className="step-text">{completed ? hint.text : active ? course?.hint ?? hint.text : '后续步骤（到达后显示）'}</p>
                        {active && course?.deviceId && <span className="step-device">当前对象：<strong>{course.deviceId}</strong></span>}
                        {active && <details key={course?.stepId} className="sub-steps" open><summary>查看动作与独立检查</summary>
                            <ol className="sub-steps-list">{definition?.steps.find(step => step.id === course?.stepId)?.instructions.map(instruction => <li key={instruction.id} aria-current={instruction.id===course?.instructionId?'step':undefined}>{describeInput(instruction.input)}</li>)}</ol>
                        </details>}

                    </div>
                </article>;
            })}
        </div>}
        <details className="objectives-section" open><summary><Target size={16} />作业目标 <span>{objectives.filter(objective => objective.completed).length}/{objectives.length}</span></summary>
            {objectives.map(objective => <div key={objective.id} className={`objective-row ${objective.completed ? 'done' : ''}`}>
                <span className="obj-check">{objective.completed ? <CheckCircle size={16} /> : <Circle size={16} />}</span><span className="obj-text">{objective.note}</span>
            </div>)}
        </details>
        {mode!=='demo' && definition?.steps.some(step=>step.instructions.some(instruction=>instruction.input?.kind==='START_GENERATOR')) && <section aria-label="发电机课程操作">
            <h3>发电机操作</h3>
            <p role="status">{getSimBridge().getReadonlyState().gen.ready?'发电机已就绪；负荷供电仍需核对ATS和母线状态':getSimBridge().getReadonlyState().gen.running?'发电机启动中，等待本课规定的就绪时序':'发电机待命'}</p>
            <button className="sim-btn info" data-legacy-start-generator disabled={getSimBridge().isPaused()||getSimBridge().getReadonlyState().gen.running} onClick={()=>{
                const result=getSimBridge().requestCourseGeneratorStart();
                if(!result.success)toast.error(result.error??'发电机启动请求未提交');else toast.success('启动请求已提交，等待发电机就绪');
            }}>按课程策略启动发电机</button>
        </section>}
        <SessionTools view="checks" scenarioId={scenarioId} mode={mode} onStopDemo={() => control('PAUSE')} />
        {mode === 'demo' && <>
            {current && <details className="teaching-note"><summary>当前操作说明</summary><DemoHintOverlay courseView={course}
                deviceId={course?.deviceId ?? ''} deviceLabel={current.text} actionType={course?.actionHint ?? ''}
                stepNumber={(course?.stepIndex ?? 0) + 1} totalSteps={course?.totalSteps ?? hints.length} visible={true} /></details>}
            <div className="demo-controls"><h3><Monitor size={16} />演示控制</h3>
                {course?.failure && <p role="alert">{course.failure}</p>}
                {course?.waitingReason && <p className="workspace-note">{course.waitingReason}</p>}
                <div className="demo-buttons"><button className={`demo-btn ${course?.playing ? 'active' : ''}`} onClick={() => control(course?.playing ? 'PAUSE' : 'PLAY')}>
                    {course?.playing ? <><Pause size={14} />暂停</> : <><Play size={14} />自动播放</>}</button>
                    <button className="demo-btn" disabled={course?.playing || course?.complete} onClick={() => control('ADVANCE')}><SkipForward size={14} />执行当前步骤</button>
                </div>
                <fieldset className="course-speed"><legend>演示速度</legend>{(['slow','normal','fast'] as const).map(value => <button key={value}
                    aria-label={{ slow: '慢速演示', normal: '正常速度演示', fast: '快速演示' }[value]} aria-pressed={speed === value}
                    onClick={() => setSpeed(value)}>
                    {{ slow: '慢', normal: '正常', fast: '快' }[value]}</button>)}</fieldset>
                <button className="demo-btn reset" onClick={() => {setSpeed('normal');onReset();}}><RotateCcw size={14} />重置</button>
            </div>
        </>}
    </div>;
}
