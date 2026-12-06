import { useCabinetState } from '../../hooks/useCabinetState';
import { micrologicView } from '../../hooks/micrologicView';
import { getSimBridge } from '../../bridge';
export function MicrologicConsole({ deviceId }: { deviceId: string }) {
    const g = useCabinetState(deviceId), bridge = getSimBridge(), view = micrologicView(deviceId);
    const disabled = bridge.isPaused() || !g.door;
    return <section className="micrologic-console" aria-label="Micrologic教学仪表">
        <header>
            <strong>Micrologic 5.0 E · 教学浏览</strong>
            <p className="console-note"><strong>{view.layoutNote}。</strong>第 1–8 页测量页随页标注单位（PF 无量纲），第 9–11 页状态、记录与检查页无单位；量测未接入时以 — 表示。</p>
        </header>
        <div className={`meter-screen ${view.powered ? 'powered' : ''}`} aria-live="polite"><span>{view.title}<small> 第 {view.pageNumber}/{view.pageCount} 页</small></span><strong>{view.summary}</strong></div>
        <div className="console-main-actions"><button disabled={disabled || !view.powered} onClick={() => bridge.cabinetControl(deviceId,'METER_PREV')}>仪表上一页</button><button disabled={disabled || !view.powered} onClick={() => bridge.cabinetControl(deviceId,'METER_NEXT')}>仪表下一页</button></div>
        {bridge.getMode() !== 'exam' && <label><input type="checkbox" checked={g.auxiliaryPower} disabled={disabled} onChange={e => bridge.cabinetControl(deviceId,'METER_POWER',{value:e.target.checked})} />教学辅助24V显示供电</label>}
        <label>教学电池状态<select aria-label="教学电池状态" value={g.battery} disabled={disabled || bridge.getMode() === 'exam'} onChange={e => bridge.cabinetControl(deviceId,'METER_BATTERY',{value:e.target.value})}><option value="OK">正常</option><option value="LOW">低电量</option><option value="ABSENT">未安装</option></select></label>
        <button disabled={disabled || (!view.powered && g.battery === 'ABSENT')} onPointerDown={() => bridge.cabinetControl(deviceId,'INDICATOR_TEST',{value:true})} onPointerUp={() => bridge.cabinetControl(deviceId,'INDICATOR_TEST',{value:false})} onPointerCancel={() => bridge.cabinetControl(deviceId,'INDICATOR_TEST',{value:false})} onBlur={() => { if (bridge.getCabinet(deviceId).indicatorTest) bridge.cabinetControl(deviceId,'INDICATOR_TEST',{value:false}); }} onKeyDown={e => {if (e.key === ' ' || e.key === 'Enter') bridge.cabinetControl(deviceId,'INDICATOR_TEST',{value:true});}} onKeyUp={() => bridge.cabinetControl(deviceId,'INDICATOR_TEST',{value:false})}>按住进行指示检查</button>
        <p role="status">{view.indication ? '指示检查亮起（教学），不会触发保护试验或清除历史' : !view.powered ? '无辅助24V显示供电；可按教学电池配置检查故障指示' : '指示检查已释放'}</p>
        {view.page === 9 && <ol>{view.trips.map((t,i) => <li key={`${t.timestamp}-${i}`}>仿真 {((t.simTimeMs ?? 0)/1000).toFixed(1)}s · 保护脱扣 · 原因未分类</li>)}</ol>}
        <p className="console-note">当前保护指示：{bridge.getState().breakers[deviceId]?.protection_indication === 'TRIPPED' ? '保留' : '正常'}。指示复位不清空本次会话脱扣历史。</p>
    </section>;
}
