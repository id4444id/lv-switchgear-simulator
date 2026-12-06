import type { SafetyRegionDefinition, SafetyRegionView, SafetyTopologyView } from 'lv-switchgear-sim-core';
import { projectSafetyRegionDisplay } from './safetyTopologyView';
import './safetyTopology.css';

export interface SafetyTopologyPanelProps {
    actual?: Readonly<SafetyTopologyView> | null;
    candidate?: Readonly<SafetyTopologyView> | null;
    regionDefinitions?: readonly Pick<SafetyRegionDefinition, 'id' | 'label'>[];
    regionIds?: readonly string[];
    selectedRegionId?: string | null;
    onSelectRegion?: (regionId: string) => void;
}
function RegionPaths({ region, kind }: { region?: Readonly<SafetyRegionView>; kind: 'actual' | 'candidate' }) {
    const display = projectSafetyRegionDisplay(region);
    return <section className={`safety-region safety-region-${display.tone}`} data-projection-kind={kind} aria-label={kind === 'actual' ? '当前区域事实' : '候选区域预检'}>
        <h4>{kind === 'actual' ? '当前实际投影' : '候选预检（尚未提交）'}</h4>
        <p><strong>{display.voltageLabel}</strong></p>
        <p>{display.sourceSummary}</p><p>{display.groundSummary}</p><p>{display.dangerSummary}</p>
        {region && <>
            <p>未知边界：{region.uncertainBoundaries.join('、') || '当前投影未列出；不替代现场核验'}</p>
            <p>依赖设备：{region.dependencyDeviceIds.join('、') || '未列出'}；依赖源：{region.dependencySourceIds?.join('、') || '未列出'}</p>
            <ul aria-label="区域端子电压事实">{Object.entries(region.terminalVoltages).map(([terminal, voltage]) => <li key={terminal}>{terminal}：{voltage === 'LIVE' ? '带电' : voltage === 'DEAD' ? '模型无电' : '未知'}</li>)}</ul>
            <ol aria-label="全部电源路径">{region.reachableSources.map((path, index) => <li key={`${path.sourceId}-${index}`}>
                <strong>{path.sourceId}</strong> · {path.certainty === 'POSSIBLE' ? '可能可达（未知条件）' : '确认可达（模型）'}
                <div>源节点：{path.sourceNodeId}</div>
                <div>经过节点：{path.nodeIds.join(' → ') || '未列出'}</div>
                <div>经过连接：{path.edgeIds.join(' → ') || '无连接段（源所在区域）'}</div>
            </li>)}</ol>
        </>}
    </section>;
}
export function SafetyTopologyPanel({ actual, candidate, regionDefinitions = [], regionIds, selectedRegionId, onSelectRegion }: SafetyTopologyPanelProps) {
    const ids = regionIds ?? [...new Set([...regionDefinitions.map(region => region.id), ...Object.keys(actual?.regions ?? {}), ...Object.keys(candidate?.regions ?? {})])];
    return <section className="safety-topology-panel" aria-label="五防安全区域与路径">
        <h3>安全区域与全部源路径</h3>
        <p>虚拟教学投影 · 残余储能/放电物理模型未覆盖。模型无电、灯灭和颜色均不替代正式验电或现场许可。</p>
        <p>当前配置：{actual?.configVersion ?? '未知'}；候选配置：{candidate?.configVersion ?? '尚无候选投影'}</p>
        <p>当前模型：{actual?.model ?? '未知'}；限制：{actual?.limitations.join('；') || '未提供，不推断模型完整'}</p>
        {candidate && <p>候选模型：{candidate.model}；限制：{candidate.limitations.join('；') || '未提供'}</p>}
        {actual && candidate && actual.configVersion !== candidate.configVersion && <p role="alert">当前与候选配置版本不同，不能直接比较或作为本次操作许可。</p>}
        {!candidate && <p>尚无候选投影；不使用当前状态填充候选结果。</p>}
        {ids.length === 0 && <p role="status">没有区域定义或投影，安全状态未知。</p>}
        {ids.map(id => <article key={id} aria-label={`区域${id}`} data-selected={selectedRegionId === id ? 'true' : 'false'}>
            <h4>{regionDefinitions.find(region => region.id === id)?.label ?? id} · {id}</h4>
            {onSelectRegion && <button type="button" aria-label={`定位区域${id}`} onClick={() => onSelectRegion(id)}>定位区域</button>}
            <div className="safety-region-columns"><RegionPaths region={actual?.regions[id]} kind="actual" />
                {candidate && <RegionPaths region={candidate.regions[id]} kind="candidate" />}</div>
        </article>)}
    </section>;
}
