/**
 * 抽屉柜组件 - 馈线柜
 */

import { useState } from 'react';
import { COLORS, type DrawerCabinetProps } from './types';
import { Label3D } from './Label3D';

export function DrawerCabinet({ position, deviceId, drawerCount, label, isSelected, onClick }: DrawerCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const h = 2.0;
    const displayRows = Math.max(Math.min(drawerCount, 10), 1);
    const rowHeight = (h - 0.3) / displayRows;

    return (
        <group position={position} onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[0.85, h, 0.45]} />
                <meshStandardMaterial color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet} />
            </mesh>

            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#475569" />
            </mesh>

            {/* 抽屉格子 */}
            {drawerCount > 0 && Array.from({ length: displayRows }, (_, i) => {
                const y = 0.15 + i * rowHeight + rowHeight / 2;
                return (
                    <group key={i}>
                        <mesh position={[0, y, 0.23]}>
                            <boxGeometry args={[0.78, rowHeight - 0.02, 0.01]} />
                            <meshStandardMaterial color="#d4d0c8" />
                        </mesh>
                        <mesh position={[0.28, y, 0.24]}>
                            <sphereGeometry args={[0.015, 8, 8]} />
                            <meshStandardMaterial color={i < displayRows * 0.7 ? '#22c55e' : '#64748b'}
                                emissive={i < displayRows * 0.7 ? '#22c55e' : '#000'} emissiveIntensity={0.4} />
                        </mesh>
                    </group>
                );
            })}

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || `${drawerCount}回路`} color="#94a3b8" size="sm" />
        </group>
    );
}
