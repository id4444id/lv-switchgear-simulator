import type { EdgePowerView } from 'lv-switchgear-sim-core';
import { TieLine3D } from './TieLineSystem';
/** Teaching cable paths, not a claim about surveyed physical cable routing. */
export function ATSPowerPaths3D({ edges, positionOf }: {
    edges: ReadonlyMap<string, EdgePowerView>;
    positionOf: (id: string) => { position: [number, number, number] } | null;
}) {
    const paths = [
        { from: '4AA4', to: '3AA7', ids: ['E_4AA4', 'E_ATS_N'], label: 'ATS 常用路径（教学）' },
        { from: '3AA8', to: '3AA7', ids: ['E_3AA8', 'E_ATS_E'], label: 'ATS 应急路径（教学）' },
        { from: '3AA7', to: '3AA0', ids: ['E_ATS_OUT'], label: 'ATS 至母线（教学）' },
    ];
    return <group>{paths.map(path => {
        const from = positionOf(path.from), to = positionOf(path.to);
        if (!from || !to) return null;
        return <TieLine3D key={path.label} startPos={from.position} endPos={to.position}
            edges={path.ids.map(id => edges.get(id))} label={path.label} color="#a78bfa" />;
    })}</group>;
}
