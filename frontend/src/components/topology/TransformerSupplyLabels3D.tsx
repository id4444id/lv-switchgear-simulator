import { Html } from '@react-three/drei';
import { QUADRANTS } from '../../config';
import type { NodeState } from '../../types';

const ITEMS = [
    { id: 'T1', busId: 'BUS1', quadrant: QUADRANTS.T1, utility: 'A' as const, utilityLabel: '市电 I' },
    { id: 'T2', busId: 'BUS2', quadrant: QUADRANTS.T2, utility: 'B' as const, utilityLabel: '市电 II' },
    { id: 'T3', busId: 'BUS3', quadrant: QUADRANTS.T3, utility: 'A' as const, utilityLabel: '市电 I' },
    { id: 'T4', busId: 'BUS4', quadrant: QUADRANTS.T4, utility: 'B' as const, utilityLabel: '市电 II' },
];

const SOURCE_LABELS: Record<string, string> = {
    T1: 'T1', T2: 'T2', T3: 'T3', T4: 'T4', GEN: '油机', ATS_NORMAL: 'ATS 常用', ATS_EMERG: 'ATS 应急', NONE: '无源',
};

/** 四台变压器上方的供电/换电/失电悬浮标。颜色只由该母线来源与带电状态决定。 */
export function TransformerSupplyLabels3D({ nodes }: { nodes: Record<string, NodeState> }) {
    return <>
        {ITEMS.map(item => {
            const bus = nodes[item.busId];
            const normalizedSource = item.id;
            const state = !bus?.energized ? 'LOST' : bus.source === normalizedSource ? 'SUPPLIED' : 'TRANSFER';
            const sourceLabel = bus?.source ? SOURCE_LABELS[bus.source] ?? bus.source : '无源';
            const text = state === 'LOST' ? '失电' : state === 'TRANSFER' ? `换电 ${sourceLabel}` : item.utilityLabel;
            return <Html key={item.id}
                position={[item.quadrant.cx, 3.35, item.quadrant.cz]}
                center zIndexRange={[18, 0]} style={{ pointerEvents: 'none' }}>
                <div className={`transformer-supply-label ${state.toLowerCase()} utility-${item.utility.toLowerCase()}`}
                    data-transformer-supply={item.id} data-utility={item.utility} data-supply-state={state} data-source={bus?.source ?? 'NONE'}
                    role="status" aria-label={`${item.id} ${text}`}>
                    <span className="transformer-supply-id" data-transformer-id={item.id}>{item.id}</span>
                    <span className="transformer-supply-name">{text}</span>
                </div>
            </Html>;
        })}
    </>;
}

export default TransformerSupplyLabels3D;
