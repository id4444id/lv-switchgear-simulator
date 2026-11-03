/**
 * 市电供电线系统渲染组件
 * 从 SubstationScene3D 拆分
 */

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Label3D } from './cabinets/Label3D';
import type { BreakerState, NodeState } from '../../types';

// ============ 类型 ============
export interface MainsSupplyLineProps {
    sourceLabel: string;
    color: string;
    targetBuses: Array<{
        busId: string;
        breakerId: string;
        position: [number, number, number];
    }>;
    breakers: Record<string, BreakerState>;
    nodes: Record<string, NodeState>;
}

// ============ 市电供电线组件 ============
export function MainsSupplyLine3D({ sourceLabel, color, targetBuses, breakers }: MainsSupplyLineProps) {
    const ref = useRef<THREE.Mesh>(null);

    // 市电干线高度（在柜体上方）
    const lineY = 3.5;

    // 计算各目标母线的实际进线柜位置
    // 进线柜通常在象限的最外侧（根据 dx 值最大或最小的位置）
    const busPositions = targetBuses.map(b => ({
        ...b,
        // 进线柜 X 坐标：象限中心 + 进线柜偏移（1AA0 在 T1 的 dx=5.5，3AA0 在 T3 的 dx=-6.0）
        x: b.position[0],
        z: b.position[2],
    }));

    // 市电干线沿着场景边缘：取所有目标的 Z 坐标范围
    const zPositions = busPositions.map(b => b.z);
    const minZ = Math.min(...zPositions) - 3;
    const maxZ = Math.max(...zPositions) + 3;

    // 干线 X 位置：在所有目标 X 坐标的更外侧
    const xPositions = busPositions.map(b => b.x);
    const avgX = (Math.min(...xPositions) + Math.max(...xPositions)) / 2;
    const isLeftSide = avgX < 0;
    const mainLineX = isLeftSide ? Math.min(...xPositions) - 4 : Math.max(...xPositions) + 4;

    // 检查是否有任何断路器合闸
    const hasEnergizedBus = targetBuses.some(b => {
        const breaker = breakers[b.breakerId];
        return breaker?.contact === 'CLOSED' && breaker?.pos === 'CONNECTED';
    });

    useFrame((s) => {
        if (ref.current && hasEnergizedBus) {
            (ref.current.material as THREE.MeshStandardMaterial).emissiveIntensity =
                0.4 + Math.sin(s.clock.elapsedTime * 2) * 0.15;
        }
    });

    const lineColor = hasEnergizedBus ? color : '#2a2a2a';
    const mainLineLength = Math.abs(maxZ - minZ);
    const lineThickness = hasEnergizedBus ? 0.12 : 0.06; // 通电时更粗

    return (
        <group>
            {/* 主供电干线 - 沿 Z 轴垂直于柜体排列 */}
            <mesh ref={ref} position={[mainLineX, lineY, (minZ + maxZ) / 2]}>
                <boxGeometry args={[lineThickness, lineThickness, mainLineLength]} />
                <meshStandardMaterial
                    color={lineColor}
                    metalness={hasEnergizedBus ? 0.5 : 0.8}
                    roughness={hasEnergizedBus ? 0.2 : 0.6}
                    emissive={hasEnergizedBus ? color : '#000'}
                    emissiveIntensity={hasEnergizedBus ? 0.6 : 0}
                />
            </mesh>

            {/* 市电源标签 */}
            <Label3D
                position={[mainLineX, lineY + 0.4, (minZ + maxZ) / 2]}
                text={sourceLabel}
                color={hasEnergizedBus ? color : '#666'}
                size="lg"
            />

            {/* 分支线到各进线柜 */}
            {busPositions.map((bus) => {
                const breaker = breakers[bus.breakerId];
                const isClosed = breaker?.contact === 'CLOSED' && breaker?.pos === 'CONNECTED';
                const branchColor = isClosed ? color : '#2a2a2a';
                const branchThickness = isClosed ? 0.08 : 0.04; // 通电时更粗

                // 分支线从干线延伸到进线柜上方
                const branchLength = Math.abs(bus.x - mainLineX);

                return (
                    <group key={bus.busId}>
                        {/* 水平分支线（从干线到进线柜上方） */}
                        <mesh position={[(mainLineX + bus.x) / 2, lineY, bus.z]}>
                            <boxGeometry args={[branchLength, branchThickness, branchThickness]} />
                            <meshStandardMaterial
                                color={branchColor}
                                metalness={isClosed ? 0.5 : 0.8}
                                roughness={isClosed ? 0.2 : 0.6}
                                emissive={isClosed ? color : '#000'}
                                emissiveIntensity={isClosed ? 0.5 : 0}
                            />
                        </mesh>

                        {/* 垂直分支线（从水平分支到母线高度） */}
                        <mesh position={[bus.x, (lineY + 2.2) / 2, bus.z]}>
                            <boxGeometry args={[branchThickness, lineY - 2.2, branchThickness]} />
                            <meshStandardMaterial
                                color={branchColor}
                                metalness={isClosed ? 0.5 : 0.8}
                                roughness={isClosed ? 0.2 : 0.6}
                                emissive={isClosed ? color : '#000'}
                                emissiveIntensity={isClosed ? 0.5 : 0}
                            />
                        </mesh>

                        {/* 进线断路器状态指示 */}
                        <group position={[bus.x, lineY + 0.3, bus.z]}>
                            <mesh>
                                <sphereGeometry args={[0.1, 12, 12]} />
                                <meshStandardMaterial
                                    color={isClosed ? '#22c55e' : '#ef4444'}
                                    emissive={isClosed ? '#22c55e' : '#ef4444'}
                                    emissiveIntensity={0.6}
                                />
                            </mesh>
                            <Label3D
                                position={[0, 0.3, 0]}
                                text={`${bus.breakerId}\n${isClosed ? '合' : '分'}`}
                                color="#fff"
                                size="sm"
                            />
                        </group>
                    </group>
                );
            })}
        </group>
    );
}

export default MainsSupplyLine3D;
