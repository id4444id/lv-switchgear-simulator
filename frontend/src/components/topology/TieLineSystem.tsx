/**
 * 联络线系统渲染组件
 * 简化版本：两个联络柜之间直接连接一条水平线，标注"联络线"
 */

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Label3D } from './cabinets/Label3D';
import type { BreakerState, SwitchState } from '../../types';

// ============ 类型 ============
export interface TieLineProps {
    startPos: [number, number, number];
    endPos: [number, number, number];
    label: string;
    breaker1State: BreakerState | SwitchState | undefined;
    breaker2State: BreakerState | SwitchState | undefined;
    breaker1Id: string;
    breaker2Id: string;
    color?: string;
}

// ============ 联络线组件 ============
export function TieLine3D({
    startPos, endPos, label,
    breaker1State, breaker2State,
    color = '#06b6d4'
}: TieLineProps) {
    const ref = useRef<THREE.Mesh>(null);

    // 判断线路是否通电（两侧断路器都合闸且连接）
    const isBreaker1Closed = breaker1State?.contact === 'CLOSED' &&
        ('pos' in breaker1State ? breaker1State.pos === 'CONNECTED' : true);
    const isBreaker2Closed = breaker2State?.contact === 'CLOSED' &&
        ('pos' in breaker2State ? breaker2State.pos === 'CONNECTED' : true);
    const isEnergized = isBreaker1Closed && isBreaker2Closed;

    // 计算两点之间的直线参数
    const dx = endPos[0] - startPos[0];
    const dz = endPos[2] - startPos[2];
    const length = Math.sqrt(dx * dx + dz * dz);
    const midX = (startPos[0] + endPos[0]) / 2;
    const midZ = (startPos[2] + endPos[2]) / 2;
    const lineY = 2.3; // 联络线高度（柜体顶部位置）

    // 计算旋转角度（使线路对准两个柜体）
    const angle = Math.atan2(dz, dx);

    // 动态颜色和样式 - 通电时明亮，非通电时暗淡
    const lineColor = isEnergized ? color : '#2a2a2a';
    const lineThickness = isEnergized ? 0.08 : 0.04; // 通电时更粗

    useFrame((s) => {
        if (ref.current && isEnergized) {
            (ref.current.material as THREE.MeshStandardMaterial).emissiveIntensity =
                0.3 + Math.sin(s.clock.elapsedTime * 3) * 0.15;
        }
    });

    return (
        <group>
            {/* 联络线 - 直接连接两个联络柜 */}
            <mesh
                ref={ref}
                position={[midX, lineY, midZ]}
                rotation={[0, -angle, 0]}
            >
                <boxGeometry args={[length, lineThickness, lineThickness]} />
                <meshStandardMaterial
                    color={lineColor}
                    metalness={isEnergized ? 0.5 : 0.8}
                    roughness={isEnergized ? 0.2 : 0.6}
                    emissive={isEnergized ? color : '#000'}
                    emissiveIntensity={isEnergized ? 0.5 : 0}
                />
            </mesh>

            {/* 联络线标签 - 仅显示标签名称 */}
            <Label3D
                position={[midX, lineY + 0.2, midZ]}
                text={label}
                color={isEnergized ? '#22d3ee' : '#94a3b8'}
                size="sm"
            />
        </group>
    );
}

export default TieLine3D;
