/**
 * 冷冻机动力柜组件
 */

import { useState } from 'react';
import { COLORS, type ChillerCabinetProps } from './types';
import { Label3D } from './Label3D';

export function ChillerCabinet({ position, deviceId, label, rating, isSelected, onClick }: ChillerCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const h = 2.0;

    return (
        <group position={position} onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            {/* 柜体 - 加宽表示大容量 */}
            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[0.95, h, 0.5]} />
                <meshStandardMaterial color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet} />
            </mesh>

            {/* 顶条 - 蓝色表示冷冻机 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.95, 0.04, 0.52]} />
                <meshStandardMaterial color="#0891b2" />
            </mesh>

            {/* 大容量断路器 */}
            <mesh position={[0, 1.2, 0.2]}>
                <boxGeometry args={[0.5, 0.6, 0.25]} />
                <meshStandardMaterial color={COLORS.breaker} metalness={0.35} roughness={0.5} />
            </mesh>

            {/* 电流表 */}
            <mesh position={[0, 1.7, 0.26]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.08, 0.08, 0.02, 16]} />
                <meshStandardMaterial color="#1e293b" />
            </mesh>

            {/* 三个馈线回路指示 */}
            {[-0.25, 0, 0.25].map((x, i) => (
                <mesh key={i} position={[x, 0.5, 0.26]}>
                    <sphereGeometry args={[0.03, 10, 10]} />
                    <meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={0.5} />
                </mesh>
            ))}

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '冷冻机'} color="#22d3ee" size="sm" />
            {rating && <Label3D position={[0, h + 0.45, 0]} text={rating} color="#94a3b8" size="sm" />}
        </group>
    );
}
