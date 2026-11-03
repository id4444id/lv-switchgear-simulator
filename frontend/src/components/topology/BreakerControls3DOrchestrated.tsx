/**
 * 断路器控制按钮 3D 组件 (Orchestrator 版本)
 * 基于 Masterpact MT32 H1 真实设计
 * 使用 ActionOrchestrator 统一管理动画与状态提交
 */

import { useRef, useEffect, useCallback } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { BreakerState, Action, ActionType, ActionResult } from '../../types';
import { useActionOrchestrator, type ActionValidation } from '../../hooks';
import { useBreakerValidator } from '../../hooks/useActionValidator';
import { getSimBridge } from '../../bridge/SimBridge';

interface BreakerControls3DProps {
    state: BreakerState;
    deviceId: string;
    /** 
     * Action 派发回调 - 可选
     * 如果不提供，将直接使用 SimBridge.dispatch 并返回结果
     */
    onAction?: (action: Action) => void;
}

export function BreakerControls3DOrchestrated({ state, deviceId, onAction }: BreakerControls3DProps) {
    // 3D mesh refs
    const offButtonRef = useRef<THREE.Mesh>(null);
    const onButtonRef = useRef<THREE.Mesh>(null);
    const chargeHandleRef = useRef<THREE.Mesh>(null);
    const statusIndicatorRef = useRef<THREE.Mesh>(null);
    const rootRef = useRef<THREE.Group>(null);

    // 储能动画状态 (保留原有逻辑，因为 CHARGE 是长动画)
    const chargeState = useRef({ charging: false, progress: 0 });

    // 使用规则验证器
    const validation = useBreakerValidator(deviceId, state);

    // 获取验证结果的回调
    const getValidation = useCallback((actionType: ActionType): ActionValidation => {
        switch (actionType) {
            case 'OPEN': return validation.canOpen;
            case 'CLOSE': return validation.canClose;
            case 'CHARGE': return { allowed: state.spring_energy === 'DISCHARGED' };
            default: return { allowed: true };
        }
    }, [validation, state.spring_energy]);

    /**
     * 真正的 dispatch 函数 - 返回执行结果
     * 如果提供了 onAction prop，则同时调用；但结果来自 SimBridge
     */
    const dispatchAction = useCallback((action: Action): ActionResult => {
        const bridge = getSimBridge();
        const result = bridge.dispatch({
            type: action.type,
            deviceId: action.deviceId || deviceId,
            payload: action.payload,
        });
        // 同时调用外部回调（用于兼容旧代码）
        onAction?.(action);
        return result;
    }, [deviceId, onAction]);

    // 使用 ActionOrchestrator
    const orchestrator = useActionOrchestrator({
        deviceId,
        onAction: dispatchAction,
        getValidation,
    });

    // 将 mesh refs 同步到 orchestrator
    useEffect(() => {
        orchestrator.refs.current = {
            offButton: offButtonRef.current,
            onButton: onButtonRef.current,
            chargeHandle: chargeHandleRef.current,
            statusIndicator: statusIndicatorRef.current,
            root: rootRef.current,
        };
    });

    const isClosed = state.contact === 'CLOSED';
    const isConnected = state.pos === 'CONNECTED';
    const isCharged = state.spring_energy !== 'DISCHARGED';
    const hasLOTO = state.tag_LOTO === 'ON';

    // 储能动画 (保留原有 useFrame 逻辑)
    useFrame((_, delta) => {
        if (chargeState.current.charging && chargeHandleRef.current) {
            chargeState.current.progress += delta * 3;
            const phase = Math.sin(chargeState.current.progress * Math.PI * 2) * 0.5 + 0.5;
            chargeHandleRef.current.position.y = 0.6 - phase * 0.15;

            if (chargeState.current.progress > 2) {
                chargeState.current.charging = false;
                chargeState.current.progress = 0;
                // 储能动画结束，派发 CHARGE action
                dispatchAction({ type: 'CHARGE', deviceId });
            }
        }
    });

    // 分闸操作 - 使用 orchestrator
    const handleOpen = useCallback(() => {
        if (orchestrator.isBusy) return;
        orchestrator.runAction('OPEN');
    }, [orchestrator]);

    // 合闸操作 - 使用 orchestrator
    const handleClose = useCallback(() => {
        if (orchestrator.isBusy) return;
        orchestrator.runAction('CLOSE');
    }, [orchestrator]);

    // 储能操作 (保留原有逻辑，因为动画复杂)
    const handleCharge = useCallback(() => {
        if (chargeState.current.charging || isCharged) return;
        chargeState.current.charging = true;
        chargeState.current.progress = 0;
    }, [isCharged]);

    return (
        <group ref={rootRef} position={[0, 0.8, 0]}>
            {/* 断路器本体框架 */}
            <mesh castShadow>
                <boxGeometry args={[0.6, 0.65, 0.35]} />
                <meshStandardMaterial color="#2d3748" metalness={0.35} roughness={0.5} />
            </mesh>

            {/* MicroLogic 5.0 E 控制单元 */}
            <group position={[-0.15, 0.12, 0.18]}>
                <mesh>
                    <boxGeometry args={[0.18, 0.22, 0.02]} />
                    <meshStandardMaterial color="#1a1a24" />
                </mesh>
                {/* LCD 显示屏 */}
                <mesh position={[0, 0.04, 0.012]}>
                    <boxGeometry args={[0.14, 0.1, 0.005]} />
                    <meshStandardMaterial
                        color="#0a2818"
                        emissive={isClosed ? '#22c55e' : '#444'}
                        emissiveIntensity={0.4}
                    />
                </mesh>
                {/* 电流值显示 */}
                <Html position={[0, 0.04, 0.02]} center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '6px',
                        fontFamily: 'monospace',
                        color: isClosed ? '#4ade80' : '#666',
                        textShadow: isClosed ? '0 0 4px #22c55e' : 'none',
                    }}>
                        {isClosed ? '2.35 kA' : '0.00 kA'}
                    </div>
                </Html>
                {/* 控制按钮组 */}
                <group position={[0, -0.08, 0.01]}>
                    {[-0.035, -0.012, 0.012, 0.035].map((x, i) => (
                        <mesh key={i} position={[x, 0, 0]}>
                            <boxGeometry args={[0.02, 0.02, 0.008]} />
                            <meshStandardMaterial color="#333" />
                        </mesh>
                    ))}
                </group>
            </group>

            {/* Push OFF 按钮 - 红色 */}
            <group position={[0.12, 0.15, 0.18]}>
                <mesh
                    ref={offButtonRef}
                    onClick={handleOpen}
                    onPointerOver={(e) => {
                        e.stopPropagation();
                        document.body.style.cursor = validation.canOpen.allowed ? 'pointer' : 'not-allowed';
                    }}
                    onPointerOut={() => { document.body.style.cursor = 'auto'; }}
                >
                    <boxGeometry args={[0.08, 0.06, 0.02]} />
                    <meshStandardMaterial
                        color={isClosed ? '#dc2626' : '#7f1d1d'}
                        emissive={isClosed ? '#dc2626' : '#000'}
                        emissiveIntensity={isClosed ? 0.3 : 0}
                    />
                </mesh>
                <Html position={[0, -0.05, 0]} center style={{ pointerEvents: 'none' }}>
                    <div style={{ fontSize: '5px', color: '#fff', fontWeight: 600 }}>O OFF</div>
                </Html>
            </group>

            {/* Push ON 按钮 - 绿色/黑色 */}
            <group position={[0.12, 0.05, 0.18]}>
                <mesh
                    ref={onButtonRef}
                    onClick={handleClose}
                    onPointerOver={(e) => {
                        e.stopPropagation();
                        document.body.style.cursor = validation.canClose.allowed ? 'pointer' : 'not-allowed';
                    }}
                    onPointerOut={() => { document.body.style.cursor = 'auto'; }}
                >
                    <boxGeometry args={[0.08, 0.06, 0.02]} />
                    <meshStandardMaterial
                        color={!isClosed && isConnected && isCharged ? '#16a34a' : '#1f2937'}
                        emissive={!isClosed && isConnected && isCharged ? '#16a34a' : '#000'}
                        emissiveIntensity={!isClosed && isConnected && isCharged ? 0.3 : 0}
                    />
                </mesh>
                <Html position={[0, -0.05, 0]} center style={{ pointerEvents: 'none' }}>
                    <div style={{ fontSize: '5px', color: '#fff', fontWeight: 600 }}>I ON</div>
                </Html>
            </group>

            {/* 状态指示窗 */}
            <group position={[0.22, 0.1, 0.18]}>
                <mesh ref={statusIndicatorRef}>
                    <boxGeometry args={[0.03, 0.1, 0.01]} />
                    <meshStandardMaterial
                        color={isClosed ? '#22c55e' : '#ef4444'}
                        emissive={isClosed ? '#22c55e' : '#ef4444'}
                        emissiveIntensity={0.7}
                    />
                </mesh>
                <Html position={[0, 0, 0.02]} center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '6px',
                        color: '#fff',
                        fontWeight: 700,
                        writingMode: 'vertical-rl',
                    }}>
                        {isClosed ? 'ON' : 'OFF'}
                    </div>
                </Html>
            </group>

            {/* CE/CT/CD 位置触点 LED */}
            <group position={[-0.2, -0.2, 0.18]}>
                <Html position={[0, 0.04, 0]} center style={{ pointerEvents: 'none' }}>
                    <div style={{ fontSize: '5px', color: '#94a3b8' }}>位置触点</div>
                </Html>
                {['CE', 'CT', 'CD'].map((label, i) => {
                    const isActive = state.position_contacts?.[label as 'CE' | 'CT' | 'CD'] ?? false;
                    return (
                        <group key={label} position={[(i - 1) * 0.06, 0, 0]}>
                            <mesh>
                                <sphereGeometry args={[0.012, 12, 12]} />
                                <meshStandardMaterial
                                    color={isActive ? '#22c55e' : '#333'}
                                    emissive={isActive ? '#22c55e' : '#000'}
                                    emissiveIntensity={isActive ? 0.8 : 0}
                                />
                            </mesh>
                            <Html position={[0, -0.025, 0]} center style={{ pointerEvents: 'none' }}>
                                <div style={{ fontSize: '4px', color: isActive ? '#4ade80' : '#666' }}>{label}</div>
                            </Html>
                        </group>
                    );
                })}
            </group>

            {/* 储能手柄 */}
            <group position={[-0.25, 0.2, 0.1]}>
                <mesh
                    ref={chargeHandleRef}
                    position={[0, 0.6, 0]}
                    onClick={handleCharge}
                    onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'grab'; }}
                    onPointerOut={() => { document.body.style.cursor = 'auto'; }}
                >
                    <cylinderGeometry args={[0.02, 0.015, 0.12, 8]} />
                    <meshStandardMaterial color="#475569" metalness={0.6} roughness={0.3} />
                </mesh>
                {/* 储能状态指示 */}
                <mesh position={[0, 0.68, 0.04]}>
                    <boxGeometry args={[0.05, 0.03, 0.008]} />
                    <meshStandardMaterial
                        color={isCharged ? '#22c55e' : '#f97316'}
                        emissive={isCharged ? '#22c55e' : '#f97316'}
                        emissiveIntensity={0.5}
                    />
                </mesh>
                <Html position={[0, 0.68, 0.05]} center style={{ pointerEvents: 'none' }}>
                    <div style={{ fontSize: '4px', color: '#fff' }}>
                        {isCharged ? 'CHG' : 'DIS'}
                    </div>
                </Html>
            </group>

            {/* 接入状态显示 */}
            <group position={[0.15, -0.25, 0.18]}>
                <Html center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '5px',
                        color: '#94a3b8',
                        background: 'rgba(0,0,0,0.6)',
                        padding: '2px 4px',
                        borderRadius: '2px',
                    }}>
                        <div>一次: <span style={{ color: state.engagement?.primary_clusters === 'ENGAGED' ? '#4ade80' : '#f97316' }}>
                            {state.engagement?.primary_clusters === 'ENGAGED' ? '接入' : '断开'}
                        </span></div>
                        <div>二次: <span style={{ color: state.engagement?.secondary_control === 'ENGAGED' ? '#4ade80' : '#f97316' }}>
                            {state.engagement?.secondary_control === 'ENGAGED' ? '接入' : '断开'}
                        </span></div>
                    </div>
                </Html>
            </group>

            {/* LOTO 挂牌 */}
            {hasLOTO && (
                <group position={[0, 0.35, 0.2]}>
                    <mesh>
                        <boxGeometry args={[0.15, 0.1, 0.01]} />
                        <meshStandardMaterial color="#fbbf24" />
                    </mesh>
                    <Html center style={{ pointerEvents: 'none' }}>
                        <div style={{ fontSize: '6px', color: '#000', fontWeight: 700 }}>⚠ 禁止合闸</div>
                    </Html>
                </group>
            )}

            {/* 忙碌状态指示 */}
            {orchestrator.isBusy && (
                <Html position={[0, 0.5, 0.2]} center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '6px',
                        color: '#60a5fa',
                        background: 'rgba(0,0,0,0.8)',
                        padding: '2px 6px',
                        borderRadius: '4px',
                    }}>
                        ⏳ 操作中...
                    </div>
                </Html>
            )}
        </group>
    );
}

export default BreakerControls3DOrchestrated;
