import {useEffect,useRef,type Ref} from 'react';
import { getAllCabinets, isControllableCabinet } from '../../config';
import type { Action, ActionResult, ATSState, BreakerState, SwitchState } from '../../types';
import { MasterpactPanel, ATSASCO, SwitchFixedRotary } from '../devices';
import { DeviceHelpPanel } from '../devices/DeviceHelpPanel';

type Cabinet = ReturnType<typeof getAllCabinets>[number];
export function DevicePicker({ selectedId, onSelect }: { selectedId: string; onSelect: (cabinet: Cabinet | null) => void }) {
    const cabinets = getAllCabinets().filter(cabinet => isControllableCabinet(cabinet.type));
    return <label className="device-picker">设备<select aria-label="选择操作设备" value={selectedId}
        onChange={event => onSelect(cabinets.find(cabinet => cabinet.id === event.target.value) ?? null)}>
        <option value="">选择设备打开面板</option>{cabinets.map(cabinet => <option key={cabinet.id} value={cabinet.id}>{cabinet.id} · {cabinet.label}</option>)}
    </select></label>;
}

/** The device dock owns device presentation; camera and Canvas stay in the scene. */
export function DeviceWorkspace({ deviceId, firstPerson, consoleTarget, breakers, switches, ats, onAction, onClose, onEnterFirstPerson, highlightAction, guideSequence, guideInstructionId, guideActive, actionNumber, actionTotal }: {
    deviceId: string | null; firstPerson: boolean; consoleTarget: Ref<HTMLDivElement>;
    breakers: Record<string, BreakerState>; switches: Record<string, SwitchState>; ats: Record<string, ATSState>;
    onAction: (action: Action) => ActionResult | void; onClose: () => void; onEnterFirstPerson: (id: string) => void; highlightAction?: string;
    guideSequence?:number;guideInstructionId?:string;guideActive?:boolean;
    /** 当前步骤内的子动作编号，供右侧面板的悬浮编号显示。 */
    actionNumber?: number; actionTotal?: number;
}) {
    const inspector=useRef<HTMLElement>(null);
    useEffect(()=>{
        if(!guideActive)return;
        const target=inspector.current?.querySelector<HTMLElement>(highlightAction==='KEY_INSERT'||highlightAction==='KEY_REMOVE'?'.key-interlock-area':'.highlight');
        target?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
    },[deviceId,firstPerson,guideActive,guideSequence,guideInstructionId,highlightAction]);
    const stepBadge = actionNumber && actionTotal ? <span className="inspector-step-badge" data-guide-action-number={actionNumber} data-guide-action-total={actionTotal} title={`当前子动作 ${actionNumber}/${actionTotal}`}><b>{actionNumber}</b><span>/{actionTotal}</span></span> : null;
    if (firstPerson) return <aside ref={inspector} className="device-inspector cabinet-console" aria-label="柜前参数与操作">
        <div className="inspector-heading"><span>柜前参数与操作 · {deviceId}</span>{stepBadge}</div><div ref={consoleTarget} className="cabinet-console-body" />
    </aside>;
    const cabinet = getAllCabinets().find(item => item.id === deviceId && isControllableCabinet(item.type));
    if (!cabinet) return null;
    const breaker = breakers[cabinet.id], rotary = switches[cabinet.id], transfer = ats[cabinet.id];
    return <aside ref={inspector} className="device-inspector" aria-label="设备操作面板" data-device-id={cabinet.id}>
        <div className="inspector-heading"><span>设备操作</span><span>当前设备 · {cabinet.id}</span>{stepBadge}</div>
        {cabinet.type === 'ats' && transfer && <div className="ats-inspector"><button className="inspector-close" aria-label="关闭设备面板" onClick={onClose}>关闭面板 ×</button>
            <ATSASCO deviceId={cabinet.id} label={cabinet.label} state={transfer} isSelected={true} onAction={onAction} onClick={() => {}} highlightAction={highlightAction} /></div>}
        {cabinet.type === 'switch' && rotary && <div className="rotary-panel"><button className="inspector-close" aria-label="关闭设备面板" onClick={onClose}>关闭面板 ×</button>
            <SwitchFixedRotary deviceId={cabinet.id} label={cabinet.label} state={rotary} isSelected={true} onAction={onAction} onClick={() => {}} highlightAction={highlightAction} />
            <details><summary>操作说明与配置依据</summary><DeviceHelpPanel deviceId={cabinet.id} /></details></div>}
        {!breaker && !rotary && !transfer && <p role="status">设备状态尚未加载，不能判断分合或抽架位置。</p>}
        {!['ats','switch'].includes(cabinet.type) && breaker && <MasterpactPanel key={cabinet.id} deviceId={cabinet.id} state={breaker}
            label={cabinet.label} rating={cabinet.rating} cabinetType={cabinet.type} onAction={onAction} onClose={onClose}
            onEnterFirstPerson={() => onEnterFirstPerson(cabinet.id)} highlightAction={highlightAction} />}
    </aside>;
}
