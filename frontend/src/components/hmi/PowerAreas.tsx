import { LoadManager } from 'lv-switchgear-sim-core';
import { generatorDisplay } from '../../config/deviceView';
import type { NodeState } from '../../types';
import { getSimBridge } from '../../bridge';

export function PowerAreas({ nodes, gen }: { nodes: Record<string, NodeState>; gen: { running: boolean; ready: boolean; phase?: string; failureReason?: string } }) {
    const bridge = getSimBridge();
    const topology = bridge.getTopology();
    const catalog = bridge.getLoadCatalog();
    const services = bridge.getServices();
    const circuits = Object.values(catalog?.loads.panels ?? {}).flatMap(panel => panel.circuits);
    const buses = topology?.nodes.filter(node => node.type === 'BUS') ?? [];
    const generatorSourceIds = new Set(topology?.sources?.filter(source => source.availability.kind === 'generator').map(source => source.id));
    const generator = generatorDisplay(gen);
    const loadManager = catalog ? new LoadManager(catalog.loads, catalog.redundancy, catalog.shedding) : null;
    const state = { ...bridge.getState(), nodes };
    return <section className="power-areas" aria-label="供电与负荷区仿真">
        <h3>供电与负荷区</h3>
        <p className="workspace-note">资料回路与教学支路分开标注。母线带电表示上级供电可用，末端运行与服务恢复另行显示；未进行真实容量校核。</p>
        <div className={`power-area ${generator.ready ? 'energized' : 'outage'}`}><strong>柴油发电机（教学流程）</strong><span>{generator.label}</span>
            <p>当前供电区域：{buses.filter(bus => nodes[bus.id]?.energized && generatorSourceIds.has(nodes[bus.id]?.source)).map(bus => bus.label).join('、') || '无'}</p></div>
        {buses.map(area => {
            const bus = nodes[area.id];
            const loads = circuits.filter(circuit => circuit.busId === area.id);
            const modeled = loads.filter(circuit => circuit.nodeId);
            const areaServices = services.filter(service => loads.some(load => load.loadId === service.loadId));
            return <div key={area.id} className={`power-area ${bus?.energized ? 'energized' : 'outage'}`}>
                <strong>{area.label}</strong><span>{bus?.conflict ? '多源冲突' : bus?.energized ? `带电 · 来源 ${bus.source}` : '失电'}</span>
                <p>资料回路 {loads.filter(load => load.origin === 'document').length} 项；教学负荷 {loads.filter(load => load.origin === 'teaching').length} 项</p>
                {modeled.map(load => <div key={load.loadId}>{load.name}：{loadManager?.getCircuitState(load, state).energized ? `已供电 (${nodes[load.nodeId!].source})` : '未供电'}</div>)}
                {areaServices.length > 0 && <p>服务恢复：{areaServices.filter(service => service.status === 'AVAILABLE').length}/{areaServices.length}</p>}
                <details><summary>查看区域负荷目录</summary>{loads.map(load => <p key={load.loadId}>{load.name} · {load.origin === 'teaching' ? '教学映射' : '资料回路，末端未核'}{load.uncertain ? ' · 待核' : ''}</p>)}</details>
            </div>;
        })}
    </section>;
}
