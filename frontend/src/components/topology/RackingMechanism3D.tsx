import { canOwnPointer, accumulatePointerMotion } from '../../hooks/cabinetGesture';
import { Label as PanelLabel } from './MasterpactFace3D';
/**
 * 摇柄倒闸机构 3D 交互组件
 * 抽出式断路器教学交互；行程及手势阈值不是实机参数
 *
 * 交互流程:
 * 1. 点击摇柄插入孔 → 摇柄插入
 * 2. 拖动摇柄 → 教学啮合手势完成
 * 3. 点击 Position Release 按钮 → 解锁旋转
 * 4. 拖动旋转摇柄 → 位置切换
 * 5. 到位后 Release 弹出阻挡
 */

import { rackingTravel, RACKING_POSITIONS } from '../../hooks/rackingModel';
import { resolveCabinetMotion, RACK_TOOL_MOTION } from '../../config/cabinetMotion';
import { getCabinetMechanismSpec } from 'lv-switchgear-sim-core';
import { getSimBridge } from '../../bridge';
import type { RefObject } from 'react';
import { useRef, useState, useCallback, useEffect } from 'react';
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
    bodyTargetRef: RefObject<number>;
    consoleTarget: RefObject<HTMLElement>;
    deviceId: string;
    position: BreakerPosition;
    canOperate: boolean;  // 是否可操作 (断路器需分闸)

}

// 位置箭头 X 坐标映射
const POSITION_ARROW_X: Record<BreakerPosition, number> = {
    'CONNECTED': -0.15,
    'TEST': 0,
    'DISCONNECTED': 0.15,
};

