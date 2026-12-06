/** One simple tie conductor per side; state is the aggregate of the kernel edge projection. */
import type { EdgePowerView } from 'lv-switchgear-sim-core';
import { PowerBus3D } from './PowerBus3D';

export interface TieLineProps {
    startPos: [number, number, number];
    endPos: [number, number, number];
    label: string;
    edges: Array<EdgePowerView | undefined>;
    color?: string;
}

const LINE_Y = 2.6;

export function TieLine3D({ startPos, endPos, edges, color = '#06b6d4' }: TieLineProps) {
    const live = edges.some(edge => edge?.energized === true);
    const conflict = edges.some(edge => edge?.conflict === true);
    return <PowerBus3D
        start={[startPos[0], LINE_Y, startPos[2]]}
        end={[endPos[0], LINE_Y, endPos[2]]}
        live={live} conflict={conflict} color={color} deadColor="#4d6d78" />;
}
export default TieLine3D;
