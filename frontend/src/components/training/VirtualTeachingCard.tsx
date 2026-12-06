import { LoadManager } from 'lv-switchgear-sim-core';
import { getSimBridge } from '../../bridge';
import './virtualTeachingCard.css';

/**
 * 虚拟教学支路/负荷步骤的工作区卡片。
 *
 * 课程里的 VBR_/VLOAD_ 步骤没有实体柜；这里显示支路开关、负荷节点和所属母线，
 * 避免右侧继续停留在上一台实体柜（例如 2AA5）。
 */
export function VirtualTeachingCard({ deviceId, onOpenMonitor }: { deviceId: string; onOpenMonitor?: () => void }) {
    const bridge = getSimBridge();
    const state = bridge.getState();
    const catalog = bridge.getLoadCatalog();
    const circuits = Object.values(catalog?.loads.panels ?? {}).flatMap(panel => panel.circuits);
    const load = circuits.find(circuit => circuit.switchIds?.includes(deviceId) || circuit.loadId === deviceId || circuit.nodeId === deviceId);
    const branchId = deviceId.startsWith('VBR_') ? deviceId : load?.switchIds?.[0];
    const loadId = deviceId.startsWith('VLOAD_') ? deviceId : load?.loadId ?? load?.nodeId;
    const branch = branchId ? state.switches[branchId] : undefined;
    const loadNode = loadId ? state.nodes[loadId] : undefined;
    const busNode = load?.busId ? state.nodes[load.busId] : undefined;
    const loadManager = catalog ? new LoadManager(catalog.loads, catalog.redundancy, catalog.shedding) : null;
    const circuit = load && loadManager ? loadManager.getCircuitState(load, state) : undefined;
    const branchClosed = branch?.contact === 'CLOSED';
    const energized = circuit?.energized ?? loadNode?.energized ?? false;
    const isLoadStep = deviceId.startsWith('VLOAD_');
    const status = !branchClosed
        ? '支路开关断开，负荷未供电'
        : energized
            ? `支路闭合，负荷已供电${loadNode?.source ? `（来源 ${loadNode.source}）` : ''}`
            : '支路闭合，但负荷未供电；核对母线或上游恢复条件';
    return <aside className="device-inspector virtual-teaching-panel" aria-label="虚拟教学支路" data-virtual-device={deviceId} data-virtual-branch={branchId ?? ''} data-virtual-load={loadId ?? ''} data-virtual-energized={energized ? 'true' : 'false'}>
        <div className="virtual-card-heading"><span>虚拟教学支路</span><strong>{deviceId}</strong></div>
        <div className="virtual-card-body">
            <p className="virtual-card-kicker">{isLoadStep ? '教学负荷复电检查' : '教学支路复电操作'}</p>
            <h3>{load?.name ?? deviceId}</h3>
            <p className="virtual-card-note">教学虚拟回路；用于课程复电步骤，不代表现场具体接线或末端已核。</p>
            <div className="virtual-chain" aria-label="虚拟支路供电链">
                <span className={`virtual-node ${busNode?.energized ? 'on' : 'off'}`}><b>{load?.busId ?? '母线'}</b><em>{busNode?.energized ? `带电 · ${busNode.source}` : '失电'}</em></span>
                <i aria-hidden="true">→</i>
                <span className={`virtual-node ${branchClosed ? 'on' : 'off'}`}><b>{branchId ?? '虚拟支路开关'}</b><em>{branchClosed ? '闭合' : '断开'}</em></span>
                <i aria-hidden="true">→</i>
                <span className={`virtual-node ${energized ? 'on' : 'off'}`}><b>{loadId ?? '虚拟负荷'}</b><em>{energized ? '已供电' : '未供电'}</em></span>
            </div>
            <p className={`virtual-status ${energized ? 'ok' : 'warn'}`} role="status">{status}</p>
            <dl className="virtual-facts">
                <div><dt>支路开关</dt><dd>{branchId ?? '未登记'}{branch ? ` · ${branchClosed ? '闭合' : '断开'}` : ''}</dd></div>
                <div><dt>负荷节点</dt><dd>{loadId ?? '未登记'}{loadNode ? ` · ${loadNode.energized ? '有压' : '失压'}` : ''}</dd></div>
                <div><dt>负荷等级</dt><dd>{load?.tier ?? '教学负荷'}</dd></div>
                <div><dt>课程步骤</dt><dd>{isLoadStep ? '复电检查' : '复电操作'}</dd></div>
            </dl>
            {onOpenMonitor && <button type="button" className="virtual-open-monitor" onClick={onOpenMonitor}>查看监测页负荷区</button>}
        </div>
    </aside>;
}