export function RackingMechanism3D({
    position,
    bodyTargetRef,
    canOperate,
    deviceId,
    consoleTarget,
}: RackingMechanism3DProps) {
    useThree(); // Access ThreeJS context (for future use)
    const profile = getSimBridge().getDeviceProfile(deviceId);
    const spec = getCabinetMechanismSpec(profile);
    const motion = resolveCabinetMotion(profile);
    const handleRef = useRef<THREE.Group>(null);
    const [initialToolPosition] = useState(() => getSimBridge().getCabinet(deviceId).racking.toolMotion !== 'STORED' ? RACK_TOOL_MOTION.inserted : RACK_TOOL_MOTION.tray);
    const previousPosition = useRef(position);
    const demoAnim = useRef<{ from: BreakerPosition; to: BreakerPosition; direction: 'CW' | 'CCW'; elapsed: number; duration: number } | null>(null);
    const previousInserted = useRef(getSimBridge().getCabinet(deviceId).racking.toolMotion === 'RETURNING' ? true : getSimBridge().getCabinet(deviceId).racking.handleInserted);
    const toolPath = useRef<THREE.Vector3[]>([]);
    const [toolMoving, setToolMoving] = useState(false);
    const socketRef = useRef<THREE.Mesh>(null);
    const releaseButtonRef = useRef<THREE.Mesh>(null);
    const arrowRef = useRef<THREE.Mesh>(null);
    const tickRefs = useRef<Array<THREE.Mesh | null>>([]);
    const blockedUntil = useRef(0);
    const blockedTimer = useRef<number | undefined>(undefined);
    const [blockedMessage, setBlockedMessage] = useState('');
    const [toolOwner, setToolOwner] = useState<string | null>(() => {
        const state = getSimBridge().getState();
        return Object.entries(state.cabinets ?? {}).find(([id, cabinet]) => id !== deviceId && cabinet.racking.toolMotion !== 'STORED')?.[0] ?? null;
    });

    useEffect(() => {
        const update = () => {
            const state = getSimBridge().getState();
            setToolOwner(Object.entries(state.cabinets ?? {}).find(([id, cabinet]) => id !== deviceId && cabinet.racking.toolMotion !== 'STORED')?.[0] ?? null);
        };
        update();
        const bridge = getSimBridge();
        return bridge.subscribe(update);
    }, [deviceId]);

    // 拖动状态
    const [isDragging, setIsDragging] = useState(false);
    const [isRotating, setIsRotating] = useState(false);
    // 累计拉出量（用于 movementY 累加）
    const accumulatedPull = useRef(0);
    const pointerLast = useRef({x:0,y:0});
    /** 当前手势的指针 ID（D-03）：多指/触屏时只认第一根按下的手指，第二根不参与 */
    const activePointer = useRef<number | null>(null);
    const rotationPending = useRef(0);
    /** 插入/收管的完成回调只允许发一次（D-04）：逐帧循环里同一个 toolMotion 不能重复下发命令 */
    const settleSent = useRef<'INSERTING' | 'RETURNING' | null>(null);
    const padPointer = useRef<number | null>(null);
    // 所有权属于本次按下，不属于组件挂载时的课程/视角epoch。
    const pointerEpoch = useRef<number | null>(null);

    // 使用摇柄动画状态机
    const racking = useRackingAnimation(deviceId);
    const abortRacking = racking.abort;

    // 摇柄旋转角度视觉效果
    const handleRotation = -racking.state.visualAngle * Math.PI / 180;

    // 箭头位置动画
    const arrowTargetX = POSITION_ARROW_X[racking.state.currentPosition];

    // 切柜/离开柜前时把未完成的插拔结算掉（D-04）：否则公共摇柄会永久停在 INSERTING/RETURNING
    useEffect(() => {
        // 恢复存档可能正处于插拔中；重建后对齐到逻辑停点，避免没有旧动画而永久占用。
        getSimBridge().settleCabinetMotion(deviceId);
        return () => {
        // 暂停时也要结算：用 bridge 的专用入口，不走会被暂停拦下的 dispatch
        getSimBridge().settleCabinetMotion(deviceId);
        };
    }, [deviceId]);

    const abortGesture = useCallback((pointerId?: number) => {
        if (pointerId !== undefined && activePointer.current !== pointerId && padPointer.current !== pointerId) return;
        const bridge = getSimBridge();
        const owned = activePointer.current !== null || padPointer.current !== null;
        const current = pointerEpoch.current === bridge.getOperationEpoch();
        // 先释放所有权，再提交取消；内核发布状态时不会重入同一取消。
        activePointer.current = null; padPointer.current = null; pointerEpoch.current = null;
        rotationPending.current = 0;
        setIsDragging(false); setIsRotating(false);
        if (owned && current && !bridge.isPaused()) abortRacking();
    }, [abortRacking]);

    // 原生取消、失焦、元素离开都归还当前手势；失效epoch只清本地，不修改新会话。
    useEffect(() => {
        const bridge = getSimBridge();
        const releasePointers = () => abortGesture();
        window.addEventListener('blur', releasePointers);
        const visibility = () => { if (document.hidden) releasePointers(); };
        document.addEventListener('visibilitychange', visibility);
        const unsubscribe = bridge.subscribe(() => {
            if (bridge.isPaused() || (pointerEpoch.current !== null && bridge.getOperationEpoch() !== pointerEpoch.current)) releasePointers();
        });
        return () => {
            unsubscribe();
            window.removeEventListener('blur', releasePointers);
            document.removeEventListener('visibilitychange', visibility);
            releasePointers();
        };
    }, [abortGesture, deviceId]);

    // 自动示范的摇出/摇入没有手工插柄手势；这里只做视觉序列（插柄→转动→收柄），不写内核状态。
    useEffect(() => {
        if (position === previousPosition.current) return;
        const from = previousPosition.current, to = position;
        previousPosition.current = to;
        if (getSimBridge().getMode() !== 'demo') return;
        const direction: 'CW' | 'CCW' = RACKING_POSITIONS.indexOf(to) > RACKING_POSITIONS.indexOf(from) ? 'CW' : 'CCW';
        demoAnim.current = { from, to, direction, elapsed: 0, duration: 1.4 };
    }, [position]);

    // 动画更新
    useFrame((_, delta) => {
        if (getSimBridge().isPaused()) return;
        const demo = demoAnim.current;
        if (demo) {
            demo.elapsed = Math.min(demo.duration, demo.elapsed + delta);
            const t = demo.elapsed / demo.duration;
            const ease = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            const bodyFrom = motion.bodyDepth[demo.from], bodyTo = motion.bodyDepth[demo.to];
            bodyTargetRef.current = bodyFrom + (bodyTo - bodyFrom) * ease;
            if (handleRef.current) {
                const insert = Math.min(1, t / .22);
                const stow = Math.max(0, (t - .78) / .22);
                const travel = Math.max(0, insert - stow);
                const tray = RACK_TOOL_MOTION.tray, inserted = RACK_TOOL_MOTION.inserted;
                handleRef.current.position.set(
                    tray[0] + (inserted[0] - tray[0]) * travel,
                    tray[1] + (inserted[1] - tray[1]) * travel,
                    tray[2] + (inserted[2] - tray[2]) * travel,
                );
                const turn = t < .22 ? 0 : t < .78 ? (t - .22) / .56 : 1;
                const sign = demo.direction === 'CW' ? 1 : -1;
                handleRef.current.rotation.z = -.45 + sign * (spec.stageDegrees * Math.PI / 180) * turn;
            }
            if (demo.elapsed >= demo.duration) {
                bodyTargetRef.current = bodyTo;
                if (handleRef.current) { handleRef.current.position.set(...RACK_TOOL_MOTION.tray); handleRef.current.rotation.z = -.45; }
                demoAnim.current = null;
            }
        } else {
            const travel = rackingTravel(position, racking.state.rotationDirection === 'CCW' ? -racking.state.rotationDeg : racking.state.rotationDeg, spec.stageDegrees);
            bodyTargetRef.current = motion.bodyDepth[travel.from] + (motion.bodyDepth[travel.to] - motion.bodyDepth[travel.from]) * travel.fraction;
        }
        // 箭头平滑移动
        if (arrowRef.current) {
            const currentX = arrowRef.current.position.x;
            const diff = arrowTargetX - currentX;
            if (Math.abs(diff) > 0.001) {
                arrowRef.current.position.x += diff * delta * 8;
            }
        }

        // 档位刻度：每 15° 一格，按当前档位进度点亮；只读视觉，不改变档位。
        const progress = Math.min(1, Math.abs(racking.state.rotationDeg) / Math.max(1, spec.stageDegrees));
        tickRefs.current.forEach((tick, index) => {
            const material = tick?.material as THREE.MeshStandardMaterial | undefined;
            if (!material) return;
            const on = (index + 1) / 12 <= progress + 0.001;
            material.color.set(on ? '#22c55e' : '#475569');
            material.emissive.set(on ? '#22c55e' : '#000000');
            material.emissiveIntensity = on ? .55 : 0;
        });

        // Position release 按钮动画
        if (releaseButtonRef.current) {
            const targetZ = racking.state.releasePopOut ? 0.02 : 0;
            const currentZ = releaseButtonRef.current.position.z;
            releaseButtonRef.current.position.z += (targetZ - currentZ) * delta * 10;
        }

        if (demo) return;
        // 摇柄位置动画
        if (handleRef.current) {
            const handle = handleRef.current;
            const inserted = racking.state.handleInserted;
            if (previousInserted.current !== inserted) {
                toolPath.current = [new THREE.Vector3(...RACK_TOOL_MOTION.approach), new THREE.Vector3(...(inserted ? RACK_TOOL_MOTION.inserted : RACK_TOOL_MOTION.tray))];
                previousInserted.current = inserted; setToolMoving(true);
            }
            const target = toolPath.current[0];
            if (target) {
                const distance = handle.position.distanceTo(target), step = RACK_TOOL_MOTION.speed * delta;
                if (distance <= step) { handle.position.copy(target); toolPath.current.shift(); }
                else handle.position.lerp(target, step / distance);
            } else {
                if (inserted) handle.position.z += (.11 + racking.state.pullMm * .012 - handle.position.z) * Math.min(1, delta * 8);
                if (toolMoving) setToolMoving(false);
                // 逐帧循环里只发一次：重复下发会被内核拒绝并留下噪声记录
                if (racking.state.toolMotion === 'INSERTING' && settleSent.current !== 'INSERTING') {
                    settleSent.current = 'INSERTING';
                    getSimBridge().cabinetControl(deviceId, 'RACK_READY');
                }
                if (racking.state.toolMotion === 'RETURNING' && settleSent.current !== 'RETURNING') {
                    settleSent.current = 'RETURNING';
                    getSimBridge().cabinetControl(deviceId, 'RACK_STOWED');
                }
                if (racking.state.toolMotion === 'STORED' || racking.state.toolMotion === 'INSERTED') settleSent.current = null;
            }
            const targetAngle = inserted ? handleRotation : -.45;
            handle.rotation.z += (targetAngle - handle.rotation.z) * Math.min(1, delta * 8);
            // 被机构阻挡时短促左右抖动；只做视觉反馈，不改变档位/位置。
            const now = performance.now();
            if (now < blockedUntil.current) handle.rotation.y = Math.sin(now * .05) * .06;
            else handle.rotation.y *= Math.max(0, 1 - delta * 12);
        }
    });

    const block = useCallback((message: string) => {
        blockedUntil.current = performance.now() + 900;
        setBlockedMessage(message);
        window.clearTimeout(blockedTimer.current);
        blockedTimer.current = window.setTimeout(() => setBlockedMessage(''), 1500);
    }, []);
    useEffect(() => () => window.clearTimeout(blockedTimer.current), []);

    // 点击摇柄插入孔
    const handleSocketClick = useCallback(() => {
        if (toolOwner) { block(`公共摇柄在 ${toolOwner}，请先收管`); return; }
        if (!canOperate) { block('当前禁止摇架：请先分闸'); return; }
        if (toolMoving) { block('摇柄正在移动，请稍候'); return; }
        if (racking.state.handleInserted) { block('摇柄已插入，请完成啮合或旋转'); return; }
        racking.insertHandle();
    }, [block, canOperate, toolMoving, racking, toolOwner]);

    // 拖动开始 - 拉出摇柄
    const handleDragStart = useCallback((e: React.PointerEvent) => {
        if (toolOwner) { block(`公共摇柄在 ${toolOwner}，请先收管`); return; }
        if (!canOperate) { block('当前禁止摇架：请先分闸'); return; }
        if (toolMoving) { block('摇柄正在移动，请稍候'); return; }
        if (padPointer.current !== null) return;
        if (!racking.state.handleInserted) { block('请先点击插孔插入摇柄'); return; }
        if (!canOwnPointer(activePointer.current, e.pointerId)) return;
        e.stopPropagation();
        activePointer.current = e.pointerId;
        pointerEpoch.current = getSimBridge().getOperationEpoch();
        setIsDragging(true);
        pointerLast.current = {x:e.clientX,y:e.clientY};
        accumulatedPull.current = racking.state.pullMm; // 从当前拉出量开始
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    }, [block, canOperate, toolMoving, toolOwner, racking.state.handleInserted, racking.state.pullMm]);

    // 拖动中 - 更新拉出距离 (使用 movementY 适配 PointerLock)
    const handleDragMove = useCallback((e: React.PointerEvent) => {
        if (!isDragging || !canOperate || activePointer.current !== e.pointerId || pointerEpoch.current !== getSimBridge().getOperationEpoch()) return;
        // PointerLock 下 clientY 不变，使用 movementY
        const deltaY = (e.nativeEvent as PointerEvent).movementY || e.clientY-pointerLast.current.y;
        pointerLast.current = {x:e.clientX,y:e.clientY};
        accumulatedPull.current = Math.max(0, Math.min(accumulatedPull.current + deltaY * spec.engageThreshold / motion.rackPullPixels, spec.maxPull));
        racking.pullHandle(accumulatedPull.current);
    }, [isDragging, racking, canOperate, spec.engageThreshold, spec.maxPull, motion.rackPullPixels]);

    // 按下 Position Release 按钮
    const handleReleaseClick = useCallback(() => {
        if (toolOwner) { block(`公共摇柄在 ${toolOwner}，请先收管`); return; }
        if (!canOperate) { block('当前禁止摇架：请先分闸'); return; }
        if (racking.state.phase === 'ENGAGED') {
            racking.pressRelease();
        } else if (racking.state.phase === 'POSITION_STOP') {
            block('已到档，Release 已弹出；核对位置后取柄或继续下一档');
        } else {
            block('请先插入摇柄并完成啮合');
        }
    }, [block, canOperate, racking, toolOwner]);

    // 开始旋转
    const handleRotateStart = useCallback((e: React.PointerEvent) => {
        if (toolOwner) { block(`公共摇柄在 ${toolOwner}，请先收管`); return; }
        if (!canOperate) { block('当前禁止摇架：请先分闸'); return; }
        if (toolMoving) { block('摇柄正在移动，请稍候'); return; }
        if (padPointer.current !== null) return;
        if (!racking.state.handleInserted) { block('请先插入摇柄'); return; }
        if (racking.state.phase === 'POSITION_STOP') { block('已到档：核对位置后取柄或继续下一档'); return; }
        if (racking.state.phase !== 'RELEASED' && racking.state.phase !== 'ROTATING') { block('请先按下位置释放按钮'); return; }
        if (!racking.canRotate) { block('当前条件不允许旋转'); return; }
        if (!canOwnPointer(activePointer.current, e.pointerId)) return;
        e.stopPropagation();
        activePointer.current = e.pointerId;
        pointerEpoch.current = getSimBridge().getOperationEpoch();
        setIsRotating(true);
        rotationPending.current = 0;
        pointerLast.current = {x:e.clientX,y:e.clientY};
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    }, [block, canOperate, toolMoving, toolOwner, racking.canRotate, racking.state.handleInserted, racking.state.phase]);

    // 旋转中 (使用 movementX 适配 PointerLock)
    const handleRotateMove = useCallback((e: React.PointerEvent) => {
        if (!isRotating || !canOperate || activePointer.current !== e.pointerId || pointerEpoch.current !== getSimBridge().getOperationEpoch()) return;
        const deltaX = (e.nativeEvent as PointerEvent).movementX || e.clientX-pointerLast.current.x;
        pointerLast.current = {x:e.clientX,y:e.clientY};
        const pointerStep = accumulatePointerMotion(rotationPending.current, deltaX);
        rotationPending.current = pointerStep.pending;
        if (pointerStep.amount) {
            const direction: 'CW' | 'CCW' = pointerStep.amount > 0 ? 'CW' : 'CCW';
            racking.rotate(direction, Math.min(spec.stageDegrees, Math.abs(pointerStep.amount) * motion.rotationDegreesPerPixel));
        }
    }, [isRotating, racking, canOperate, spec.stageDegrees, motion.rotationDegreesPerPixel]);

    // 旋转结束
    const handleRotateEnd = useCallback((e: React.PointerEvent) => {
        if (activePointer.current !== e.pointerId || pointerEpoch.current !== getSimBridge().getOperationEpoch()) return;
        activePointer.current = null;
        pointerEpoch.current = null;
        rotationPending.current = 0;
        setIsRotating(false);
        setIsDragging(false);
        try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* 指针已释放 */ }
        racking.releaseHandle();
    }, [racking]);

    /**
     * 指针被浏览器收回（切窗口、手势抢占、元素被移除）时必须结束本次手势，
     * 否则会留下 isRotating=true：之后没有按下的移动仍会继续转动（D-03）。
     */
    const handlePointerLost = useCallback((event: React.PointerEvent) => {
        abortGesture(event.pointerId);
    }, [abortGesture]);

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
        <group position={[0, 0.38, 0.28]}>
            {/* 背景面板 */}
            <mesh position={[0, 0, -0.02]}>
                <boxGeometry args={[1.04, 0.16, 0.035]} />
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
                            <PanelLabel text={pos === 'CONNECTED' ? 'Connected\n工作位' : pos === 'TEST' ? 'Test\n试验位' : 'Disconnected\n分离位'} at={[0, .035, .012]} size={[.14, .045]} background="#1e293b" color="#d5dfeb" />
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
                position={[0.18, -0.02, .035]} rotation={[Math.PI / 2, 0, 0]}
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

            {/* 档位刻度环：12 格 × 15°，只显示进度，不表示实机圈数。 */}
            <group position={[.18, -.02, .04]}>
                <mesh><torusGeometry args={[.068, .0016, 8, 32]} /><meshBasicMaterial color="#475569" transparent opacity={.55} /></mesh>
                {Array.from({ length: 12 }).map((_, index) => {
                    const angle = (index / 12) * Math.PI * 2;
                    return <mesh key={index} ref={element => { tickRefs.current[index] = element; }}
                        position={[Math.cos(angle) * .068, Math.sin(angle) * .068, .002]} rotation={[0, 0, angle]}>
                        <boxGeometry args={[.012, .004, .004]} />
                        <meshStandardMaterial color="#475569" />
                    </mesh>;
                })}
            </group>

            {/* 摇柄实体：收管、对位、插入、退出均持续显示 */}
            <mesh position={[-.43, -.32, .13]}><boxGeometry args={[.3, .025, .22]} /><meshStandardMaterial color="#3c5263" /></mesh>
            <group
                    ref={handleRef}
                    position={initialToolPosition}
                    onPointerDown={racking.canRotate ? handleRotateStart : handleDragStart}
                    onPointerMove={racking.canRotate ? handleRotateMove : handleDragMove}
                    onPointerUp={handleRotateEnd}
                    onPointerCancel={handlePointerLost}
                    onLostPointerCapture={handlePointerLost}
                    onDoubleClick={handleRemove}
                >
                    <mesh position={[0, 0, -.05]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.012, .012, .16, 12]} /><meshStandardMaterial color="#bec8d0" metalness={.7} roughness={.25} /></mesh>
                    <mesh position={[.075, 0, .035]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[.014, .014, .15, 12]} /><meshStandardMaterial color="#d29a42" metalness={.55} roughness={.32} /></mesh>
                    <mesh position={[.15, 0, .08]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.024, .024, .1, 16]} /><meshStandardMaterial color="#273b4b" roughness={.55} /></mesh>
                </group>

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
            <Html wrapperClass="cabinet-micro-label" position={[-0.18, -0.05, 0]} center style={{ pointerEvents: 'none' }}>
                <div style={{ fontSize: '10px', color: '#94a3b8' }}>Release</div>
            </Html>

            {/* 公共摇柄占用：另一个柜未收管时，本柜只能查看不能插入。 */}
            {toolOwner && <Html wrapperClass="cabinet-micro-label" position={[0, 0.20, 0]} center style={{ pointerEvents: 'none' }}>
                <div data-testid="racking-tool-owner" style={{ fontSize: '11px', fontWeight: 700, color: '#fecaca', background: '#7f1d1de8', padding: '5px 10px', borderRadius: '6px', whiteSpace: 'nowrap' }}>
                    公共摇柄在 {toolOwner}，本柜暂不可操作
                </div>
            </Html>}

            {/* 操作状态提示 */}
            <Html wrapperClass="cabinet-micro-label" position={[0, 0.12, 0]} center style={{ pointerEvents: 'none' }}>
                <div data-testid="racking-stage-hud" data-racking-phase={racking.state.phase} data-racking-progress={(racking.state.rotationDeg / Math.max(1, spec.stageDegrees)).toFixed(3)} style={{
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
                    {racking.state.phase === 'INSERTED' && <><ArrowDown size={14} />沿轴向完成啮合手势</>}
                    {racking.state.phase === 'PULLING' && <><Ruler size={14} />啮合手势: {Math.min(100, racking.state.pullMm / spec.engageThreshold * 100).toFixed(0)}%（教学）</>}
                    {racking.state.phase === 'ENGAGED' && <><CircleDot size={14} />已啮合，点击Release按钮</>}
                    {racking.state.phase === 'RELEASED' && <><MoveHorizontal size={14} />左右拖动：右=摇入 CW，左=摇出 CCW</>}
                    {racking.state.phase === 'ROTATING' && <><RotateCw size={14} />本档进度: {(racking.state.rotationDeg / spec.stageDegrees * 100).toFixed(0)}%（教学）</>}
                    {racking.state.phase === 'POSITION_STOP' && <><CheckCircle size={14} />已到达 {racking.state.currentPosition}</>}
                </div>
            </Html>

            <Html portal={consoleTarget} wrapperClass="cabinet-dom-section console-racking" calculatePosition={() => [0, 0]}>
                <div className="racking-detail-controls" aria-label="精细抽架操作">
                    <h3>抽架分步操作</h3><p>摇柄实体：{toolMoving ? '移动中' : racking.state.handleInserted ? '孔内' : '收管架'}</p>{toolOwner && <p className="console-note" role="status">公共摇柄在 {toolOwner}；收管后才能在本柜插入。</p>}<p className="console-note">每档到位后核对，再继续下一档</p><p className="racking-stage">阶段：{{ IDLE: '未插柄', INSERTED: '已插柄', PULLING: '啮合中', ENGAGED: '已啮合', RELEASED: '已释放', ROTATING: '转动中', POSITION_STOP: '到档待核对' }[racking.state.phase]} · 位置：{{ CONNECTED: '工作位', TEST: '试验位', DISCONNECTED: '分离位' }[position]}</p>
                    <button disabled={!canOperate || toolMoving || racking.state.handleInserted || !!toolOwner} onClick={racking.insertHandle}>插入摇柄</button>
                    <button disabled={!canOperate || toolMoving || !['INSERTED', 'PULLING'].includes(racking.state.phase)} onClick={() => racking.pullHandle(spec.engageThreshold)}>啮合摇柄</button>
                    <button disabled={!canOperate || toolMoving || racking.state.phase !== 'ENGAGED'} onClick={racking.pressRelease}>按下位置释放</button>
                    <button disabled={!canOperate || toolMoving || !racking.canRotate} onClick={() => racking.rotate('CW', 45)}>向工作位转动</button>
                    <button disabled={!canOperate || toolMoving || !racking.canRotate} onClick={() => racking.rotate('CCW', 45)}>向分离位转动</button>
                    <div className="racking-drag-pad" role="slider" aria-label="摇柄连续转动手势" aria-valuemin={-180} aria-valuemax={180} aria-valuenow={racking.state.rotationDirection === 'CCW' ? -racking.state.rotationDeg : racking.state.rotationDeg} aria-disabled={!canOperate || !racking.canRotate} tabIndex={0}
                        onPointerDown={e => { if(!canOperate || !racking.canRotate || padPointer.current!==null || activePointer.current!==null)return;padPointer.current=e.pointerId;pointerEpoch.current=getSimBridge().getOperationEpoch();pointerLast.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId); }}
                        onPointerMove={e => { if(padPointer.current!==e.pointerId || pointerEpoch.current!==getSimBridge().getOperationEpoch() || !canOperate)return;const dx=e.clientX-pointerLast.current.x;pointerLast.current={x:e.clientX,y:e.clientY};if(dx!==0)racking.rotate(dx>0?'CW':'CCW',Math.min(spec.stageDegrees,Math.abs(dx)*motion.rotationDegreesPerPixel)); }}
                        onPointerUp={e => {if(padPointer.current!==e.pointerId || pointerEpoch.current!==getSimBridge().getOperationEpoch())return;padPointer.current=null;pointerEpoch.current=null;e.currentTarget.releasePointerCapture(e.pointerId);}}
                        onPointerCancel={handlePointerLost}
                        onLostPointerCapture={handlePointerLost}
                        onKeyDown={e => {if(canOperate && racking.canRotate && ['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();racking.rotate(e.key==='ArrowRight'?'CW':'CCW',15);}}}>
                        左右拖动摇柄 · 支持触屏及方向键<br/>向左摇出 / 向右摇入（教学配置）
                    </div>
                    <button disabled={!canOperate || toolMoving || !racking.isAtStop} onClick={racking.confirmStop}>核对位置并继续</button>
                    <button disabled={!canOperate || toolMoving} onClick={racking.reset}>取消本次手势 / 取柄</button>
                </div>
            </Html>

            {/* 不可操作提示 - 增大且带动画 */}
            {blockedMessage && (
                <Html wrapperClass="cabinet-micro-label" position={[0, -0.20, 0]} center style={{ pointerEvents: 'none' }}>
                    <div data-testid="racking-block-message" role="alert" style={{
                        fontSize: '12px', whiteSpace: 'nowrap', fontWeight: 700, color: '#fff',
                        background: 'linear-gradient(135deg, #b91c1c, #ef4444)', padding: '7px 14px', borderRadius: '6px',
                        boxShadow: '0 2px 12px rgba(239, 68, 68, 0.45)', display: 'flex', alignItems: 'center', gap: '6px',
                    }}>
                        <AlertTriangle size={15} />{blockedMessage}
                    </div>
                </Html>
            )}

            {!canOperate && (
                <Html wrapperClass="cabinet-micro-label" position={[0, -0.12, 0]} center style={{ pointerEvents: 'none' }}>
                    <div style={{
                        fontSize: '12px',
                        whiteSpace: 'nowrap',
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
                        <AlertTriangle size={16} />当前禁止摇架：请检查分闸与会话状态
                    </div>
                </Html>
            )}
        </group>
    );
}

export default RackingMechanism3D;
