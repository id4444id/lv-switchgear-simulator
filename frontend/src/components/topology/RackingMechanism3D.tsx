/**
 * 摇柄倒闸机构 3D 交互组件
 * 基于施耐德 Masterpact MT32 抽出式断路器真实机构
 * 
 * 交互流程:
 * 1. 点击摇柄插入孔 → 摇柄插入
 * 2. 拖动摇柄向外 → 拉出 6mm 啮合
 * 3. 点击 Position Release 按钮 → 解锁旋转
 * 4. 拖动旋转摇柄 → 位置切换
 * 5. 到位后 Release 弹出阻挡
 */

import { useRef, useState, useCallback, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { BreakerPosition } from '../../types';
import { useRackingAnimation, type RackingPhase } from '../../hooks/useRackingAnimation';
import {
    Wrench,
    ArrowDown,
    Ruler,
    CircleDot,
    MoveHorizontal,
    RotateCw,
    CheckCircle,
    AlertTriangle
} from 'lucide-react';

interface RackingMechanism3DProps {
    position: BreakerPosition;
    canOperate: boolean;  // 是否可操作 (断路器需分闸)
    onPositionChange: (pos: BreakerPosition) => void;
}

// 位置箭头 X 坐标映射
const POSITION_ARROW_X: Record<BreakerPosition, number> = {
    'CONNECTED': -0.15,
    'TEST': 0,
    'DISCONNECTED': 0.15,
};

export function RackingMechanism3D({
    position,
    canOperate,
    onPositionChange,
}: RackingMechanism3DProps) {
    useThree(); // Access ThreeJS context (for future use)
    const handleRef = useRef<THREE.Group>(null);
    const socketRef = useRef<THREE.Mesh>(null);
    const releaseButtonRef = useRef<THREE.Mesh>(null);
    const arrowRef = useRef<THREE.Mesh>(null);

    // 拖动状态
    const [isDragging, setIsDragging] = useState(false);
    const [isRotating, setIsRotating] = useState(false);
    // 累计拉出量（用于 movementY 累加）
    const accumulatedPull = useRef(0);

    // 使用摇柄动画状态机
    const racking = useRackingAnimation(position, onPositionChange);

    // 摇柄旋转角度视觉效果
    const handleRotation = useMemo(() => {
        const baseRotation = racking.state.rotationDeg * (Math.PI / 180);
        return racking.state.rotationDirection === 'CCW' ? -baseRotation : baseRotation;
    }, [racking.state.rotationDeg, racking.state.rotationDirection]);

    // 箭头位置动画
    const arrowTargetX = POSITION_ARROW_X[racking.state.currentPosition];

    // 动画更新
    useFrame((_, delta) => {
        // 箭头平滑移动
        if (arrowRef.current) {
            const currentX = arrowRef.current.position.x;
            const diff = arrowTargetX - currentX;
            if (Math.abs(diff) > 0.001) {
                arrowRef.current.position.x += diff * delta * 8;
            }
        }

        // Position release 按钮动画
        if (releaseButtonRef.current) {
            const targetZ = racking.state.releasePopOut ? 0.02 : 0;
            const currentZ = releaseButtonRef.current.position.z;
            releaseButtonRef.current.position.z += (targetZ - currentZ) * delta * 10;
        }

        // 摇柄位置动画
        if (handleRef.current) {
            // 插入/拉出
            const targetY = racking.state.handleInserted ? -0.05 - racking.state.pullMm * 0.008 : 0;
            handleRef.current.position.y += (targetY - handleRef.current.position.y) * delta * 10;

            // 旋转
            handleRef.current.rotation.z = handleRotation;
        }
    });

    // 点击摇柄插入孔
    const handleSocketClick = useCallback(() => {
        if (!canOperate) return;
        if (!racking.state.handleInserted) {
            racking.insertHandle();
        }
    }, [canOperate, racking]);

    // 拖动开始 - 拉出摇柄
    const handleDragStart = useCallback((e: React.PointerEvent) => {
        if (!canOperate || !racking.state.handleInserted) return;
        e.stopPropagation();
        setIsDragging(true);
        accumulatedPull.current = racking.state.pullMm; // 从当前拉出量开始
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    }, [canOperate, racking.state.handleInserted, racking.state.pullMm]);

    // 拖动中 - 更新拉出距离 (使用 movementY 适配 PointerLock)
    const handleDragMove = useCallback((e: React.PointerEvent) => {
        if (!isDragging) return;
        // PointerLock 下 clientY 不变，使用 movementY
        const deltaY = (e.nativeEvent as PointerEvent).movementY || 0;
        accumulatedPull.current = Math.max(0, Math.min(accumulatedPull.current + deltaY * 0.1, 10));
        racking.pullHandle(accumulatedPull.current);
    }, [isDragging, racking]);

    // 拖动结束
    const handleDragEnd = useCallback((e: React.PointerEvent) => {
        if (!isDragging) return;
        setIsDragging(false);
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        // 如果没有达到啮合阈值，弹回
        if (racking.state.phase !== 'ENGAGED' && racking.state.phase !== 'RELEASED') {
            racking.releaseHandle();
        }
    }, [isDragging, racking]);

    // 按下 Position Release 按钮
    const handleReleaseClick = useCallback(() => {
        if (!canOperate) return;
        if (racking.state.phase === 'ENGAGED') {
            racking.pressRelease();
        }
    }, [canOperate, racking]);

    // 开始旋转
    const handleRotateStart = useCallback((e: React.PointerEvent) => {
        if (!canOperate || !racking.canRotate) return;
        e.stopPropagation();
        setIsRotating(true);
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    }, [canOperate, racking.canRotate]);

    // 旋转中 (使用 movementX 适配 PointerLock)
    const handleRotateMove = useCallback((e: React.PointerEvent) => {
        if (!isRotating) return;
        const deltaX = (e.nativeEvent as PointerEvent).movementX || 0;
        if (Math.abs(deltaX) > 2) {
            const direction: 'CW' | 'CCW' = deltaX > 0 ? 'CW' : 'CCW';
            racking.rotate(direction, Math.abs(deltaX) * 0.8);
        }
    }, [isRotating, racking]);

    // 旋转结束
    const handleRotateEnd = useCallback((e: React.PointerEvent) => {
        setIsRotating(false);
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    }, []);

    // 移除摇柄
    const handleRemove = useCallback(() => {
        if (racking.state.phase === 'POSITION_STOP' || racking.state.phase === 'IDLE') {
            racking.removeHandle();
        }
    }, [racking]);

    // 状态指示颜色
    const getPhaseColor = (phase: RackingPhase) => {
        switch (phase) {
            case 'IDLE': return '#64748b';
            case 'INSERTED':
            case 'PULLING': return '#f97316';
            case 'ENGAGED': return '#eab308';
            case 'RELEASED':
            case 'ROTATING': return '#22c55e';
            case 'POSITION_STOP': return '#3b82f6';
            default: return '#64748b';
        }
    };

    return (
        <group position={[0, -0.3, 0.15]}>
            {/* 背景面板 */}
            <mesh position={[0, 0, -0.02]}>
                <boxGeometry args={[0.5, 0.18, 0.01]} />
                <meshStandardMaterial color="#1e293b" />
            </mesh>

            {/* 位置指示条 */}
            <group position={[0, 0.02, 0]}>
                {/* Connected / Test / Disconnected 文字 */}
                {(['CONNECTED', 'TEST', 'DISCONNECTED'] as BreakerPosition[]).map((pos) => {
                    const isActive = racking.state.currentPosition === pos;
                    return (
                        <group key={pos} position={[POSITION_ARROW_X[pos], 0, 0]}>
                            {/* 位置标记点 */}
                            <mesh position={[0, -0.02, 0]}>
                                <circleGeometry args={[0.015, 16]} />
                                <meshStandardMaterial
                                    color={isActive ? '#22c55e' : '#475569'}
                                    emissive={isActive ? '#22c55e' : '#000'}
                                    emissiveIntensity={isActive ? 0.6 : 0}
                                />
                            </mesh>
                            <Html position={[0, 0.025, 0]} center style={{ pointerEvents: 'none' }}>
                                <div style={{
                                    fontSize: '10px',
                                    color: isActive ? '#4ade80' : '#94a3b8',
                                    fontWeight: isActive ? 700 : 400,
                                    whiteSpace: 'nowrap',
                                }}>
                                    {pos === 'CONNECTED' ? 'C' : pos === 'TEST' ? 'T' : 'D'}
                                </div>
                            </Html>
                        </group>
                    );
                })}

                {/* 白色箭头指示器 */}
                <mesh
                    ref={arrowRef}
                    position={[POSITION_ARROW_X[position], -0.045, 0.01]}
                    rotation={[0, 0, Math.PI]}
                >
                    <coneGeometry args={[0.012, 0.025, 3]} />
                    <meshStandardMaterial color="#fff" emissive="#fff" emissiveIntensity={0.3} />
                </mesh>
            </group>

            {/* 摇柄插入孔 */}
            <mesh
                ref={socketRef}
                position={[0.18, -0.02, 0]}
                onClick={handleSocketClick}
                onPointerOver={(e) => {
                    e.stopPropagation();
                    document.body.style.cursor = canOperate ? 'pointer' : 'not-allowed';
                }}
                onPointerOut={() => { document.body.style.cursor = 'auto'; }}
            >
                <cylinderGeometry args={[0.015, 0.015, 0.02, 16]} />
                <meshStandardMaterial color="#334155" metalness={0.8} roughness={0.2} />
            </mesh>

            {/* 摇柄 - 仅插入后显示 */}
            {racking.state.handleInserted && (
                <group
                    ref={handleRef}
                    position={[0.18, -0.05, 0]}
                    onPointerDown={racking.canRotate ? handleRotateStart : handleDragStart}
                    onPointerMove={racking.canRotate ? handleRotateMove : handleDragMove}
                    onPointerUp={racking.canRotate ? handleRotateEnd : handleDragEnd}
                    onDoubleClick={handleRemove}
                >
                    {/* 摇柄杆 */}
                    <mesh position={[0, -0.03, 0]} rotation={[Math.PI / 2, 0, 0]}>
                        <cylinderGeometry args={[0.008, 0.008, 0.08, 8]} />
                        <meshStandardMaterial color="#f97316" metalness={0.7} roughness={0.3} />
                    </mesh>
                    {/* 摇柄手柄 */}
                    <mesh position={[-0.04, -0.06, 0]} rotation={[0, 0, Math.PI / 2]}>
                        <cylinderGeometry args={[0.01, 0.01, 0.08, 8]} />
                        <meshStandardMaterial color="#1e293b" />
                    </mesh>
                </group>
            )}

            {/* Position Release 按钮 */}
            <mesh
                ref={releaseButtonRef}
                position={[-0.18, -0.02, 0]}
                onClick={handleReleaseClick}
                onPointerOver={(e) => {
                    e.stopPropagation();
                    const canPress = racking.state.phase === 'ENGAGED';
                    document.body.style.cursor = canPress ? 'pointer' : 'default';
                }}
                onPointerOut={() => { document.body.style.cursor = 'auto'; }}
            >
                <boxGeometry args={[0.04, 0.03, 0.015]} />
                <meshStandardMaterial
                    color={racking.state.releasePopOut ? '#f97316' : '#22c55e'}
                    emissive={racking.state.releasePopOut ? '#f97316' : '#22c55e'}
                    emissiveIntensity={0.4}
                />
            </mesh>
            <Html position={[-0.18, -0.05, 0]} center style={{ pointerEvents: 'none' }}>
                <div style={{ fontSize: '10px', color: '#94a3b8' }}>Release</div>
            </Html>

            {/* 操作状态提示 */}
            <Html position={[0, 0.12, 0]} center style={{ pointerEvents: 'none' }}>
                <div style={{
                    fontSize: '12px',
                    color: getPhaseColor(racking.state.phase),
                    background: 'rgba(0,0,0,0.85)',
                    padding: '6px 12px',
                    borderRadius: '6px',
                    whiteSpace: 'nowrap',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                }}>
                    {racking.state.phase === 'IDLE' && <><Wrench size={14} />点击插入孔放入摇柄</>}
                    {racking.state.phase === 'INSERTED' && <><ArrowDown size={14} />向下拖动拉出摇柄</>}
                    {racking.state.phase === 'PULLING' && <><Ruler size={14} />拉出: {racking.state.pullMm.toFixed(1)}mm / 6mm</>}
                    {racking.state.phase === 'ENGAGED' && <><CircleDot size={14} />已啮合，点击Release按钮</>}
                    {racking.state.phase === 'RELEASED' && <><MoveHorizontal size={14} />左右拖动旋转摇柄</>}
                    {racking.state.phase === 'ROTATING' && <><RotateCw size={14} />旋转: {racking.state.rotationDeg.toFixed(0)}° / 180°</>}
                    {racking.state.phase === 'POSITION_STOP' && <><CheckCircle size={14} />已到达 {racking.state.currentPosition}</>}
                </div>
            </Html>

            {/* 不可操作提示 - 增大且带动画 */}
            {!canOperate && (
                <Html position={[0, -0.12, 0]} center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '14px',
                        fontWeight: 700,
                        color: '#fff',
                        background: 'linear-gradient(135deg, #dc2626, #ef4444)',
                        padding: '8px 16px',
                        borderRadius: '6px',
                        boxShadow: '0 2px 12px rgba(239, 68, 68, 0.5)',
                        animation: 'pulse 1.5s ease-in-out infinite',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                    }}>
                        <AlertTriangle size={16} />请先分闸后再操作摇柄
                    </div>
                </Html>
            )}
        </group>
    );
}

export default RackingMechanism3D;
