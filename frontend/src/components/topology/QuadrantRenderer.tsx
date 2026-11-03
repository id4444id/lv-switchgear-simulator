/**
 * 象限渲染器组件
 * 负责渲染单个变压器象限的所有柜体
 */

import { useState, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { QuadrantLabel } from './SceneHelpers';
import { Label3D } from './cabinets/Label3D';
import type {
    CabinetConfig,
    QuadrantConfig,
} from '../../config';
import { COLORS, getCabinetTopColor } from '../../config';
import { getSimBridge } from '../../bridge/SimBridge';
import type { BreakerState, NodeState, Action } from '../../types';

// ============ 类型 ============
export interface QuadrantRendererProps {
    quadrant: QuadrantConfig;
    cabinets: CabinetConfig[];
    breakers: Record<string, BreakerState>;
    nodes: Record<string, NodeState>;
    selectedDeviceId: string | null;
    currentStepDevice: string | null;
    onDeviceSelect: (deviceId: string | null) => void;
    onCabinetClick: (deviceId: string, cabType: string) => void;
    onAction: (action: Action) => void;
    rotationY?: number; // 象限旋转角度（弧度），用于实现面对面布局
    hiddenCabinetId?: string | null; // 第一人称模式下隐藏的柜体ID
}

// ============ Masterpact 断路器柜（可操作设备）============
interface MasterpactCabinetProps {
    position: [number, number, number];
    deviceId: string;
    state: BreakerState;
    cabinetType: 'main' | 'tie' | 'tie_loto' | 'switch' | 'ats' | 'gen';
    isSelected: boolean;
    isCurrentStep: boolean;
    onClick: () => void;
    onAction: (action: Action) => void;
}

function MasterpactCabinet({
    position, deviceId, state, cabinetType,
    isSelected, isCurrentStep, onClick, onAction,
}: MasterpactCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const glowRef = React.useRef<THREE.Mesh>(null);
    const lotoRef = useRef<THREE.Group>(null);
    const breakerGroupRef = useRef<THREE.Group>(null);  // P2 性能优化: ref 驱动

    const isClosed = state.contact === 'CLOSED';
    const hasLOTO = state.tag_LOTO === 'ON';

    // === 阻尼平滑动画 - 使用 ref 驱动 (避免 React 重渲染) ===
    const targetRackOffset = state.pos === 'DISCONNECTED' ? 0.25 : state.pos === 'TEST' ? 0.12 : 0;
    const currentRackOffset = useRef(targetRackOffset);

    useFrame((s, delta) => {
        // 高亮呼吸动画
        if (glowRef.current && isCurrentStep) {
            (glowRef.current.material as THREE.MeshBasicMaterial).opacity =
                0.1 + Math.sin(s.clock.elapsedTime * 4) * 0.05;
        }

        // rackOffset 阻尼平滑 - 直接操作 Object3D (P2 性能优化)
        const diff = targetRackOffset - currentRackOffset.current;
        if (Math.abs(diff) > 0.001 && breakerGroupRef.current) {
            currentRackOffset.current += diff * delta * 5;
            breakerGroupRef.current.position.z = 0.1 + currentRackOffset.current;
        }

        // LOTO 挂牌摆动
        if (lotoRef.current && hasLOTO) {
            lotoRef.current.rotation.z = Math.sin(s.clock.elapsedTime * 2) * 0.05;
        }
    });

    const h = 2.0, w = cabinetType === 'main' ? 1.0 : 0.85;
    const topColor = getCabinetTopColor(cabinetType);
    const typeLabel = cabinetType === 'main' ? '进线柜' : cabinetType === 'tie' ? '联络柜' :
        cabinetType === 'tie_loto' ? '联络(挂牌)' : cabinetType === 'ats' ? 'ATS柜' :
            cabinetType === 'gen' ? '发电机' : cabinetType === 'switch' ? '联络(固定)' : '';

    return (
        <group position={position}
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            {isCurrentStep && (
                <mesh ref={glowRef} position={[0, h / 2, 0]}>
                    <boxGeometry args={[w + 0.12, h + 0.12, 0.6]} />
                    <meshBasicMaterial color="#fbbf24" transparent opacity={0.1} side={THREE.BackSide} />
                </mesh>
            )}

            {/* 柜体 */}
            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[w, h, 0.5]} />
                <meshStandardMaterial color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet} metalness={0.05} roughness={0.75} />
            </mesh>

            {/* 顶条 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[w, 0.04, 0.52]} />
                <meshStandardMaterial color={topColor} />
            </mesh>

            {/* === Masterpact 断路器 - 使用 ref 控制位置 === */}
            <group ref={breakerGroupRef} position={[0, 0.8, 0.1 + targetRackOffset]}>
                <mesh castShadow>
                    <boxGeometry args={[0.5, 0.55, 0.28]} />
                    <meshStandardMaterial color={COLORS.breaker} metalness={0.35} roughness={0.5} />
                </mesh>
                {/* MicroLogic */}
                <mesh position={[-0.1, 0.08, 0.15]}>
                    <boxGeometry args={[0.14, 0.16, 0.01]} />
                    <meshStandardMaterial color="#0a0a14" emissive={isClosed ? '#22c55e' : '#444'} emissiveIntensity={0.5} />
                </mesh>
                {/* OFF/ON 按钮 */}
                <mesh position={[0.1, 0.12, 0.15]}>
                    <boxGeometry args={[0.05, 0.05, 0.01]} />
                    <meshStandardMaterial color={COLORS.buttonRed} />
                </mesh>
                <mesh position={[0.1, 0.02, 0.15]}>
                    <boxGeometry args={[0.05, 0.05, 0.01]} />
                    <meshStandardMaterial color={COLORS.buttonGreen} />
                </mesh>
                {/* 状态指示 */}
                <mesh position={[0.18, 0.06, 0.15]}>
                    <boxGeometry args={[0.025, 0.08, 0.01]} />
                    <meshStandardMaterial color={isClosed ? '#22c55e' : '#ef4444'} emissive={isClosed ? '#22c55e' : '#ef4444'} emissiveIntensity={0.6} />
                </mesh>
            </group>

            {/* 标签 - 当选中或当前步骤时隐藏，避免与面板重叠 */}
            {!isSelected && !isCurrentStep && (
                <>
                    <mesh position={[0, h - 0.06, 0.26]}>
                        <planeGeometry args={[w - 0.08, 0.08]} />
                        <meshBasicMaterial color="#fff" />
                    </mesh>
                    <Label3D position={[0, h - 0.06, 0.28]} text={deviceId} color="#1a1a1a" size="sm" />
                    {/* 类型标签 */}
                    <Label3D position={[0, h + 0.18, 0]} text={typeLabel} color="#94a3b8" size="sm" />
                </>
            )}

            {/* 红绿灯 */}
            <mesh position={[-0.15, 1.7, 0.26]}>
                <sphereGeometry args={[0.02, 10, 10]} />
                <meshStandardMaterial color={COLORS.buttonRed} emissive={!isClosed ? COLORS.buttonRed : '#000'} emissiveIntensity={!isClosed ? 0.6 : 0} />
            </mesh>
            <mesh position={[0, 1.7, 0.26]}>
                <sphereGeometry args={[0.02, 10, 10]} />
                <meshStandardMaterial color={COLORS.buttonGreen} emissive={isClosed ? COLORS.buttonGreen : '#000'} emissiveIntensity={isClosed ? 0.6 : 0} />
            </mesh>

            {/* LOTO 挂牌 - 带摆动动画 */}
            {hasLOTO && (
                <group ref={lotoRef} position={[0, 1.3, 0.35]}>
                    {/* 锁扣 */}
                    <mesh position={[0, 0.08, -0.02]}>
                        <torusGeometry args={[0.03, 0.008, 8, 16]} />
                        <meshStandardMaterial color="#ef4444" metalness={0.6} roughness={0.3} />
                    </mesh>
                    {/* 牌子 */}
                    <mesh>
                        <boxGeometry args={[0.2, 0.12, 0.01]} />
                        <meshStandardMaterial color={COLORS.warning} />
                    </mesh>
                    <Label3D position={[0, 0, 0.02]} text="⚠禁止" color="#000" size="sm" />
                </group>
            )}

            {/* 操作面板 */}
            {(isSelected || isCurrentStep) && (
                <Html position={[w / 2 + 0.3, 1, 0]} distanceFactor={4}>
                    <div style={{
                        background: isCurrentStep ? 'linear-gradient(135deg, #f59e0b, #d97706)' : 'rgba(15, 23, 42, 0.95)',
                        border: `2px solid ${isCurrentStep ? '#fbbf24' : '#475569'}`,
                        borderRadius: '6px', padding: '6px 8px', minWidth: '115px', pointerEvents: 'auto',
                    }}>
                        <div style={{ color: isCurrentStep ? '#000' : '#60a5fa', fontWeight: 700, fontSize: '11px', marginBottom: '3px' }}>
                            {isCurrentStep && '👉 '}{deviceId}
                        </div>
                        <div style={{ fontSize: '9px', color: isCurrentStep ? '#333' : '#94a3b8', marginBottom: '5px', lineHeight: 1.2 }}>
                            {isClosed ? '✓合闸' : '✕分闸'} | {state.pos === 'CONNECTED' ? 'C' : state.pos === 'TEST' ? 'T' : 'D'}
                            {hasLOTO && <span style={{ color: '#dc2626' }}> ⚠挂牌</span>}
                        </div>
                        <div style={{ display: 'flex', gap: '2px', flexWrap: 'wrap' }}>
                            {(cabinetType === 'switch'
                                ? [{ type: isClosed ? 'SWITCH_OFF' : 'SWITCH_ON', text: isClosed ? '分闸' : '合闸' }]
                                : [
                                    { type: isClosed ? 'OPEN' : 'CLOSE', text: isClosed ? '分闸' : '合闸' },
                                    { type: 'CHARGE', text: '储能' },
                                    { type: 'RACK_IN', text: '摇入' },
                                    { type: 'RACK_OUT', text: '摇出' },
                                ]).map(control => {
                                    const check = getSimBridge().checkActionAllowed({ type: control.type as Action['type'], deviceId });
                                    return <button key={control.type} disabled={!check.allowed} title={check.message}
                                        style={{ padding: '4px', fontSize: '8px', background: '#475569', color: '#fff',
                                            border: 'none', borderRadius: '3px', opacity: check.allowed ? 1 : 0.4,
                                            cursor: check.allowed ? 'pointer' : 'not-allowed' }}
                                        onClick={e => { e.stopPropagation(); onAction({ type: control.type as Action['type'], deviceId }); }}>
                                        {control.text}
                                    </button>;
                                })}
                        </div>
                    </div>
                </Html>
            )}
        </group>
    );
}

