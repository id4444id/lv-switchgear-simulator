/**
 * 3D 配电室场景 - 基于真实负荷表精确建模
 * 布局：左上3# | 右上2# | 左下4# | 右下1#
 * 
 * 重构版本：使用拆分组件和外部配置
 */

import { Suspense, useState, useMemo, useCallback, useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Wrench } from 'lucide-react';

// 配置
import {
    QUADRANTS,
    T1_CABINETS,
    T2_CABINETS,
    T3_CABINETS,
    T4_CABINETS,
    getAllCabinets,
    isControllableCabinet,
} from '../../config';

// 类型
import type { BreakerState, SwitchState, ATSState, NodeState, Action, ActionResult } from '../../types';

// 拆分组件
import { QuadrantRenderer } from './QuadrantRenderer';
import { TieLine3D } from './TieLineSystem';
import { MainsSupplyLine3D } from './MainsSupplySystem';
import { Floor, Lighting, GuideArrow } from './SceneHelpers';

// 其他组件
import { MasterpactPanel, ATSASCO } from '../devices';
import { getBusForCabinet } from '../../config';
import { FirstPersonController, FirstPersonExitHint, FirstPersonControlsHint, FirstPersonCrosshair } from './FirstPersonController';
import { CabinetInterior3D } from './CabinetInterior3D';
import { DemoCameraController } from './DemoCameraController';

// ============ 类型 ============
interface SubstationSceneProps {
    nodes: Record<string, NodeState>;
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    selectedDeviceId: string | null;
    onDeviceSelect: (deviceId: string | null) => void;
    onAction: (action: Action) => ActionResult | void;
    currentStepDevice?: string | null;
    currentStepAction?: string | null;
    demoMode?: boolean;
}

// ============ 获取设备位置和朝向 ============
interface DevicePositionInfo {
    position: [number, number, number];
    rotationY: number; // 柜体朝向（弧度）
}

function getDevicePosition(deviceId: string): DevicePositionInfo | null {
    const all = [
        { q: QUADRANTS.T1, cabs: T1_CABINETS, rotY: 0 },
        { q: QUADRANTS.T2, cabs: T2_CABINETS, rotY: Math.PI },
        { q: QUADRANTS.T3, cabs: T3_CABINETS, rotY: Math.PI },
        { q: QUADRANTS.T4, cabs: T4_CABINETS, rotY: 0 },
    ];
    for (const { q, cabs, rotY } of all) {
        const c = cabs.find(x => x.id === deviceId);
        if (c) {
            // 应用象限旋转：T2/T3 旋转 180 度，dx 需要反转
            const adjustedDx = rotY === Math.PI ? -c.dx : c.dx;
            return {
                position: [q.cx + adjustedDx, 0, q.cz],
                rotationY: rotY
            };
        }
    }
    return null;
}

