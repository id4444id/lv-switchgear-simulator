/**
 * 备用/空柜组件
 */

import { useState } from 'react';
import { type SimpleCabinetProps } from './types';
import { Label3D } from './Label3D';

export function SpareCabinet({ position, deviceId, label, isSelected, onClick }: SimpleCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const h = 2.0;

    return (
        <group position={position} onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            {/* 柜体 - 略暗色调表示空柜 */}
            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[0.85, h, 0.45]} />
                <meshStandardMaterial color={isSelected ? '#aaa' : hovered ? '#bbb' : '#c8c4bc'} />
            </mesh>

            {/* 顶条 - 灰色表示备用 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#64748b" />
            </mesh>

            {/* 空柜门板 */}
            <mesh position={[0, h / 2, 0.23]}>
                <boxGeometry args={[0.75, h - 0.2, 0.02]} />
                <meshStandardMaterial color="#d4d0c8" />
            </mesh>

            {/* 预留标识 */}
            <mesh position={[0, 1, 0.25]}>
                <boxGeometry args={[0.4, 0.15, 0.01]} />
                <meshStandardMaterial color="#94a3b8" />
            </mesh>

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '备用'} color="#94a3b8" size="sm" />
        </group>
    );
}
