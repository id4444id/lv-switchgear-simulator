/**
 * 电容补偿柜组件
 */

import { useState } from 'react';
import { COLORS, type SimpleCabinetProps } from './types';
import { Label3D } from './Label3D';

export function CapacitorCabinet({ position, deviceId, label, isSelected, onClick }: SimpleCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const h = 2.0;

    return (
        <group position={position} onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            {/* 柜体 */}
            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[0.85, h, 0.45]} />
                <meshStandardMaterial color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet} />
            </mesh>

            {/* 顶条 - 绿色表示电容补偿 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#16a34a" />
            </mesh>

            {/* 电容器组视觉效果 - 3排圆柱 */}
            {[0.5, 1.0, 1.5].map((y, row) => (
                <group key={row}>
                    {[-0.2, 0, 0.2].map((x, col) => (
                        <mesh key={col} position={[x, y, 0.15]}>
                            <cylinderGeometry args={[0.06, 0.06, 0.25, 12]} />
                            <meshStandardMaterial color="#4ade80" metalness={0.3} roughness={0.6} />
                        </mesh>
                    ))}
                </group>
            ))}

            {/* 控制器面板 */}
            <mesh position={[0, 1.75, 0.23]}>
                <boxGeometry args={[0.3, 0.15, 0.02]} />
                <meshStandardMaterial color="#1e293b" emissive="#22c55e" emissiveIntensity={0.3} />
            </mesh>

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '电容补偿'} color="#4ade80" size="sm" />
        </group>
    );
}
