/**
 * 母联过渡柜组件（铜排）
 */

import { useState } from 'react';
import { COLORS, type SimpleCabinetProps } from './types';
import { Label3D } from './Label3D';

export function BusPassCabinet({ position, deviceId, label, isSelected, onClick }: SimpleCabinetProps) {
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

            {/* 顶条 - 铜色表示母联 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color={COLORS.busbar} metalness={0.6} />
            </mesh>

            {/* 铜排视觉 - 3相水平铜排 */}
            {[0.6, 1.0, 1.4].map((y, i) => (
                <mesh key={i} position={[0, y, 0.1]}>
                    <boxGeometry args={[0.7, 0.08, 0.15]} />
                    <meshStandardMaterial color={COLORS.busbar} metalness={0.8} roughness={0.2} />
                </mesh>
            ))}

            {/* 接地铜排 */}
            <mesh position={[0, 0.3, 0.1]}>
                <boxGeometry args={[0.7, 0.04, 0.1]} />
                <meshStandardMaterial color="#fbbf24" metalness={0.6} />
            </mesh>

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '母联过渡'} color="#f59e0b" size="sm" />
        </group>
    );
}