// ============ 主场景 ============
export function SubstationScene3D({
    nodes, breakers, switches, ats, selectedDeviceId, onDeviceSelect, onAction,
    currentStepDevice, currentStepAction, demoMode = false,
}: SubstationSceneProps) {
    const currentPos = currentStepDevice ? getDevicePosition(currentStepDevice) : null;

    // 操作面板状态
    const [panelDevice, setPanelDevice] = useState<string | null>(null);

    // 第一人称模式状态
    const [viewMode, setViewMode] = useState<'orbit' | 'firstPerson'>('orbit');
    const [fpTargetDevice, setFpTargetDevice] = useState<string | null>(null);

    // Demo模式: 自动打开当前步骤设备的操作面板
    useEffect(() => {
        if (demoMode && currentStepDevice) {
            const allCabinets = getAllCabinets();
            const cab = allCabinets.find(c => c.id === currentStepDevice);
            if (cab && ['main', 'tie', 'tie_loto'].includes(cab.type)) {
                queueMicrotask(() => setPanelDevice(currentStepDevice));
            }
        }
    }, [demoMode, currentStepDevice]);

    // 获取选中设备的信息
    const panelInfo = useMemo(() => {
        if (!panelDevice) return null;
        const allCabinets = getAllCabinets();
        const cab = allCabinets.find(c => c.id === panelDevice);
        if (!cab) return null;
        if (!isControllableCabinet(cab.type)) return null;

        // 所属母线：显式配置（getBusForCabinet），不再各自做首字符推断
        const busId = getBusForCabinet(cab.id);
        const busEnergized = nodes[busId]?.energized ?? false;
        const breakerState = breakers[cab.id];
        const atsState = ats[cab.id];
        const isClosed = breakerState?.contact === 'CLOSED';

        // 稳定示意值：由设备 id 哈希确定，同一设备同一状态数值不随渲染抖动（非电气计算结果）
        let electricalData = { I1: 0, I2: 0, I3: 0 };
        if (isClosed && busEnergized) {
            const h = (salt: number) => {
                let x = 2166136261 ^ salt;
                const key = cab.id + ':' + salt;
                for (let i = 0; i < key.length; i++) { x ^= key.charCodeAt(i); x = Math.imul(x, 16777619); }
                return ((x >>> 0) % 1000) / 1000;
            };
            const baseI = cab.type === 'main' ? 2.1 + (h(1) - 0.5) * 0.4 :
                cab.type === 'tie' ? 1.2 + h(2) * 0.3 : 0.8;
            electricalData = { I1: baseI, I2: baseI * 0.98, I3: baseI * 0.96 };
        }

        return {
            deviceId: cab.id,
            label: cab.label,
            rating: cab.rating || '3200A',
            cabinetType: cab.type,
            state: breakerState || { contact: 'OPEN' as const, pos: 'DISCONNECTED' as const, tag_LOTO: cab.type === 'tie_loto' ? 'ON' as const : undefined },
            atsState,
            electricalData
        };
    }, [panelDevice, breakers, ats, nodes]);

    // 获取第一人称目标设备信息
    const fpDeviceInfo = useMemo(() => {
        if (!fpTargetDevice) return null;
        const allCabinets = getAllCabinets();
        const cab = allCabinets.find(c => c.id === fpTargetDevice);
        if (!cab) return null;
        const posInfo = getDevicePosition(fpTargetDevice);
        if (!posInfo) return null;
        return {
            deviceId: cab.id,
            label: cab.label,
            position: posInfo.position,
            rotationY: posInfo.rotationY,
            state: breakers[cab.id] || { contact: 'OPEN' as const, pos: 'DISCONNECTED' as const }
        };
    }, [fpTargetDevice, breakers]);

    // 处理柜体点击
    const handleCabinetClick = useCallback((deviceId: string, cabType: string) => {
        onDeviceSelect(deviceId);
        if (isControllableCabinet(cabType as Parameters<typeof isControllableCabinet>[0])) {
            setPanelDevice(deviceId);
        }
    }, [onDeviceSelect]);

    // 进入第一人称模式
    const handleEnterFirstPerson = useCallback((deviceId: string) => {
        setFpTargetDevice(deviceId);
        setViewMode('firstPerson');
        setPanelDevice(null);
    }, []);

    // 退出第一人称模式
    const handleExitFirstPerson = useCallback(() => {
        setViewMode('orbit');
        setFpTargetDevice(null);
    }, []);

    // 切换操作面板（F键触发）
    const handleTogglePanel = useCallback(() => {
        if (fpTargetDevice) {
            setPanelDevice(prev => prev ? null : fpTargetDevice);
        }
    }, [fpTargetDevice]);

    // 第一人称模式标记 - 用于子组件判断是否需要特殊处理 raycast
    // 注意：R3F Canvas 的 events prop 需要返回完整的 EventManager 对象
    // 我们不使用 events prop，而是在第一人称组件内部处理 raycast 逻辑

    return (
        <div className={`scene-container ${panelDevice ? 'panel-open' : ''}`} style={{ width: '100%', height: '100%', position: 'relative' }}>
            <Canvas
                shadows
                camera={{ position: [0, 25, 32], fov: 40 }}
                style={{ background: 'linear-gradient(180deg, #1e293b 0%, #0f172a 100%)' }}
            >
                <Suspense fallback={null}>
                    {/* 视角控制 */}
                    {viewMode === 'orbit' ? (
                        demoMode ? (
                            <DemoCameraController
                                targetPosition={currentPos?.position ?? null}
                                demoMode={true}
                                zoomIn={!!currentStepDevice}
                            />
                        ) : (
                            <OrbitControls
                                enablePan enableZoom enableRotate
                                rotateSpeed={0.8}
                                minDistance={12} maxDistance={55}
                                minPolarAngle={Math.PI / 2.5}
                                maxPolarAngle={Math.PI / 2.5}
                                target={currentPos ? [currentPos.position[0], 1, currentPos.position[2]] : [0, 1, 0]}
                            />
                        )
                    ) : fpDeviceInfo && (
                        <FirstPersonController
                            enabled={viewMode === 'firstPerson'}
                            targetPosition={fpDeviceInfo.position}
                            targetRotationY={fpDeviceInfo.rotationY}
                            onExit={handleExitFirstPerson}
                            onTogglePanel={handleTogglePanel}
                        />
                    )}

                    <Lighting />
                    <Floor />

                    {currentPos && viewMode === 'orbit' && <GuideArrow targetPosition={currentPos.position} text={`请操作 ${currentStepDevice}`} />}

                    {/* 四象限渲染 - 面板朝内布局 */}
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T1}
                        cabinets={T1_CABINETS}
                        breakers={breakers}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={currentStepDevice || null}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T2}
                        cabinets={T2_CABINETS}
                        breakers={breakers}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={currentStepDevice || null}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        rotationY={Math.PI}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T3}
                        cabinets={T3_CABINETS}
                        breakers={breakers}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={currentStepDevice || null}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        rotationY={Math.PI}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T4}
                        cabinets={T4_CABINETS}
                        breakers={breakers}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={currentStepDevice || null}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />

                    {/* T1-T2 联络线 - 1AA5 在 T1 的 dx=0.5，2AA5 在 T2 的 dx=0.5 */}
                    <TieLine3D
                        startPos={[QUADRANTS.T1.cx + 0.5, 0, QUADRANTS.T1.cz]}
                        endPos={[QUADRANTS.T2.cx + 0.5, 0, QUADRANTS.T2.cz]}
                        label="T1-T2 联络"
                        breaker1State={breakers['1AA5']}
                        breaker2State={switches['2AA5'] || breakers['2AA5']}
                        breaker1Id="1AA5"
                        breaker2Id="2AA5"
                        color="#06b6d4"
                    />

                    {/* T3-T4 联络线 - 3AA6 在 T3 的 dx=0，4AA6 在 T4 的 dx=1 */}
                    <TieLine3D
                        startPos={[QUADRANTS.T3.cx + 0, 0, QUADRANTS.T3.cz]}
                        endPos={[QUADRANTS.T4.cx + 1, 0, QUADRANTS.T4.cz]}
                        label="T3-T4 联络"
                        breaker1State={breakers['3AA6']}
                        breaker2State={switches['4AA6'] || breakers['4AA6']}
                        breaker1Id="3AA6"
                        breaker2Id="4AA6"
                        color="#06b6d4"
                    />

                    {/* 市电I - 供给 BUS1 (T1) 和 BUS3 (T3) */}
                    {/* 1AA0 在 T1 的 dx=5.5，3AA0 在 T3 的 dx=-6.0 */}
                    <MainsSupplyLine3D
                        sourceLabel="市电 I"
                        color="#3b82f6"
                        targetBuses={[
                            { busId: 'BUS1', breakerId: '1AA0', position: [QUADRANTS.T1.cx + 5.5, 0, QUADRANTS.T1.cz] },
                            { busId: 'BUS3', breakerId: '3AA0', position: [QUADRANTS.T3.cx - 6.0, 0, QUADRANTS.T3.cz] },
                        ]}
                        breakers={breakers}
                        nodes={nodes}
                    />

                    {/* 市电II - 供给 BUS2 (T2) 和 BUS4 (T4) */}
                    {/* 2AA0 在 T2 的 dx=6.5，4AA0 在 T4 的 dx=-5.0 */}
                    <MainsSupplyLine3D
                        sourceLabel="市电 II"
                        color="#f97316"
                        targetBuses={[
                            { busId: 'BUS2', breakerId: '2AA0', position: [QUADRANTS.T2.cx + 6.5, 0, QUADRANTS.T2.cz] },
                            { busId: 'BUS4', breakerId: '4AA0', position: [QUADRANTS.T4.cx - 5.0, 0, QUADRANTS.T4.cz] },
                        ]}
                        breakers={breakers}
                        nodes={nodes}
                    />

                    {/* 第一人称模式下渲染柜体内部 */}
                    {viewMode === 'firstPerson' && fpDeviceInfo && (
                        <CabinetInterior3D
                            deviceId={fpDeviceInfo.deviceId}
                            state={fpDeviceInfo.state}
                            label={fpDeviceInfo.label}
                            position={fpDeviceInfo.position}
                            onAction={onAction}
                        />
                    )}

                </Suspense>
            </Canvas>

            {/* 第一人称模式 UI 提示 */}
            <FirstPersonExitHint visible={viewMode === 'firstPerson'} />
            <FirstPersonControlsHint visible={viewMode === 'firstPerson'} />
            <FirstPersonCrosshair visible={viewMode === 'firstPerson'} />

            {/* 第一人称模式下的操作面板入口按钮 */}
            {viewMode === 'firstPerson' && fpDeviceInfo && !panelDevice && (
                <div style={{
                    position: 'fixed',
                    bottom: '100px',
                    right: '20px',
                    zIndex: 1000,
                }}>
                    <button
                        onClick={() => {
                            document.exitPointerLock?.();
                            setPanelDevice(fpTargetDevice);
                        }}
                        style={{
                            padding: '14px 24px',
                            background: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '10px',
                            fontSize: '15px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            boxShadow: '0 4px 16px rgba(59, 130, 246, 0.5)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                        }}
                    >
                        <Wrench size={16} />打开操作面板
                    </button>
                </div>
            )}

            {/* 操作面板：按设备类型选择专用面板（ATS 不再落入普通断路器界面） */}
            {panelInfo && panelInfo.cabinetType === 'ats' && panelInfo.atsState && (
                <ATSASCO
                    deviceId={panelInfo.deviceId}
                    label={panelInfo.label}
                    state={panelInfo.atsState}
                    isSelected={true}
                    onAction={onAction}
                    onClick={() => setPanelDevice(null)}
                />
            )}
            {panelInfo && panelInfo.cabinetType !== 'ats' && (
                <MasterpactPanel
                    deviceId={panelInfo.deviceId}
                    state={panelInfo.state}
                    label={panelInfo.label}
                    rating={panelInfo.rating}
                    cabinetType={panelInfo.cabinetType}
                    electricalData={panelInfo.electricalData}
                    onAction={onAction}
                    onClose={() => setPanelDevice(null)}
                    onEnterFirstPerson={() => handleEnterFirstPerson(panelInfo.deviceId)}
                    highlightAction={demoMode ? currentStepAction || undefined : undefined}
                />
            )}
        </div>
    );
}
