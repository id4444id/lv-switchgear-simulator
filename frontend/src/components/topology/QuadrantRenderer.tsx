import type {SupplyObservationFocus} from './supplyObservationFocus';
import { resolveCabinetMotion } from '../../config/cabinetMotion';
import { runImmediateDeviceOperation } from '../../animation/deviceOperation';
import { deviceViewForId, type DeviceView } from '../../config/deviceView';
/**
 * 象限渲染器组件
 * 负责渲染单个变压器象限的所有柜体
 */

import { memo, useCallback, useMemo, useState, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { QuadrantLabel } from './SceneHelpers';
import {SupplyObservation3D} from './SupplyObservations3D';
import {projectSupplyObservations,supplyObservationSelected,type SupplyObservation} from './supplyObservationProjection';
import { Label3D } from './cabinets/Label3D';
import type {
    CabinetConfig,
    QuadrantConfig,
} from '../../config';
import { COLORS, getCabinetTopColor } from '../../config';
import { getSimBridge } from '../../bridge/SimBridge';
import type { BreakerState, SwitchState, ATSState, NodeState, Action, TeachingVisual } from '../../types';

// ============ 类型 ============
export interface QuadrantRendererProps {
    quadrant: QuadrantConfig;
    cabinets: CabinetConfig[];
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    nodes: Record<string, NodeState>;
    selectedDeviceId: string | null;
    currentStepDevice: string | null;
    onDeviceSelect: (deviceId: string | null) => void;
    onCabinetClick: (deviceId: string, cabType: string) => void;
    onAction: (action: Action) => import('../../types').ActionResult | void;
    rotationY?: number; // 象限旋转角度（弧度），用于实现面对面布局
    hiddenCabinetId?: string | null;
    supplyObservationDocked?:boolean;
    supplyObservation?:SupplyObservation;
    supplyObservationScope?:string;
    supplyFocusController?:SupplyObservationFocus;
    teachingVisual?: TeachingVisual | null;
    onSupplyObserve?:()=>void;
    onSupplyDismiss?:()=>void; // 第一人称模式下隐藏的柜体ID
}

// ============ Masterpact 断路器柜（可操作设备）============
interface MasterpactCabinetProps {
    position: [number, number, number];
    deviceId: string;
    view: DeviceView;
    cabinetType: 'main' | 'tie' | 'tie_loto' | 'switch' | 'ats' | 'gen';
    isSelected: boolean;
    isCurrentStep: boolean;
    teachingVisual?: TeachingVisual | null;
    onClick: () => void;
    onAction: (action: Action) => import('../../types').ActionResult | void;
}

function MasterpactCabinet({
    position, deviceId, view, cabinetType,
    isSelected, isCurrentStep, teachingVisual, onClick, onAction,
}: MasterpactCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const glowRef = React.useRef<THREE.Mesh>(null);
    const lotoRef = useRef<THREE.Group>(null);
    const bypassRef = useRef<THREE.Mesh>(null);
    const breakerGroupRef = useRef<THREE.Group>(null);  // P2 性能优化: ref 驱动

    const isClosed = view.closed === true;
    const isOpen = view.closed === false;
    const hasLOTO = view.kind === 'ACB_DRAWOUT' && view.tag_LOTO === 'ON';
    const drawoutPosition = view.kind === 'ACB_DRAWOUT' ? view.pos : undefined;

    // === 阻尼平滑动画 - 使用 ref 驱动 (避免 React 重渲染) ===
    const motion = resolveCabinetMotion(getSimBridge().getDeviceProfile(deviceId));
    const targetRackOffset = drawoutPosition ? motion.bodyDepth[drawoutPosition] : 0;
    const currentRackOffset = useRef(targetRackOffset);

    useFrame((s, delta) => {
        // 高亮呼吸动画
        if (glowRef.current && isCurrentStep) {
            (glowRef.current.material as THREE.MeshBasicMaterial).opacity =
                0.1 + Math.sin(s.clock.elapsedTime * 4) * 0.05;
        }

        // ATS 旁路手柄：教学手动核对时转到中间位；不改变接点。
        if (bypassRef.current) {
            const targetBypass = teachingVisual?.kind === 'ATS_MANUAL' && teachingVisual.deviceId === deviceId ? -.35
                : view.kind === 'ATS_ASCO_BYPASS' && view.mode === 'MANUAL' ? -.35
                : view.kind === 'ATS_ASCO_BYPASS' && view.bypassHandle === 'BYPASS' ? -.6
                : view.kind === 'ATS_ASCO_BYPASS' && view.bypassHandle === 'ISOLATE' ? .6 : 0;
            bypassRef.current.rotation.z += (targetBypass - bypassRef.current.rotation.z) * Math.min(1, delta * 6);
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
            {view.kind === 'ACB_DRAWOUT' && <group ref={breakerGroupRef} position={[0, 0.8, 0.1 + targetRackOffset]}>
                <mesh castShadow>
                    <boxGeometry args={[0.5, 0.55, 0.28]} />
                    <meshStandardMaterial color={COLORS.breaker} metalness={0.35} roughness={0.5} />
                </mesh>
                {/* MicroLogic */}
                <mesh position={[-0.1, 0.08, 0.15]}>
                    <boxGeometry args={[0.14, 0.16, 0.01]} />
                    <meshStandardMaterial color="#0a0a14" emissive={view.displayPower === true ? '#22c55e' : '#000'} emissiveIntensity={0.5} />
                </mesh>
                {/* OFF/ON 按钮 */}
                <mesh position={[0.1, 0.12, 0.15]}>
                    <boxGeometry args={[0.05, 0.05, 0.01]} />
                    <meshStandardMaterial color={COLORS.buttonRed} />
                </mesh>
                <mesh position={[0.1, 0.02, 0.15]}>
                    <boxGeometry args={[0.05, 0.05, 0.01]} />
                    <meshStandardMaterial color="#20252a" />
                </mesh>
                {/* 状态指示 */}
                <mesh position={[0.18, 0.06, 0.15]}>
                    <boxGeometry args={[0.025, 0.08, 0.01]} />
                    <meshStandardMaterial color={isClosed ? '#22c55e' : isOpen ? '#ef4444' : '#64748b'} emissive={isClosed ? '#22c55e' : isOpen ? '#ef4444' : '#000'} emissiveIntensity={0.6} />
                </mesh>
            </group>}

            {view.kind === 'SWITCH_FIXED_ROTARY' && <group position={[0, 1.1, .28]}>
                <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.17,.17,.03,24]} /><meshStandardMaterial color="#263849" /></mesh>
                <mesh position={[0,0,.04]} rotation={[0,0,view.closed === null ? -Math.PI / 4 : isClosed ? -Math.PI / 2 : 0]}><boxGeometry args={[.045,.25,.05]} /><meshStandardMaterial color="#d3b76a" /></mesh>
            </group>}
            {view.kind === 'ATS_ASCO_BYPASS' && <group position={[0,1.1,.28]}>
                <mesh><boxGeometry args={[.62,.46,.04]} /><meshStandardMaterial color="#263849" /></mesh>
                <Label3D position={[-.14,.13,.04]} text={`MODE ${view.mode ?? 'AUTO'}`} size="sm" color="#93c5fd" />
                <Label3D position={[.12,.13,.04]} text={`源 ${view.selectedSource ?? 'NONE'}`} size="sm" color={view.selectedSource === 'EMERGENCY' ? '#fca5a5' : '#86efac'} />
                <Label3D position={[0,-.02,.04]} text={`输出 ${view.contactMark}`} primary />
                <mesh position={[-.2,-.13,.05]}><sphereGeometry args={[.018,10,10]} /><meshStandardMaterial color="#22c55e" emissive={view.selectedSource === 'NORMAL' ? '#22c55e' : '#000'} emissiveIntensity={.6} /></mesh>
                <mesh position={[0,-.13,.05]}><sphereGeometry args={[.018,10,10]} /><meshStandardMaterial color="#ef4444" emissive={view.selectedSource === 'EMERGENCY' ? '#ef4444' : '#000'} emissiveIntensity={.6} /></mesh>
                <mesh position={[.2,-.13,.05]}><sphereGeometry args={[.018,10,10]} /><meshStandardMaterial color="#22c55e" emissive={view.contact === 'CLOSED' ? '#22c55e' : '#000'} emissiveIntensity={.6} /></mesh>
                {/* 蓝色旁路/隔离手柄：仅显示状态与教学手动核对，不改变接点 */}
                <mesh ref={bypassRef} position={[.27,.02,.06]}>
                    <boxGeometry args={[.035,.2,.035]} /><meshStandardMaterial color="#3b82f6" metalness={.45} roughness={.35} />
                </mesh>
                <Label3D position={[.27,-.16,.06]} text={`旁路 ${teachingVisual?.kind === 'ATS_MANUAL' && teachingVisual.deviceId === deviceId ? '手动核对' : view.bypassHandle ?? '未知'}${view.mode === 'MANUAL' ? ' · 手动' : ''}`} size="sm" color={teachingVisual?.kind === 'ATS_MANUAL' ? '#93c5fd' : '#94a3b8'} />
            </group>}

            {/* 全景仅保留进线与当前关注设备，其他编号在详细标签中查看。 */}
            {(
                <>
                    <mesh position={[0, h - 0.06, 0.26]}>
                        <planeGeometry args={[w - 0.08, 0.08]} />
                        <meshBasicMaterial color="#fff" />
                    </mesh>
                    <Label3D position={[0, h + 0.55, 0]} text={deviceId} color="#d5e7fb" size={cabinetType === 'main' || hovered || isSelected || isCurrentStep ? 'md' : 'sm'} highlight={isSelected || isCurrentStep || hovered} primary />
                    {/* 类型标签 */}
                    <Label3D position={[0, h + 0.18, 0]} text={`${typeLabel} · ${view.contactText}`} color="#94a3b8" size="sm" />
                </>
            )}

            {/* 红绿灯 */}
            <mesh position={[-0.15, 1.7, 0.26]}>
                <sphereGeometry args={[0.02, 10, 10]} />
                <meshStandardMaterial color={COLORS.buttonRed} emissive={isOpen ? COLORS.buttonRed : '#000'} emissiveIntensity={isOpen ? 0.6 : 0} />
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
                    <div className="scene-quick-controls" style={{
                        background: isCurrentStep ? 'linear-gradient(135deg, #f59e0b, #d97706)' : 'rgba(15, 23, 42, 0.95)',
                        border: `2px solid ${isCurrentStep ? '#fbbf24' : '#475569'}`,
                        borderRadius: '6px', padding: '6px 8px', minWidth: '115px', pointerEvents: 'auto',
                    }}>
                        <div style={{ color: isCurrentStep ? '#000' : '#60a5fa', fontWeight: 700, fontSize: '11px', marginBottom: '3px' }}>
                            {isCurrentStep && '👉 '}{deviceId}
                        </div>
                        <div style={{ fontSize: '9px', color: isCurrentStep ? '#333' : '#94a3b8', marginBottom: '5px', lineHeight: 1.2 }}>
                            {view.contactText} | {view.kind === 'ACB_DRAWOUT' ? view.position : view.kind === 'UNKNOWN' ? '设备状态未知' : '固定式'}
                            {hasLOTO && <span style={{ color: '#dc2626' }}> ⚠挂牌</span>}
                        </div>
                        <div style={{ display: 'flex', gap: '2px', flexWrap: 'wrap' }}>
                            {(view.kind === 'UNKNOWN' ? [] : view.kind === 'SWITCH_FIXED_ROTARY'
                                ? [{ type: isClosed ? 'SWITCH_OFF' : 'SWITCH_ON', text: isClosed ? '分闸' : '合闸' }]
                                : view.kind === 'ATS_ASCO_BYPASS' ? [{ type: isClosed ? 'ATS_OPEN_OUTPUT' : 'ATS_CLOSE_OUTPUT', text: isClosed ? '输出分闸' : '输出合闸' }] : [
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
                                        onClick={e => { e.stopPropagation(); runImmediateDeviceOperation(deviceId, control.type, () => { const result = onAction({ type: control.type as Action['type'], deviceId }); return result ?? { success: false, message: '动作未返回确认结果' }; }); }}>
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

const STATIC_CABINET_TYPES = new Set(['drawer', 'capacitor', 'spare', 'buspass', 'chiller', 'filter', 'motor']);

/** Unrelated electrical/safety publications do not rebuild static cabinet Html roots. */
const StaticCabinet = memo(function StaticCabinet({ cabinet, x, isSelected, isCurrentStep, teachingVisual, onDeviceSelect }: {
    cabinet: CabinetConfig; x: number; isSelected: boolean; isCurrentStep: boolean; teachingVisual?: TeachingVisual | null;
    onDeviceSelect: (id: string | null) => void;
}) {
    const position = useMemo<[number, number, number]>(() => [x, 0, 0], [x]);
    const onClick = useCallback(() => onDeviceSelect(cabinet.id), [cabinet.id, onDeviceSelect]);
    const visualDeviceId = teachingVisual && 'deviceId' in teachingVisual ? teachingVisual.deviceId : undefined;
    const visualBusId = teachingVisual && 'busId' in teachingVisual ? teachingVisual.busId : undefined;
    const visualActive = visualDeviceId === cabinet.id || (!!visualBusId && visualBusId === `BUS${cabinet.id.charAt(0)}`);
    const common = { position, deviceId: cabinet.id, label: cabinet.label, isSelected, onClick, isCurrentStep: isCurrentStep || visualActive, teachingVisual };
    switch (cabinet.type) {
        case 'drawer': return <DrawerCabinet {...common} drawerCount={cabinet.rows ?? 0} />;
        case 'capacitor': return <CapacitorCabinet {...common} />;
        case 'spare': return <SpareCabinet {...common} />;
        case 'buspass': return <BusPassCabinet {...common} />;
        case 'chiller': return <ChillerCabinet {...common} rating={cabinet.rating} />;
        case 'filter': return <FilterCabinet {...common} />;
        case 'motor': return <MotorCabinet {...common} />;
        default: return null;
    }
});

// ============ 象限渲染器主组件 ============
export function QuadrantRenderer({
    quadrant,
    cabinets,
    breakers,
    switches,
    ats,
    nodes,
    selectedDeviceId,
    currentStepDevice,
    onDeviceSelect,
    onCabinetClick,
    onAction,
    rotationY = 0,
    hiddenCabinetId, supplyObservationDocked, supplyObservation,supplyObservationScope,supplyFocusController,teachingVisual,onSupplyObserve,onSupplyDismiss,
}: QuadrantRendererProps) {
    const q = quadrant;
    const observed=supplyObservation??projectSupplyObservations({nodes}).find(item=>item.nodeId===q.busLabel);
    const surfaceColor=observed?.supply==='SUPPLIED'?'#164f53':observed?.supply==='NOT_SUPPLIED'?'#54482c':'#374151';

    return (
        <group position={[q.cx, 0, q.cz]} rotation={[0, rotationY, 0]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
                <planeGeometry args={[14, 6]} /><meshBasicMaterial color={surfaceColor} transparent opacity={0.65} />
            </mesh>
            {!supplyObservationDocked && (observed?<SupplyObservation3D focusController={supplyFocusController} scopeKey={supplyObservationScope??'unscoped'} observation={observed} position={[0,.1,-5]} selected={supplyObservationSelected(observed,selectedDeviceId)} onSelect={()=>onSupplyObserve?.()} onDismiss={()=>onSupplyDismiss?onSupplyDismiss():onDeviceSelect(null)}/>:<QuadrantLabel position={[0,.1,-5]} text={`${q.label} · 供电未知`} color="#cbd5e1"/>)}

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
                const isSelected = selectedDeviceId === cab.id;
                if (STATIC_CABINET_TYPES.has(cab.type)) {
                    return <StaticCabinet key={cab.id} cabinet={cab} x={adjustedDx} isSelected={isSelected}
                        isCurrentStep={currentStepDevice === cab.id} teachingVisual={teachingVisual} onDeviceSelect={onDeviceSelect} />;
                }
                const pos: [number, number, number] = [adjustedDx, 0, 0];
                switch (cab.type) {
                    // 可操作设备：main, tie, tie_loto, switch, ats, gen
                    default:
                        return <MasterpactCabinet key={cab.id} position={pos} deviceId={cab.id}
                            // This miniature renders contact/power/position only; visible controls
                            // below still perform fresh core prechecks, without unused CLOSE previews.
                            view={deviceViewForId(cab.id, { breakers, switches, ats }, {
                                busEnergized: nodes[q.busLabel]?.energized ?? null,
                                displayPower: breakers[cab.id] ? getSimBridge().getCabinet(cab.id).auxiliaryPower : null,
                                faultActive: getSimBridge().getDeviceSymptoms(cab.id).length > 0,
                                identity: getSimBridge().getDeviceProfile(cab.id),
                            })}
                            cabinetType={cab.type as 'main' | 'tie' | 'tie_loto' | 'switch' | 'ats' | 'gen'}
                            isSelected={isSelected} isCurrentStep={currentStepDevice === cab.id} teachingVisual={teachingVisual}
                            onClick={() => onCabinetClick(cab.id, cab.type)} onAction={onAction} />;
                }
            })}
        </group>
    );
}

export default QuadrantRenderer;
