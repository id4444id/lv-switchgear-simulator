import type { EdgePowerView } from 'lv-switchgear-sim-core';
import { Label3D } from './cabinets/Label3D';
import { PowerBus3D } from './PowerBus3D';
import type { BreakerState, NodeState } from '../../types';

export interface MainsSupplyLineProps {
    sourceLabel: string;
    color: string;
    deadColor: string;
    targetBuses: Array<{
        edgeId: string;
        busId: string;
        breakerId: string;
        position: [number, number, number];
    }>;
    edges: ReadonlyMap<string, EdgePowerView>;
    breakers: Record<string, BreakerState>;
    nodes: Record<string, NodeState>;
}

/** 市电主干/分支：双铜排 + 端法兰 + 绝缘支柱；状态仍只读内核投影。 */
export function MainsSupplyLine3D({ color, deadColor, targetBuses, breakers, nodes, edges }: MainsSupplyLineProps) {
    const lineY = 3.5;
    const busPositions = targetBuses.map(bus => ({ ...bus, x: bus.position[0], z: bus.position[2] }));
    const zPositions = busPositions.map(bus => bus.z);
    const minZ = Math.min(...zPositions) - 3;
    const maxZ = Math.max(...zPositions) + 3;
    const xPositions = busPositions.map(bus => bus.x);
    const avgX = (Math.min(...xPositions) + Math.max(...xPositions)) / 2;
    const mainLineX = avgX < 0 ? Math.min(...xPositions) - 4 : Math.max(...xPositions) + 4;
    const hasEnergizedBus = targetBuses.some(bus => edges.get(bus.edgeId)?.fromEnergized === true);
    const hasConflict = targetBuses.some(bus => edges.get(bus.edgeId)?.conflict);
    const sourceColor = hasConflict ? '#f59e0b' : color;

    return <group>
        <PowerBus3D start={[mainLineX, lineY, minZ]} end={[mainLineX, lineY, maxZ]}
            live={hasEnergizedBus} conflict={hasConflict} color={sourceColor} deadColor={deadColor} />

        {busPositions.map(bus => {
            const breaker = breakers[bus.breakerId];
            const isClosed = breaker?.contact === 'CLOSED' && breaker?.pos === 'CONNECTED';
            const energized = edges.get(bus.edgeId)?.energized === true;
            const sourceEnergized = edges.get(bus.edgeId)?.fromEnergized === true;
            const conflict = edges.get(bus.edgeId)?.conflict === true;
            const branchTone = conflict ? '#f59e0b' : color;

            return <group key={bus.busId}>
                <PowerBus3D start={[mainLineX, lineY, bus.z]} end={[bus.x, lineY, bus.z]}
                    live={sourceEnergized} conflict={conflict} color={branchTone} deadColor={deadColor} />
                <PowerBus3D start={[bus.x, lineY, bus.z]} end={[bus.x, 2.2, bus.z]}
                    live={energized} conflict={conflict} color={branchTone} deadColor={deadColor} />
                <group position={[bus.x, lineY + 0.3, bus.z]}>
                    <mesh>
                        <sphereGeometry args={[0.1, 12, 12]} />
                        <meshStandardMaterial color={isClosed ? '#22c55e' : '#ef4444'} emissive={isClosed ? '#22c55e' : '#ef4444'} emissiveIntensity={0.6} />
                    </mesh>
                    <Label3D position={[0, 0.3, 0]}
                        text={`${bus.breakerId}\n${conflict ? '多源冲突' : nodes[bus.busId]?.energized ? '有压' : '失压'} · ${isClosed ? '合' : '分'}`}
                        color="#fff" size="sm" />
                </group>
            </group>;
        })}
    </group>;
}

export default MainsSupplyLine3D;
