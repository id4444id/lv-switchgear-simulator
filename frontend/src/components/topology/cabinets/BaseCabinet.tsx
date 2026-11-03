/**
 * 柜体基类组件
 * 提供统一的柜体框架、门板、顶条等基础渲染
 * 子组件通过 children 添加内部元素
 */

import { useState, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Label3D } from './Label3D';

// 颜色常量（内联避免循环依赖）
const COLORS = {
    cabinet: '#e8e4dc',
    topStrip: '#1e3a5f',
};

// ============ 类型定义 ============
export interface BaseCabinetProps {
    /** 3D 位置 */
    position: [number, number, number];
    /** 设备ID */
    deviceId: string;
    /** 是否被选中 */
    isSelected: boolean;
    /** 是否为当前步骤目标 */
    isCurrentStep?: boolean;
    /** 顶条颜色 */
    topColor?: string;
    /** 柜体宽度 */
    width?: number;
    /** 柜体高度 */
    height?: number;
    /** 柜体深度 */
    depth?: number;
    /** 柜体标签 */
    label?: string;
    /** 额定值标签 */
    rating?: string;
    /** 点击处理 */
    onClick: () => void;
    /** 子元素（内部装置） */
    children?: ReactNode;
}

// ============ 基类组件 ============
export function BaseCabinet({
    position,
    deviceId,
    isSelected,
    isCurrentStep = false,
    topColor = COLORS.topStrip,
    width = 0.85,
    height = 2.0,
    depth = 0.45,
    label,
    rating,
    onClick,
    children,
}: BaseCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const glowRef = useRef<THREE.Mesh>(null);

    // 高亮动画（当前步骤）
    useFrame((s) => {
        if (glowRef.current && isCurrentStep) {
            (glowRef.current.material as THREE.MeshBasicMaterial).opacity =
                0.1 + Math.sin(s.clock.elapsedTime * 4) * 0.05;
        }
    });

    return (
        <group
            position={position}
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)}
            onPointerOut={() => setHovered(false)}
        >
            {/* 高亮光晕（当前步骤） */}
            {isCurrentStep && (
                <mesh ref={glowRef} position={[0, height / 2, 0]}>
                    <boxGeometry args={[width + 0.12, height + 0.12, depth + 0.1]} />
                    <meshBasicMaterial color="#fbbf24" transparent opacity={0.1} side={THREE.BackSide} />
                </mesh>
            )}

            {/* 柜体主体 */}
            <mesh castShadow position={[0, height / 2, 0]}>
                <boxGeometry args={[width, height, depth]} />
                <meshStandardMaterial
                    color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet}
                    metalness={0.05}
                    roughness={0.75}
                />
            </mesh>

            {/* 顶条 */}
            <mesh position={[0, height + 0.02, 0]}>
                <boxGeometry args={[width, 0.04, depth + 0.02]} />
                <meshStandardMaterial color={topColor} />
            </mesh>

            {/* 子元素区域（内部装置） */}
            {children}

            {/* 设备ID标签 */}
            <Label3D position={[0, height + 0.15, 0]} text={deviceId} color="#fff" size="sm" />

            {/* 描述标签 */}
            {label && (
                <Label3D position={[0, height + 0.3, 0]} text={label} color="#94a3b8" size="sm" />
            )}

            {/* 额定值标签 */}
            {rating && (
                <Label3D position={[0, height + 0.45, 0]} text={rating} color="#64748b" size="sm" />
            )}
        </group>
    );
}

export default BaseCabinet;
