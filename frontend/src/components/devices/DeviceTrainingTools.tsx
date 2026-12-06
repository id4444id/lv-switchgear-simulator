import { OperationLogList } from '../hmi/OperationLogList';
import { useState,useEffect,useRef } from 'react';
import {useInspectionFocus} from '../../store/inspectionFocus';
import { getSimBridge } from '../../bridge';
import { useCabinetState } from '../../hooks/useCabinetState';
import { DiagnosticWorkspace } from '../diagnostics/DiagnosticWorkspace';

export function DeviceTrainingTools({ deviceId }: { deviceId: string }) {
    useCabinetState(deviceId);
    const focus=useInspectionFocus(),section=useRef<HTMLElement>(null);
    useEffect(()=>{
        if(focus?.kind!=='DIAGNOSTIC'||focus.deviceId!==deviceId||focus.epoch!==getSimBridge().getSafetyEpoch())return;
        const details=section.current?.closest('details');if(details)details.open=true;
        const button=section.current?.querySelector<HTMLButtonElement>(`[data-diagnostic-point="${CSS.escape(focus.pointId)}"]`);
        button?.focus({preventScroll:true});button?.scrollIntoView({block:'nearest'});
    },[focus,deviceId]);
    const bridge = getSimBridge();
    const [feedback, setFeedback] = useState('');
    const disabled = bridge.isPaused();
    const displaySupply=bridge.getDisplaySupply(deviceId);
    const selector=bridge.getControlSelector(deviceId);
    const safetyFaults = bridge.getTeachingSafetyFaultControls(deviceId);
    const perform = (fn: () => { message?: string }) => setFeedback(fn().message ?? '未提供操作结果');
    return <section ref={section} className="device-training-tools" aria-label="设备检查与故障演练">
        {displaySupply && <section aria-label="本课虚拟表计辅助电源"><p>辅助显示：{displaySupply.powered?'有电':'无电'}；独立于母线供电状态。</p><button data-restore-display-supply={deviceId} disabled={disabled||displaySupply.powered} onClick={()=>perform(()=>bridge.restoreDisplaySupply(deviceId))}>恢复显示辅助电源</button><p role="status">{feedback}</p></section>}
        {selector && <fieldset className="control-selector" aria-label="就地远方控制选择器"><legend>控制方式</legend><p>本课显式配置的虚拟选择器，现场附件待核。</p><p>固定标注：就地 LOCAL ｜ 远方 REMOTE</p><p>当前挡位：<strong>{selector.mode==='LOCAL'?'就地':selector.mode==='REMOTE'?'远方':'未知'}</strong></p><button data-control-mode="LOCAL" aria-pressed={selector.mode==='LOCAL'} disabled={disabled} onClick={()=>perform(()=>bridge.setControlMode(deviceId,'LOCAL'))}>转到就地</button><button data-control-mode="REMOTE" aria-pressed={selector.mode==='REMOTE'} disabled={disabled} onClick={()=>perform(()=>bridge.setControlMode(deviceId,'REMOTE'))}>转到远方</button><p role="status">{feedback}</p></fieldset>}
        <DiagnosticWorkspace key={`${bridge.getDiagnosticSessionKey()}/${deviceId}`} deviceId={deviceId} />
        {bridge.getMode() !== 'exam' && <details>
            <summary>教员情境控制（教学设备）</summary>
            <p className="console-note">教员注入与清场用于重建练习情境。清场不代表学员完成诊断、维修或服务恢复。</p>
            <div className="check-actions">
                <button disabled={disabled} onClick={() => perform(() => bridge.injectDeviceFault(deviceId, 'protection'))}>注入保护脱扣与持续故障</button>
                <button disabled={disabled} onClick={() => perform(() => bridge.injectDeviceFault(deviceId, 'controlPower'))}>注入控制电源失电</button>
                <button disabled={disabled} onClick={() => perform(() => bridge.injectDeviceFault(deviceId, 'chargeMotor'))}>注入电动储能机构故障</button>
                <button disabled={disabled} onClick={() => perform(() => bridge.clearDeviceFault(deviceId))}>教员清场（清除教学故障）</button>
                {safetyFaults.map(control => <span role="group" aria-label={`教员情境对象 ${control.targetId}`} key={`${control.kind}:${control.targetId}`} data-teaching-safety-kind={control.kind} data-teaching-safety-target={control.targetId}><strong>{control.targetId}</strong>
                    <button disabled={!control.canInject} onClick={() => perform(() => bridge.injectTeachingSafetyFault(deviceId, control.kind,control.targetId))}>{control.kind === 'VOLTAGE_TOOL_FAILURE' ? '注入验电工具故障' : '注入检测点指示故障'}</button>
                    <button disabled={!control.canClear} onClick={() => perform(() => bridge.clearTeachingSafetyFault(deviceId, control.kind,control.targetId))}>{control.kind === 'VOLTAGE_TOOL_FAILURE' ? '恢复验电工具（教员清场）' : '恢复检测点指示（教员清场）'}</button>
                </span>)}
            </div>
            {safetyFaults.length > 0 && <p className="console-note">验电工具及检测点恢复仅为教员清场，不算学员维修；旧验电证据不复活，仍需前检、逐点逐相验电及后检。</p>}
            <p role="status">{feedback}</p>
        </details>}
        <details><summary>本机动作复盘（尝试、拒绝、到位、取消）</summary><OperationLogList operations={bridge.getCoreHistory(deviceId)} maxItems={60} /></details>
    </section>;
}
