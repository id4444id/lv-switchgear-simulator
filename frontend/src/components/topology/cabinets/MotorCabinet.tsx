/**
 * 电机控制柜组件
 */

import { useState } from 'react';
import { COLORS, type SimpleCabinetProps } from './types';
import { Label3D } from './Label3D';

export function MotorCabinet({ position, deviceId, label, isSelected, onClick }: SimpleCabinetProps) {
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

            {/* 顶条 - 橙色表示电机控制 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#f97316" />
            </mesh>

            {/* 软起动器 */}
            <mesh position={[0, 1.3, 0.18]}>
                <boxGeometry args={[0.4, 0.5, 0.2]} />
                <meshStandardMaterial color="#475569" metalness={0.3} />
            </mesh>

            {/* 软起动器显示屏 */}
            <mesh position={[0, 1.45, 0.29]}>
                <boxGeometry args={[0.2, 0.1, 0.01]} />
                <meshStandardMaterial color="#1e293b" emissive="#22c55e" emissiveIntensity={0.4} />
            </mesh>

            {/* 接触器 */}
            <mesh position={[0, 0.7, 0.18]}>
                <boxGeometry args={[0.35, 0.3, 0.15]} />
                <meshStandardMaterial color="#1e293b" />
            </mesh>

            {/* 电机电流指示 */}
            <mesh position={[0, 1.75, 0.23]}>
                <cylinderGeometry args={[0.06, 0.06, 0.02, 16]} />
                <meshStandardMaterial color="#fff" emissive="#f97316" emissiveIntensity={0.3} />
            </mesh>

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '电机控制'} color="#fb923c" size="sm" />
        </group>
    );
}
