/**
 * 有源滤波柜组件
 */

import { useState } from 'react';
import { COLORS, type SimpleCabinetProps } from './types';
import { Label3D } from './Label3D';

export function FilterCabinet({ position, deviceId, label, isSelected, onClick }: SimpleCabinetProps) {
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

            {/* 顶条 - 紫色表示滤波 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#a855f7" />
            </mesh>

            {/* 滤波模块 - IGBT散热器造型 */}
            <mesh position={[0, 1.2, 0.18]}>
                <boxGeometry args={[0.5, 0.8, 0.2]} />
                <meshStandardMaterial color="#1e293b" metalness={0.4} />
            </mesh>

            {/* 散热片纹理 */}
            {[-0.15, 0, 0.15].map((x, i) => (
                <mesh key={i} position={[x, 1.2, 0.29]}>
                    <boxGeometry args={[0.08, 0.6, 0.01]} />
                    <meshStandardMaterial color="#4b5563" />
                </mesh>
            ))}

            {/* 控制面板 LED */}
            <mesh position={[0, 1.7, 0.23]}>
                <boxGeometry args={[0.4, 0.2, 0.02]} />
                <meshStandardMaterial color="#1e293b" emissive="#a855f7" emissiveIntensity={0.3} />
            </mesh>

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '有源滤波'} color="#c084fc" size="sm" />
        </group>
    );
}