// 需要 React import for useRef
import React from 'react';

// ============ 简化柜体组件引用 ============
import {
    DrawerCabinet,
    CapacitorCabinet,
    SpareCabinet,
    BusPassCabinet,
    ChillerCabinet,
    FilterCabinet,
    MotorCabinet
} from './cabinets';

// ============ 象限渲染器主组件 ============
export function QuadrantRenderer({
    quadrant,
    cabinets,
    breakers,
    nodes: _nodes,
    selectedDeviceId,
    currentStepDevice,
    onDeviceSelect,
    onCabinetClick,
    onAction,
    rotationY = 0,
    hiddenCabinetId,
}: QuadrantRendererProps) {
    const q = quadrant;

    return (
        <group position={[q.cx, 0, q.cz]} rotation={[0, rotationY, 0]}>
            <QuadrantLabel position={[0, 0.1, -5]} text={q.label} color={q.labelColor} />

            {/* 母线已取消显示
            <Busbar
                position={[0, 2.2, -2]}
                length={14}
                label={q.busLabel}
                energized={nodes[q.busLabel]?.energized ?? false}
                source={nodes[q.busLabel]?.source ?? null}
            />
            */}

            {cabinets.map(cab => {
                // 第一人称模式下隐藏目标柜体
                if (hiddenCabinetId && cab.id === hiddenCabinetId) {
                    return null;
                }
                // 如果旋转了180度，反转dx以保持从左到右升序排列
                const adjustedDx = rotationY === Math.PI ? -cab.dx : cab.dx;
                const pos: [number, number, number] = [adjustedDx, 0, 0];
                const isSelected = selectedDeviceId === cab.id;
                const handleClick = () => onDeviceSelect(cab.id);

                // 根据柜体类型渲染不同组件
                switch (cab.type) {
                    case 'drawer':
                        return <DrawerCabinet key={cab.id} position={pos} deviceId={cab.id}
                            drawerCount={cab.rows ?? 0} label={cab.label}
                            isSelected={isSelected} onClick={handleClick} />;

                    case 'capacitor':
                        return <CapacitorCabinet key={cab.id} position={pos} deviceId={cab.id}
                            label={cab.label} isSelected={isSelected} onClick={handleClick} />;

                    case 'spare':
                        return <SpareCabinet key={cab.id} position={pos} deviceId={cab.id}
                            label={cab.label} isSelected={isSelected} onClick={handleClick} />;

                    case 'buspass':
                        return <BusPassCabinet key={cab.id} position={pos} deviceId={cab.id}
                            label={cab.label} isSelected={isSelected} onClick={handleClick} />;

                    case 'chiller':
                        return <ChillerCabinet key={cab.id} position={pos} deviceId={cab.id}
                            label={cab.label} rating={cab.rating}
                            isSelected={isSelected} onClick={handleClick} />;

                    case 'filter':
                        return <FilterCabinet key={cab.id} position={pos} deviceId={cab.id}
                            label={cab.label} isSelected={isSelected} onClick={handleClick} />;

                    case 'motor':
                        return <MotorCabinet key={cab.id} position={pos} deviceId={cab.id}
                            label={cab.label} isSelected={isSelected} onClick={handleClick} />;

                    // 可操作设备：main, tie, tie_loto, switch, ats, gen
                    default:
                        return <MasterpactCabinet key={cab.id} position={pos} deviceId={cab.id}
                            state={breakers[cab.id] || { contact: 'OPEN', pos: 'DISCONNECTED', tag_LOTO: cab.type === 'tie_loto' ? 'ON' : undefined }}
                            cabinetType={cab.type as 'main' | 'tie' | 'tie_loto' | 'switch' | 'ats' | 'gen'}
                            isSelected={isSelected} isCurrentStep={currentStepDevice === cab.id}
                            onClick={() => onCabinetClick(cab.id, cab.type)} onAction={onAction} />;
                }
            })}
        </group>
    );
}

export default QuadrantRenderer;
