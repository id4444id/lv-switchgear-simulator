/**
 * J-05 二维单线图（只读联动视图）。
 *
 * 原则：
 * - 不保存任何电气状态，全部来自传进来的同一份内核状态（nodes/breakers/ats）；
 * - 设备 ID 与三维完全一致，点击通过 onSelectDevice 复用同一选择逻辑；
 * - 只是一个覆盖层，切换显示不会重置动作、不会重建会话、不改变规则。
 */
import { deviceViewForId } from '../../config/deviceView';
import { edgePowerLabel } from '../../config/powerVisuals';
import type { EdgePowerView } from 'lv-switchgear-sim-core';
import type { ATSState, BreakerState, NodeState, SwitchState } from '../../types';

interface Props {
    edges: ReadonlyMap<string, EdgePowerView>;
    nodes: Record<string, NodeState>;
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    selectedDeviceId: string | null;
    onSelectDevice: (deviceId: string) => void;
    onClose: () => void;
}

const INCOMING: Array<{ id: string; label: string }> = [
    { id: '1AA0', label: 'T1 进线' },
    { id: '2AA0', label: 'T2 进线' },
    { id: '3AA0', label: 'T3 进线' },
    { id: '4AA0', label: 'T4 进线' },
];

const BUSES: Array<{ id: string; label: string }> = [
    { id: 'BUS1', label: 'BUS1' },
    { id: 'BUS2', label: 'BUS2' },
    { id: 'BUS3', label: 'BUS3' },
    { id: 'BUS4', label: 'BUS4' },
];

const TIES: Array<{ id: string; label: string }> = [
    { id: '1AA5', label: '1AA5 联络' },
    { id: '2AA5', label: '2AA5 联络' },
    { id: '3AA6', label: '3AA6 母联' },
    { id: '4AA6', label: '4AA6 母联' },
];

function deviceStateOf(id: string, breakers: Record<string, BreakerState>, switches: Record<string, SwitchState>, ats: Record<string, ATSState>): { text: string; closed: boolean; extra?: string } {
    const view = deviceViewForId(id, { breakers, switches, ats });
    return { text: view.contactText, closed: view.closed === true,
        extra: view.kind === 'ACB_DRAWOUT' ? `${view.position}${view.tag_LOTO === 'ON' ? ' · 挂牌' : ''}`
            : view.kind === 'SWITCH_FIXED_ROTARY' ? '固定式旋转开关'
            : view.kind === 'ATS_ASCO_BYPASS' ? `${view.mode ?? '模式未知'} · ${view.selectedSource ?? '源未知'}` : '未加载设备状态' };

}

export function SingleLine2D({ edges, nodes, breakers, switches, ats, selectedDeviceId, onSelectDevice, onClose }: Props) {
    const bus = (id: string) => nodes[id];
    const node = (id: string) => {
        const d = deviceStateOf(id, breakers, switches, ats);
        const selected = selectedDeviceId === id;
        return (
            <button
                key={id}
                className={`sl-device ${d.closed ? 'closed' : 'open'} ${selected ? 'selected' : ''}`}
                onClick={() => onSelectDevice(id)}
                title={`${id} ${d.text}${d.extra ? ' · ' + d.extra : ''}（与三维同一设备）`}
            >
                <span className="sl-id">{id}</span>
                <span className="sl-state">{d.text}</span>
                {d.extra && <span className="sl-extra">{d.extra}</span>}
            </button>
        );
    };
    return (
        <section className="single-line-2d" aria-label="二维单线图（与三维联动）">
            <header>
                <strong>二维单线图</strong>
                <span className="sl-note">只读联动视图：状态来自同一内核，设备 ID 与三维一致；切换本视图不会重置动作</span>
                <button className="sl-close" onClick={onClose} aria-label="关闭单线图">关闭 ×</button>
            </header>
            <div className="sl-grid">
                {INCOMING.map(inc => {
                    const index = INCOMING.indexOf(inc);
                    const busInfo = bus(BUSES[index].id);
                    return (
                        <div className="sl-column" key={inc.id}>
                            <span className="sl-title">{inc.label}</span>
                            {node(inc.id)}
                            <div className={`sl-bus ${busInfo?.conflict ? 'conflict' : busInfo?.energized ? 'energized' : 'dead'}`}>
                                <span>{BUSES[index].label}</span>
                                <em>{busInfo?.conflict ? '多源冲突' : busInfo?.energized ? `${busInfo.source}` : '失电'}</em>
                            </div>
                        </div>
                    );
                })}
            </div>
            <div className="sl-ties">
                <span className="sl-title">联络 / 母联</span>
                {TIES.map(tie => node(tie.id))}
            </div>
            <details className="sl-paths">
                <summary>供电路径与 ATS 通道（教学方向）</summary>
                {[...edges.values()].map(edge => <p key={edge.edgeId}>
                    {edge.edgeId}：{edgePowerLabel(edge)}
                </p>)}
            </details>
            <footer>
                <span>图例：绿边框=合闸，红边框=分闸；蓝底=母线有压，灰底=失电；“挂牌”表示锁牌在位。</span>
            </footer>
        </section>
    );
}
