/**
 * 柜体内部详细 3D 场景
 * 仅在第一人称模式下渲染，包含完整的操作界面
 */

import { Suspense } from 'react';
import { Html } from '@react-three/drei';
import type { BreakerState, Action } from '../../types';
import { BreakerControls3DOrchestrated } from './BreakerControls3DOrchestrated';
import { RackingMechanism3D } from './RackingMechanism3D';
import { Wrench } from 'lucide-react';

interface CabinetInterior3DProps {
    deviceId: string;
    state: BreakerState;
    label: string;
    position: [number, number, number];
    onAction: (action: Action) => void;
}

export function CabinetInterior3D({
    deviceId,
    state,
    label,
    position,
    onAction,
}: CabinetInterior3DProps) {
    const isClosed = state.contact === 'CLOSED';
    const canOperate = !isClosed; // 只有分闸状态才能操作摇柄

    // 处理位置变化
    const handlePositionChange = (newPos: 'CONNECTED' | 'TEST' | 'DISCONNECTED') => {
        const actionType = newPos === 'CONNECTED' ? 'RACK_IN' : 'RACK_OUT';
        onAction({
            type: actionType,
            deviceId,
            payload: { position: newPos }
        });
    };

    return (
        <group position={[position[0], position[1], position[2] + 0.8]}>
            {/* 柜体内部背景 */}
            <mesh position={[0, 1, -0.3]}>
                <boxGeometry args={[1.2, 2.2, 0.02]} />
                <meshStandardMaterial color="#1e293b" />
            </mesh>

            {/* 柜体侧壁 */}
            <mesh position={[-0.6, 1, 0]} rotation={[0, Math.PI / 2, 0]}>
                <boxGeometry args={[0.6, 2.2, 0.02]} />
                <meshStandardMaterial color="#334155" />
            </mesh>
            <mesh position={[0.6, 1, 0]} rotation={[0, Math.PI / 2, 0]}>
                <boxGeometry args={[0.6, 2.2, 0.02]} />
                <meshStandardMaterial color="#334155" />
            </mesh>

            {/* 顶部标识条 */}
            <mesh position={[0, 2.05, 0]}>
                <boxGeometry args={[1.2, 0.08, 0.02]} />
                <meshStandardMaterial color="#1e3a5f" />
            </mesh>

            {/* 设备标识 */}
            <Html position={[0, 2.15, 0]} center style={{ pointerEvents: 'none' }}>
                <div style={{
                    background: 'linear-gradient(135deg, #1e40af, #3b82f6)',
                    color: '#fff',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    fontSize: '16px',
                    fontWeight: 700,
                    boxShadow: '0 2px 12px rgba(59, 130, 246, 0.5)',
                }}>
                    {deviceId} - {label}
                </div>
            </Html>

            {/* Schneider 铭牌 */}
            <group position={[0.4, 1.8, 0.01]}>
                <mesh>
                    <boxGeometry args={[0.25, 0.35, 0.01]} />
                    <meshStandardMaterial color="#1e293b" />
                </mesh>
                <Html center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '10px',
                        color: '#94a3b8',
                        textAlign: 'center',
                        lineHeight: 1.4,
                    }}>
                        <div style={{ fontWeight: 700, color: '#fff' }}>Masterpact</div>
                        <div style={{ color: '#60a5fa' }}>MT32 H1</div>
                        <div>Ui: 1000V</div>
                        <div>In: 3200A</div>
                        <div>Icu: 66kA</div>
                    </div>
                </Html>
            </group>

            {/* 断路器控制区 - 使用 Orchestrator 版本 */}
            <Suspense fallback={null}>
                <BreakerControls3DOrchestrated
                    state={state}
                    deviceId={deviceId}
                    onAction={onAction}
                />
            </Suspense>

            {/* 摇柄机构区 */}
            <Suspense fallback={null}>
                <RackingMechanism3D
                    position={state.pos}
                    canOperate={canOperate}
                    onPositionChange={handlePositionChange}
                />
            </Suspense>

            {/* 底部操作说明 */}
            <Html position={[0, 0.15, 0.2]} center style={{ pointerEvents: 'none' }}>
                <div style={{
                    background: 'rgba(0, 0, 0, 0.9)',
                    color: '#e2e8f0',
                    padding: '12px 16px',
                    borderRadius: '8px',
                    fontSize: '14px',
                    maxWidth: '280px',
                    lineHeight: 1.6,
                    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.4)',
                }}>
                    <div style={{ fontWeight: 700, color: '#fff', marginBottom: '8px', fontSize: '16px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Wrench size={18} />操作指南
                    </div>
                    <div>1. 点击<span style={{ color: '#f97316', fontWeight: 600 }}>红/绿按钮</span>分合闸</div>
                    <div>2. 分闸后可操作<span style={{ color: '#22c55e', fontWeight: 600 }}>摇柄机构</span></div>
                    <div>3. 摇柄流程: 插入→拉出→Release→旋转</div>
                    <div style={{ color: '#94a3b8', marginTop: '8px', fontSize: '12px' }}>
                        按 ESC 退出第一视角
                    </div>
                </div>
            </Html>

            {/* 环境光照 */}
            <pointLight position={[0, 1.5, 0.5]} intensity={0.5} color="#fff" />
            <pointLight position={[-0.4, 0.8, 0.3]} intensity={0.2} color="#60a5fa" />
        </group>
    );
}

export default CabinetInterior3D;
