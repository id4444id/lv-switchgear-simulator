import { useEffect, useState } from 'react';
import type { TeachingObservationSample } from 'lv-switchgear-sim-core';
import './teachingMeasurements.css';
export interface TeachingMeasurementsBridge {
    getTeachingView(): Array<{ id: string; targetId: string; pointId: string; label?:string; status?:{quality:string;alarm?:boolean|null;fanDemand?:boolean|null;protectionDemand?:boolean|null;actualFanRunning?:boolean|null}; reading?: TeachingObservationSample; history: TeachingObservationSample[]; controls?:Array<{settingId:string;label:string;kind:string}>; loadResponse?: { profile: { minimumPu: number; holdMs: number; restart: 'MANUAL' | 'AUTOMATIC' }; status: LoadStatus; history: Array<{simTime: number; status: LoadStatus}> } }>;
    getTeachingWaits?():number[];
    advanceTeachingTime?(durationMs:number):{success:boolean;message?:string;error?:string};
    applyTeachingSetting?(modelId:string,settingId:string):{success:boolean;message:string};
    observeTeaching(pointId: string): { success: boolean; message: string };
    isPaused(): boolean;
}
type LoadStatus = 'HOLDING' | 'DROPPED' | 'PENDING_MANUAL_RESTART' | 'UNKNOWN';
const loadNames: Record<LoadStatus,string> = { HOLDING: '负荷保持', DROPPED: '负荷脱落', PENDING_MANUAL_RESTART: '待手动重启', UNKNOWN: '响应未知' };
const qualityNames = { VALID: '有效', UNKNOWN: '未知', FAILED: '测量失败', STALE: '已过时' };
function display(sample?: TeachingObservationSample): string {
    if (!sample || sample.quality !== 'VALID' || sample.value === null) return '未知';
    return `${typeof sample.value === 'number' ? sample.value.toFixed(2) : sample.value}${sample.unit ? ` ${sample.unit}` : ''}`;
}
function clock(sample: TeachingObservationSample): string { return `仿真 ${(sample.simTime / 1000).toFixed(3)} s`; }
export function TeachingMeasurementsPanel({ bridge }: { bridge: TeachingMeasurementsBridge }) {
    const [feedback, setFeedback] = useState('');
    const [, refreshMonitor] = useState(0);
    const paused = bridge.isPaused();
    useEffect(() => {
        if (paused) return;
        // Repaint this monitor only: getTeachingView peeks at the official clock.
        // No simulation ticks, learner observations, or global 3D-store updates.
        const refresh = window.setInterval(() => {
            if (!bridge.isPaused()) refreshMonitor(revision => revision + 1);
        }, 250);
        // Session controls notify the parent; pause/bridge changes and unmount clean up.
        return () => window.clearInterval(refresh);
    }, [bridge, paused]);
    const view = bridge.getTeachingView();
    const observe = (pointId: string) => { const result = bridge.observeTeaching(pointId); setFeedback(result.message || (result.success ? '已记录观测' : '未能记录观测')); };
    return <section className="teaching-measurements" aria-label="虚拟测量实验室">
        <div className="teaching-measurements-heading"><h2>虚拟测量实验室</h2><span>VIRTUAL_TEACHING_SETTING</span></div>
        <p className="teaching-measurements-scope">全部参数与读数为虚拟教学设置，与实机读数及原厂参数不同。三相演示仅限理想电源和电阻星形负载；温度证据不能单独确定机械根因。本实验室演示模型边界，不代表完整寻障课程或现场操作依据。</p>
        <p className="teaching-measurements-help">可在电路操作视图操作断路器，观察对应母线供电变化后的温度趋势。监视显示不会自动记录人工观测；历史只显示已发生录波和已记录观测。</p>
        {paused && <p className="teaching-measurements-paused">会话已暂停，继续后可记录观测。</p>}
        {!!bridge.getTeachingWaits?.().length && <div className="teaching-time-controls" aria-label="仿真观察等待"><p>按本课声明的时间观察后续变化；期间到期事件仍由统一仿真时钟执行。</p>{bridge.getTeachingWaits().map(duration=><button key={duration} data-teaching-wait={duration} disabled={paused} onClick={()=>{const result=bridge.advanceTeachingTime?.(duration);setFeedback(result?.message??result?.error??'仿真观察时间已推进');}}>观察 {duration>=60000?`${duration/60000} 分钟`:`${duration/1000} 秒`}后的状态</button>)}</div>}
        <div className="teaching-measurements-grid">{view.map(point => <article className="teaching-measurements-card" key={point.id} aria-label={`教学测点 ${point.pointId}`}>
            <header><strong>{point.targetId}</strong><span className={`teaching-quality teaching-quality-${point.reading?.quality ?? 'UNKNOWN'}`}>{qualityNames[point.reading?.quality ?? 'UNKNOWN']}</span></header>
            <div className="teaching-measurements-point">{point.label??point.pointId}</div>
            {point.status && 'alarm' in point.status && <dl aria-label="教学温控需求"><dt>温度告警需求</dt><dd>{point.status.alarm===null?'未知':point.status.alarm?'达到教学阈值':'未达到'}</dd><dt>风机投入需求 / 当前运行</dt><dd>{point.status.fanDemand===null?'未知':point.status.fanDemand?'需要投入':'无需投入'} / {point.status.actualFanRunning===null?'未知':point.status.actualFanRunning?'已运行':'未运行'}</dd><dt>保护需求</dt><dd>{point.status.protectionDemand===null?'未知':point.status.protectionDemand?'达到教学阈值（不等于已跳闸）':'未达到'}</dd></dl>}
            <output className="teaching-measurements-value">{display(point.reading)}</output>
            {point.reading && <><div className="teaching-measurements-time">{clock(point.reading)}</div><div className="teaching-measurements-source">来源：{point.reading.sourceId}</div><p className="teaching-measurements-message">{point.reading.message}</p></>}
            {point.loadResponse && <section className="teaching-load-response" aria-label="负荷教学响应">
                <strong>{point.loadResponse.profile.restart === 'MANUAL' ? '敏感负荷' : '耐受负荷'} · 教学投影</strong>
                <p>阈值 {point.loadResponse.profile.minimumPu.toFixed(2)} pu · 保持 {point.loadResponse.profile.holdMs} ms · {point.loadResponse.profile.restart === 'MANUAL' ? '手动重启' : '自动恢复'}</p>
                <output className="teaching-load-status">{loadNames[point.loadResponse.status]}</output>
                <p>此响应只表示负荷耐受演示，不代表设备已恢复服务；手动负荷仍需另行获准重启。</p>
                <details><summary>响应过去历史（{point.loadResponse.history.length}）</summary><ol className="teaching-load-history">{point.loadResponse.history.map((event,index)=><li key={index}>仿真 {(event.simTime/1000).toFixed(3)} s · {loadNames[event.status]}</li>)}</ol></details>
            </section>}
            <button type="button" data-teaching-point={point.pointId} disabled={paused} onClick={() => observe(point.pointId)}>记录观测</button>
            {!!point.controls?.length && <details><summary>已声明教学操作</summary><p>只改变本课虚拟模型参数。维修档位仍须有效许可、隔离验电和授权访问。</p>{point.controls.map(control=><button key={control.settingId} type="button" data-teaching-setting={`${point.id}:${control.settingId}`} disabled={paused || !bridge.applyTeachingSetting} onClick={()=>setFeedback(bridge.applyTeachingSetting?.(point.id,control.settingId).message??'未接入')}>{control.label}</button>)}</details>}
            <details><summary>过去历史（{point.history.length}）</summary>{point.history.length ? <ol className="teaching-measurements-history">{point.history.map((sample, index) => <li key={`${sample.simTime}:${index}`}><span>{clock(sample)}</span><strong>{display(sample)}</strong><span>{qualityNames[sample.quality]} · {sample.sourceId}</span></li>)}</ol> : <p className="teaching-measurements-empty">暂无已记录历史</p>}</details>
        </article>)}</div>
        {feedback && <p className="teaching-measurements-feedback" role="status">{feedback}</p>}
    </section>;
}
